import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { cpus, loadavg, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NodeProcessDriver, type ProcessCommand } from '@dwp/host';
import { ExecutionRunner } from '../../src/executions/execution-runner';
import { LogStore, type LogEntry } from '../../src/executions/log-store';
import { createProjectsRuntime } from '../../src/projects/service';

/**
 * T067 - measurable output performance (NFR-004, SC-007, SC-008/NFR-008, server side).
 *
 * Every test prints one `[T067]` line with the measured numbers. Thresholds are the ones of the
 * spec and are never lowered to fit the machine: a slow machine makes the test fail loudly.
 *
 * `DWP_SKIP_PERF=1` skips the file (it is CPU/disk heavy: about a minute on a 4-core machine).
 */
const describePerf = process.env.DWP_SKIP_PERF === '1' ? describe.skip : describe;

// --- thresholds (spec.md NFR-004, SC-007, SC-008) -------------------------------------------
const MIN_LINES_PER_SECOND = 10_000;
const MAX_SEARCH_P95_MS = 1000;
const MAX_RECOVERY_MS = 2000;
/** A backend that blocks its event loop longer than this cannot keep sockets/UI responsive. */
const MAX_EVENT_LOOP_LAG_MS = 250;
/**
 * Whole-log reads parse one 8 MiB file per synchronous step (about 100-160 ms alone, 400-500 ms
 * when vitest runs the other 23 test files in parallel on 4 cores), so they get a wider bound.
 */
const MAX_BULK_READ_LAG_MS = 750;

/**
 * Retention that fits one million lines (about 110 bytes per stored line, see the test below);
 * the default `LogStore` keeps 5 x 1 MiB and therefore does NOT satisfy "retained logs of up to
 * one million lines". Several mid-sized files keep each synchronous parse step short.
 */
const MILLION_LINE_RETENTION = { maxBytesPerFile: 8 * 1024 * 1024, maxFiles: 32 };
const ONE_MILLION = 1_000_000;

function report(label: string, values: Record<string, unknown>): void {
  const line = `[T067] ${label} ${JSON.stringify(values)}`;
  console.info(line);
  // vitest drops console output of passing tests in some reporters; a file keeps every number.
  if (process.env.DWP_PERF_REPORT) appendFileSync(process.env.DWP_PERF_REPORT, `${line}\n`);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}

const round = (value: number, digits = 1): number => Number(value.toFixed(digits));

/** Largest delay of a 5 ms timer while it runs: how long the backend event loop was blocked. */
function monitorEventLoop() {
  let last = performance.now();
  let max = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    max = Math.max(max, now - last - 5);
    last = now;
  }, 5);
  return {
    stop(): number {
      clearInterval(timer);
      return Math.max(max, performance.now() - last - 5);
    },
  };
}

function nodeCommand(script: string): ProcessCommand {
  return {
    executable: process.execPath,
    args: ['-e', script],
    cwd: process.cwd(),
    env: { ...process.env } as Record<string, string>,
    useShell: false,
  };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const directories: string[] = [];
function tempDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

describePerf('output performance (T067)', () => {
  afterAll(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('records the machine the numbers were measured on', () => {
    report('machine', {
      cpu: cpus()[0]?.model,
      cores: cpus().length,
      ramGiB: round(totalmem() / 1024 ** 3),
      load1m: round(loadavg()[0] ?? 0, 2),
      node: process.version,
      date: new Date().toISOString(),
    });
  });

  describe('ingest of a real process (NFR-004: >= 10,000 lines/second)', () => {
    const LINES = 300_000;
    // Writes line by line with back-pressure; ~70 bytes per line like a chatty build tool.
    const script = `
      const total = ${LINES};
      let i = 0;
      const pad = 'x'.repeat(48);
      function pump() {
        let ok = true;
        while (i < total && ok) { i += 1; ok = process.stdout.write('line ' + i + ' ' + pad + '\\n'); }
        if (i < total) process.stdout.once('drain', pump);
      }
      pump();
    `;

    async function ingestOnce() {
      const directory = tempDirectory('dwp-perf-ingest-');
      const store = new LogStore(join(directory, 'logs'), MILLION_LINE_RETENTION);
      const runner = new ExecutionRunner(new NodeProcessDriver());
      let batchedEntries = 0;
      let batchedLines = 0;
      let batchOrderOk = true;
      let lastBatchSeq = 0;
      let lastEntryAt = 0;
      const monitor = monitorEventLoop();
      const started = performance.now();
      const handle = await runner.start(nodeCommand(script), {
        logStore: store,
        executionId: 'ingest',
        onEntry: () => {
          lastEntryAt = performance.now();
        },
        onBatch: (entries) => {
          for (const entry of entries) {
            if (entry.seq !== lastBatchSeq + 1) batchOrderOk = false;
            lastBatchSeq = entry.seq;
            batchedLines += entry.text.split('\n').length - 1;
          }
          batchedEntries += entries.length;
        },
      });
      const result = await handle.completion; // resolves after the log store is flushed
      const finished = performance.now();
      const loopLag = monitor.stop();
      const seconds = (finished - started) / 1000;
      const ingestSeconds = (lastEntryAt - started) / 1000;

      // Nothing lost, nothing reordered: stitch the stored chunks back and check every line.
      const { entries } = await store.read('ingest');
      let previous = 0;
      let seqOk = true;
      let text = '';
      for (const entry of entries) {
        if (entry.seq !== previous + 1) seqOk = false;
        previous = entry.seq;
        text += entry.text;
      }
      const lines = text.split('\n');
      lines.pop(); // trailing newline
      let contentOk = lines.length === LINES;
      for (let index = 0; contentOk && index < lines.length; index += 1) {
        contentOk = lines[index]!.startsWith(`line ${index + 1} `);
      }
      await store.close();
      return {
        exitCode: result.exitCode,
        entries: entries.length,
        batchedEntries,
        batchedLines,
        batchOrderOk,
        seqOk,
        contentOk,
        linesPerSecondWithFlush: LINES / seconds,
        linesPerSecondToLastEntry: LINES / ingestSeconds,
        loopLag,
      };
    }

    it('sustains >= 10,000 lines/second (median of 3 runs of 300,000 lines) without losing or reordering lines', async () => {
      const runs = [];
      for (let run = 0; run < 3; run += 1) runs.push(await ingestOnce());
      report('ingest-real-process', {
        lines: LINES,
        runs: runs.map((entry) => ({
          linesPerSecondWithFlush: Math.round(entry.linesPerSecondWithFlush),
          linesPerSecondToLastEntry: Math.round(entry.linesPerSecondToLastEntry),
          entries: entry.entries,
          maxEventLoopLagMs: round(entry.loopLag),
        })),
        medianLinesPerSecondWithFlush: Math.round(
          median(runs.map((entry) => entry.linesPerSecondWithFlush)),
        ),
      });
      for (const entry of runs) {
        expect(entry.exitCode).toBe(0);
        expect(entry.seqOk).toBe(true);
        expect(entry.contentOk).toBe(true);
        expect(entry.batchOrderOk).toBe(true);
        expect(entry.batchedEntries).toBe(entry.entries);
        expect(entry.batchedLines).toBe(LINES);
        expect(entry.loopLag).toBeLessThanOrEqual(MAX_EVENT_LOOP_LAG_MS);
      }
      expect(median(runs.map((entry) => entry.linesPerSecondWithFlush))).toBeGreaterThanOrEqual(
        MIN_LINES_PER_SECOND,
      );
    }, 180_000);
  });

  describe('worst case: one stored entry per line at a paced 10,000 lines/second', () => {
    it('keeps up for 6 seconds (the write queue drains within 1 second of the last line)', async () => {
      const directory = tempDirectory('dwp-perf-paced-');
      const store = new LogStore(join(directory, 'logs'), MILLION_LINE_RETENTION);
      const durationMs = 6000;
      const monitor = monitorEventLoop();
      const started = performance.now();
      let appended = 0;
      await new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          const elapsed = performance.now() - started;
          const due = Math.floor((Math.min(elapsed, durationMs) / 1000) * MIN_LINES_PER_SECOND);
          while (appended < due) {
            appended += 1;
            store.append('paced', 'stdout', `line ${appended} ${'x'.repeat(48)}\n`);
          }
          if (elapsed >= durationMs) {
            clearInterval(timer);
            resolve();
          }
        }, 10);
      });
      const drainStarted = performance.now();
      await store.flush();
      const drainMs = performance.now() - drainStarted;
      const loopLag = monitor.stop();
      const { entries } = await store.read('paced');
      report('ingest-entry-per-line', {
        lines: appended,
        targetLinesPerSecond: MIN_LINES_PER_SECOND,
        backlogDrainMs: Math.round(drainMs),
        maxEventLoopLagMs: round(loopLag),
        rssMiB: Math.round(process.memoryUsage().rss / 1024 ** 2),
      });
      expect(entries).toHaveLength(appended);
      expect(entries.every((entry, index) => entry.seq === index + 1)).toBe(true);
      expect(drainMs).toBeLessThanOrEqual(1000);
      expect(loopLag).toBeLessThanOrEqual(MAX_EVENT_LOOP_LAG_MS);
      await store.close();
    }, 120_000);
  });

  describe('one million lines retained (NFR-004, SC-007: query/download without lock-up)', () => {
    let store: LogStore;
    let directory: string;
    const ID = 'million';

    beforeAll(async () => {
      directory = tempDirectory('dwp-perf-million-');
      store = new LogStore(join(directory, 'logs'), MILLION_LINE_RETENTION);
      const started = performance.now();
      for (let line = 1; line <= ONE_MILLION; line += 1) {
        store.append(
          ID,
          line % 7 === 0 ? 'stderr' : 'stdout',
          `line ${line} the quick brown fox jumps over the lazy dog ${line}\n`,
        );
        // Let queued writes run; a real producer is paced by the pipe the same way.
        if (line % 5000 === 0) await new Promise((resolve) => setImmediate(resolve));
      }
      const appendedMs = performance.now() - started;
      await store.flush();
      const totalMs = performance.now() - started;
      report('million-ingest', {
        lines: ONE_MILLION,
        enqueueMs: Math.round(appendedMs),
        enqueuePlusFlushMs: Math.round(totalMs),
        linesPerSecondWithFlush: Math.round(ONE_MILLION / (totalMs / 1000)),
        files: store.paths(ID).length,
        rssMiB: Math.round(process.memoryUsage().rss / 1024 ** 2),
      });
    }, 900_000);

    it('keeps all one million lines (retention configured explicitly; the default would not)', async () => {
      const first = await store.read(ID, { limit: 1 });
      const last = await store.read(ID, { afterSeq: ONE_MILLION - 1, limit: 10 });
      expect(first.entries[0]?.seq).toBe(1);
      expect(first.truncated).toBe(false);
      expect(last.entries.map((entry) => entry.seq)).toEqual([ONE_MILLION]);
    }, 120_000);

    it('answers paged / filtered reads with p95 <= 1 second (SC-007 search latency proxy)', async () => {
      const queries: Array<Parameters<LogStore['read']>[1]> = [];
      for (let index = 0; index < 60; index += 1) {
        const afterSeq = Math.floor((((index * 7919) % 1000) / 1000) * (ONE_MILLION - 1000));
        if (index % 3 === 0) queries.push({ afterSeq, limit: 200 });
        else if (index % 3 === 1) queries.push({ afterSeq, limit: 200, stream: 'stderr' });
        else queries.push({ afterSeq: ONE_MILLION - 1000 - index, limit: 1000 }); // tail follow
      }
      const monitor = monitorEventLoop();
      const rssBefore = process.memoryUsage().rss;
      const durations: number[] = [];
      let rssPeak = rssBefore;
      for (const query of queries) {
        const started = performance.now();
        const result = await store.read(ID, query);
        durations.push(performance.now() - started);
        rssPeak = Math.max(rssPeak, process.memoryUsage().rss);
        expect(result.entries.length).toBeGreaterThan(0);
        if (query?.stream)
          expect(result.entries.every((entry) => entry.stream === 'stderr')).toBe(true);
      }
      const loopLag = monitor.stop();
      report('million-read', {
        queries: durations.length,
        p50Ms: Math.round(percentile(durations, 0.5)),
        p95Ms: Math.round(percentile(durations, 0.95)),
        maxMs: Math.round(Math.max(...durations)),
        maxEventLoopLagMs: round(loopLag),
        rssGrowthMiB: Math.round((rssPeak - rssBefore) / 1024 ** 2),
      });
      expect(percentile(durations, 0.95)).toBeLessThanOrEqual(MAX_SEARCH_P95_MS);
      expect(loopLag).toBeLessThanOrEqual(MAX_EVENT_LOOP_LAG_MS);
      expect(rssPeak - rssBefore).toBeLessThan(400 * 1024 ** 2);
    }, 300_000);

    it('downloads the whole log (readRaw) without blocking the event loop for long', async () => {
      const monitor = monitorEventLoop();
      const rssBefore = process.memoryUsage().rss;
      const started = performance.now();
      const raw = await store.readRaw(ID);
      const elapsedMs = performance.now() - started;
      const loopLag = monitor.stop();
      const newlines = raw.split('\n').length - 1;
      report('million-download-raw', {
        bytesMiB: Math.round(raw.length / 1024 ** 2),
        elapsedMs: Math.round(elapsedMs),
        maxEventLoopLagMs: round(loopLag),
        rssGrowthMiB: Math.round((process.memoryUsage().rss - rssBefore) / 1024 ** 2),
      });
      expect(newlines).toBe(ONE_MILLION);
      expect(loopLag).toBeLessThanOrEqual(MAX_EVENT_LOOP_LAG_MS);
    }, 300_000);

    it('reads every entry in order (the path GET /executions/:id/log uses) within a bounded time', async () => {
      const monitor = monitorEventLoop();
      const rssBefore = process.memoryUsage().rss;
      const started = performance.now();
      const { entries } = await store.read(ID);
      const elapsedMs = performance.now() - started;
      const loopLag = monitor.stop();
      let text = 0;
      for (const entry of entries) text += entry.text.length;
      report('million-read-all', {
        entries: entries.length,
        elapsedMs: Math.round(elapsedMs),
        maxEventLoopLagMs: round(loopLag),
        rssGrowthMiB: Math.round((process.memoryUsage().rss - rssBefore) / 1024 ** 2),
        textChars: text,
      });
      expect(entries).toHaveLength(ONE_MILLION);
      expect(entries[ONE_MILLION - 1]?.seq).toBe(ONE_MILLION);
      expect(elapsedMs).toBeLessThanOrEqual(30_000);
      expect(loopLag).toBeLessThanOrEqual(MAX_BULK_READ_LAG_MS);
    }, 300_000);

    it('streams the whole log in order (iterate, used by GET /executions/:id/log) without holding it in memory', async () => {
      const monitor = monitorEventLoop();
      const started = performance.now();
      let count = 0;
      let ordered = true;
      let peakRss = process.memoryUsage().rss;
      const rssBefore = peakRss;
      for await (const entry of store.iterate(ID)) {
        count += 1;
        if (entry.seq !== count) ordered = false;
        if (count % 50_000 === 0) peakRss = Math.max(peakRss, process.memoryUsage().rss);
      }
      const elapsedMs = performance.now() - started;
      const loopLag = monitor.stop();
      report('million-stream-iterate', {
        entries: count,
        elapsedMs: Math.round(elapsedMs),
        maxEventLoopLagMs: round(loopLag),
        peakRssGrowthMiB: Math.round((peakRss - rssBefore) / 1024 ** 2),
      });
      expect(count).toBe(ONE_MILLION);
      expect(ordered).toBe(true);
      expect(elapsedMs).toBeLessThanOrEqual(30_000);
      expect(loopLag).toBeLessThanOrEqual(MAX_BULK_READ_LAG_MS);
    }, 300_000);

    it('documents that the default retention (5 x 1 MiB) cannot hold one million lines', async () => {
      const defaults = new LogStore(join(directory, 'default-logs'));
      const sample: LogEntry[] = [];
      const lines = 50_000;
      for (let line = 1; line <= lines; line += 1) {
        sample.push(
          defaults.append(
            ID,
            'stdout',
            `line ${line} the quick brown fox jumps over the lazy dog ${line}\n`,
          ),
        );
        if (line % 5000 === 0) await new Promise((resolve) => setImmediate(resolve));
      }
      await defaults.flush();
      const kept = (await defaults.read(ID)).entries.length;
      const bytesPerLine = Buffer.byteLength(`${JSON.stringify(sample[0])}\n`);
      const keptFraction = kept / lines;
      report('default-retention', {
        storedBytesPerLine: bytesPerLine,
        linesKeptOutOf50000: kept,
        estimatedLinesKeptByDefault: Math.round((5 * 1024 * 1024) / bytesPerLine),
        oneMillionLineBytesNeeded: bytesPerLine * ONE_MILLION,
        suggestedMaxBytesPerFile: MILLION_LINE_RETENTION.maxBytesPerFile,
        suggestedMaxFiles: MILLION_LINE_RETENTION.maxFiles,
      });
      // A deliberate, visible statement of the gap: the default keeps far less than 1M lines.
      expect(keptFraction).toBeLessThan(1);
      expect((5 * 1024 * 1024) / bytesPerLine).toBeLessThan(ONE_MILLION);
      await defaults.close();
    }, 120_000);
  });

  describe('SC-008 / NFR-008 (server side): a managed process outlives a backend restart', () => {
    it('keeps the process alive and its state/output readable from a second runtime within 2 seconds', async () => {
      const dataDirectory = tempDirectory('dwp-perf-recovery-');
      const projectDirectory = tempDirectory('dwp-perf-recovery-project-');
      mkdirSync(join(dataDirectory, 'logs'), { recursive: true });
      const databasePath = join(dataDirectory, 'app.db');
      const options = { logDirectory: join(dataDirectory, 'logs') };
      const first = createProjectsRuntime(databasePath, options);
      let second: ReturnType<typeof createProjectsRuntime> | undefined;
      try {
        const project = await first.service.createProject({
          name: 'perf-recovery',
          path: projectDirectory,
        } as never);
        const action = first.repository.createAction({
          projectId: project.id,
          category: 'run',
          name: 'long',
          executable: process.execPath,
          args: ['-e', "console.log('ready'); setInterval(() => {}, 1000);"],
          workingDirectory: projectDirectory,
        });
        const queued = first.executions.startAction(action.id);
        const deadline = Date.now() + 10_000;
        while (first.executions.get(queued.id)?.state !== 'running') {
          if (Date.now() > deadline) throw new Error('execution did not start');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        // The process prints once it is up; wait for that so "output readable" is meaningful.
        while (!(await first.executions.readOutput(queued.id)).entries.length) {
          if (Date.now() > deadline) throw new Error('execution printed nothing');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        const pid = first.executions.activeProcesses()[0]?.identity.pid;
        expect(pid).toBeDefined();
        expect(isAlive(pid!)).toBe(true);

        // "Restart": a second backend on the same database and log directory; the first one
        // keeps running (as a crashed/restarted backend's children would).
        const started = performance.now();
        second = createProjectsRuntime(databasePath, options);
        const reconciled = await second.reconcile();
        const list = await second.processes.list({ scope: 'portal' });
        const orphan = list.processes.find((entry) => entry.pid === pid);
        const record = second.executions.get(queued.id);
        const output = await second.executions.readOutput(queued.id);
        const recoveryMs = performance.now() - started;

        report('sc008-server-restart', {
          recoveryMs: Math.round(recoveryMs),
          processAliveAfter: isAlive(pid!),
          processStatus: orphan?.status,
          executionStateSeenBySecondBackend: record?.state,
          signal: record?.signal,
          reconciled,
          outputEntries: output.entries.length,
        });
        expect(isAlive(pid!)).toBe(true);
        // Current limit: the process is listed as an orphan of the previous backend; the
        // execution is closed as failed/INTERRUPTED and is NOT re-adopted as running.
        expect(orphan).toMatchObject({ status: 'orphan', managed: true, executionId: queued.id });
        expect(output.entries.map((entry) => entry.text).join('')).toContain('ready');
        expect(recoveryMs).toBeLessThanOrEqual(MAX_RECOVERY_MS);
      } finally {
        await first.executions.close();
        await second?.executions.close();
        second?.database.close();
        first.database.close();
      }
    }, 60_000);
  });
});
