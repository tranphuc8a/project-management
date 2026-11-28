import { appendFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// T067 (browser side): measurable SC-008/NFR-008 (state visible again <= 2 s after a refresh,
// process untouched) and NFR-004 (a 200,000-line execution renders a bounded window, stays
// interactive while output arrives, and the full log downloads without freezing the backend).
// Real API + real child processes. SC-008 and the 1 s interaction latency are statements about the
// product, so their thresholds are asserted against the production bundle (`npm run build -w @dwp/web`, then
// `DWP_E2E_PREVIEW=1 npm run test:e2e -- apps/web/e2e/performance.spec.ts`). On the default Vite
// dev server (unbundled modules) the numbers are still measured and printed, but only
// structure (bounded rows, whole log download, responsive backend, process alive) is asserted.
// Every test prints a `[T067]` line; `DWP_PERF_REPORT=<file>` also appends it to a file.
// Thresholds are the spec's and are never relaxed to fit a slow machine.

type Api = APIRequestContext;

const MAX_RECOVERY_MS = 2000;
const MAX_INTERACTION_MS = 1000;
const RENDER_LIMIT = 2000;
const TOTAL_LINES = 200_000;
const PRODUCTION_BUNDLE = process.env.DWP_E2E_PREVIEW === '1';

function report(label: string, values: Record<string, unknown>): void {
  const line = `[T067] ${label} ${JSON.stringify(values)}`;
  console.info(line);
  if (process.env.DWP_PERF_REPORT) appendFileSync(process.env.DWP_PERF_REPORT, `${line}\n`);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1))]!;
}

const round = (value: number) => Math.round(value);

async function createSession(page: Page): Promise<Api> {
  const response = await page.request.post('/api/v1/session');
  expect(response.ok()).toBe(true);
  return page.request;
}

async function createProject(api: Api, name: string, path: string): Promise<string> {
  const response = await api.post('/api/v1/projects', { data: { name, path } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data.id;
}

async function createAction(api: Api, projectId: string, name: string, script: string) {
  const response = await api.post(`/api/v1/projects/${projectId}/actions`, {
    data: { category: 'run', name, executable: process.execPath, args: ['-e', script] },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data.id;
}

async function runAction(api: Api, actionId: string): Promise<string> {
  const response = await api.post(`/api/v1/actions/${actionId}/run`, { data: {} });
  expect(response.status()).toBe(202);
  return ((await response.json()) as { data: { id: string } }).data.id;
}

async function executionState(api: Api, id: string): Promise<string> {
  const response = await api.get(`/api/v1/executions/${id}`);
  return ((await response.json()) as { data: { state: string } }).data.state;
}

async function waitForState(api: Api, id: string, states: string[], timeout = 30_000) {
  await expect
    .poll(() => executionState(api, id), { timeout })
    .toEqual(expect.stringMatching(new RegExp(`^(${states.join('|')})$`)));
}

async function managedPid(api: Api, executionId: string): Promise<number | undefined> {
  const response = await api.get('/api/v1/processes?scope=portal&limit=1000');
  const body = (await response.json()) as {
    data: { processes: Array<{ pid: number; executionId: string | null; status: string }> };
  };
  return body.data.processes.find((entry) => entry.executionId === executionId)?.pid;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test.describe('output and recovery performance (T067, real server)', () => {
  test.describe.configure({ mode: 'serial' });
  let directory: string;
  let suffix: string;

  test.beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-e2e-perf-'));
    suffix = Math.random().toString(36).slice(2, 8);
  });
  test.afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test('SC-008/NFR-008: a refresh shows the still-running execution within 2 seconds and leaves the process alone', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const api = await createSession(page);
    const projectId = await createProject(api, `perf-recovery-${suffix}`, directory);
    const actionName = `PerfLong ${suffix}`;
    const actionId = await createAction(
      api,
      projectId,
      actionName,
      "console.log('ready'); setInterval(() => console.log('tick ' + Date.now()), 250);",
    );
    const executionId = await runAction(api, actionId);
    try {
      await waitForState(api, executionId, ['running']);
      await expect.poll(() => managedPid(api, executionId), { timeout: 10_000 }).toBeDefined();
      const pid = (await managedPid(api, executionId))!;
      expect(isAlive(pid)).toBe(true);

      const detailRecovery: number[] = [];
      const listRecovery: number[] = [];
      const runs = 7;

      await page.goto(`/executions/${executionId}`);
      const detailRunning = page
        .locator('section[aria-labelledby="execution-title"]')
        .getByText('Đang chạy', { exact: true });
      await expect(detailRunning).toBeVisible();
      for (let run = 0; run < runs; run += 1) {
        const started = Date.now();
        await page.reload({ waitUntil: 'commit' });
        await detailRunning.waitFor({ state: 'visible', timeout: 15_000 });
        detailRecovery.push(Date.now() - started);
      }

      await page.goto('/executions');
      const listRunning = page
        .locator(
          'ul[aria-label="Hàng đợi và đang chạy"], table[aria-label="Hàng đợi và đang chạy"]',
        )
        .locator('li, tr.ant-table-row', { hasText: actionName })
        .getByText('Đang chạy', { exact: true });
      await expect(listRunning).toBeVisible();
      for (let run = 0; run < runs; run += 1) {
        const started = Date.now();
        await page.reload({ waitUntil: 'commit' });
        await listRunning.waitFor({ state: 'visible', timeout: 15_000 });
        listRecovery.push(Date.now() - started);
      }

      // The refreshes must not have touched the managed process or its execution.
      expect(await executionState(api, executionId)).toBe('running');
      expect(isAlive(pid)).toBe(true);
      expect(await managedPid(api, executionId)).toBe(pid);

      report('sc008-refresh-recovery', {
        runs,
        detailPageMs: detailRecovery.map(round),
        detailMedianMs: round(median(detailRecovery)),
        detailP95Ms: round(percentile(detailRecovery, 0.95)),
        listPageMs: listRecovery.map(round),
        listMedianMs: round(median(listRecovery)),
        listP95Ms: round(percentile(listRecovery, 0.95)),
        thresholdMs: MAX_RECOVERY_MS,
        processStillAlive: true,
        webServer: PRODUCTION_BUNDLE ? 'vite preview (production bundle)' : 'vite dev (unbundled)',
      });
      if (PRODUCTION_BUNDLE) {
        expect(median(detailRecovery)).toBeLessThanOrEqual(MAX_RECOVERY_MS);
        expect(percentile(detailRecovery, 0.95)).toBeLessThanOrEqual(MAX_RECOVERY_MS);
        expect(median(listRecovery)).toBeLessThanOrEqual(MAX_RECOVERY_MS);
        expect(percentile(listRecovery, 0.95)).toBeLessThanOrEqual(MAX_RECOVERY_MS);
      }
    } finally {
      await api.post(`/api/v1/executions/${executionId}/cancel`);
      await waitForState(api, executionId, ['cancelled', 'failed', 'succeeded']).catch(
        () => undefined,
      );
    }
  });

  test('NFR-004: a 200,000-line execution stays interactive, renders a bounded window and downloads whole', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const api = await createSession(page);
    const projectId = await createProject(api, `perf-output-${suffix}`, directory);
    // ~10,000-15,000 lines/second in bursts of 15 lines; every 1,000th line goes to stderr.
    const script = `
      const total = ${TOTAL_LINES};
      const pad = 'x'.repeat(48);
      let i = 0;
      function tick() {
        for (let k = 0; k < 15 && i < total; k += 1) {
          i += 1;
          if (i % 1000 === 0) process.stderr.write('err ' + i + ' ' + pad + '\\n');
          else process.stdout.write('line ' + i + ' ' + pad + '\\n');
        }
        if (i < total) setTimeout(tick, 1);
      }
      tick();
    `;
    const actionName = `PerfOut ${suffix}`;
    const actionId = await createAction(api, projectId, actionName, script);

    await page.goto('/projects');
    const started = Date.now();
    const executionId = await runAction(api, actionId);
    await page.goto(`/executions/${executionId}`);
    const output = page.getByRole('log', { name: 'Output' });
    await expect(output.locator('.dwp-output-line').first()).toBeVisible({ timeout: 20_000 });

    // Interact while output is still arriving: channel filter, scrolling and focus changes.
    await page.evaluate(() => {
      const holder = window as unknown as { __longTasks: number[] };
      holder.__longTasks = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) holder.__longTasks.push(entry.duration);
      }).observe({ type: 'longtask' });
    });
    const interaction = await page.evaluate(async () => {
      const nextPaint = () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      const log = document.querySelector<HTMLElement>('[role="log"][aria-label="Output"]')!;
      const radio = (value: string) =>
        document.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!;
      const filters = ['stderr', 'stdout', 'all'];
      const latencies: { filter: number[]; scroll: number[] } = { filter: [], scroll: [] };
      let maxRows = 0;
      let samples = 0;
      const deadline = performance.now() + 9000;
      for (let step = 0; performance.now() < deadline && step < 60; step += 1) {
        const filterStart = performance.now();
        radio(filters[step % 3]!).click();
        await nextPaint();
        latencies.filter.push(performance.now() - filterStart);
        const scrollStart = performance.now();
        log.scrollTop = (step % 2) * log.scrollHeight;
        await nextPaint();
        latencies.scroll.push(performance.now() - scrollStart);
        maxRows = Math.max(maxRows, log.querySelectorAll('.dwp-output-line').length);
        samples += 1;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      radio('all').click();
      await nextPaint();
      return { ...latencies, maxRows, samples };
    });
    const longTasks = await page.evaluate(
      () => (window as unknown as { __longTasks: number[] }).__longTasks,
    );
    const stillRunningDuringProbe = (await executionState(api, executionId)) === 'running';

    await waitForState(api, executionId, ['succeeded'], 120_000);
    const ingestSeconds = (Date.now() - started) / 1000;
    await expect(page.getByText(/Đã ẩn \d+ dòng cũ hơn/)).toBeVisible({ timeout: 15_000 });
    const finalRows = await output.locator('.dwp-output-line').count();

    const allInteractions = [...interaction.filter, ...interaction.scroll];
    const maxLongTask = longTasks.length ? Math.max(...longTasks) : 0;
    report('nfr004-ui-interaction-during-output', {
      totalLines: TOTAL_LINES,
      runSeconds: Number(ingestSeconds.toFixed(1)),
      linesPerSecond: round(TOTAL_LINES / ingestSeconds),
      probeSamples: interaction.samples,
      stillRunningDuringProbe,
      filterP50Ms: round(median(interaction.filter)),
      filterP95Ms: round(percentile(interaction.filter, 0.95)),
      scrollP50Ms: round(median(interaction.scroll)),
      scrollP95Ms: round(percentile(interaction.scroll, 0.95)),
      maxInteractionMs: round(Math.max(...allInteractions)),
      longTasks: longTasks.length,
      maxLongTaskMs: round(maxLongTask),
      maxRenderedRows: interaction.maxRows,
      finalRenderedRows: finalRows,
      renderLimit: RENDER_LIMIT,
    });
    if (PRODUCTION_BUNDLE) {
      expect(stillRunningDuringProbe).toBe(true); // the probe really overlapped with live output
      expect(interaction.samples).toBeGreaterThanOrEqual(10);
      expect(percentile(allInteractions, 0.95)).toBeLessThanOrEqual(MAX_INTERACTION_MS);
      expect(Math.max(...allInteractions)).toBeLessThanOrEqual(MAX_INTERACTION_MS);
      expect(maxLongTask).toBeLessThanOrEqual(MAX_INTERACTION_MS);
    }
    expect(interaction.maxRows).toBeGreaterThan(0);
    expect(interaction.maxRows).toBeLessThanOrEqual(RENDER_LIMIT);
    expect(finalRows).toBeLessThanOrEqual(RENDER_LIMIT);

    // The "download full log" link really delivers the whole output.
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000 }),
      page.getByRole('link', { name: 'Tải log đầy đủ' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`execution-${executionId}.log`);
    const uiDownload = await download.createReadStream();
    let uiBytes = 0;
    for await (const chunk of uiDownload) uiBytes += (chunk as Buffer).length;
    expect(uiBytes).toBeGreaterThan(TOTAL_LINES * 50);

    // Direct download while probing the backend: it must keep answering (no event-loop freeze).
    const healthLatencies: number[] = [];
    let downloading = true;
    const prober = (async () => {
      while (downloading) {
        const probeStart = Date.now();
        const health = await api.get('/api/v1/health');
        expect(health.ok()).toBe(true);
        healthLatencies.push(Date.now() - probeStart);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    })();
    const downloadStart = Date.now();
    const response = await api.get(`/api/v1/executions/${executionId}/log`);
    const body = (await response.body()).toString('utf8');
    const downloadMs = Date.now() - downloadStart;
    downloading = false;
    await prober;

    expect(response.status()).toBe(200);
    const lines = body.split('\n');
    expect(lines.pop()).toBe('');
    const stdoutLines = lines.filter((line) => line.startsWith('line '));
    const stderrLines = lines.filter((line) => line.startsWith('err '));
    // Every line arrived, in order within each channel (stdout and stderr are separate pipes).
    expect(stdoutLines).toHaveLength(TOTAL_LINES - TOTAL_LINES / 1000);
    expect(stderrLines).toHaveLength(TOTAL_LINES / 1000);
    const numbers = stdoutLines.map((line) => Number(line.split(' ')[1]));
    expect(numbers.every((value, index) => index === 0 || value > numbers[index - 1]!)).toBe(true);
    expect(numbers.at(-1)).toBe(TOTAL_LINES - 1);
    report('nfr004-log-download', {
      lines: lines.length,
      bytesMiB: Number((Buffer.byteLength(body) / 1024 ** 2).toFixed(1)),
      downloadMs,
      healthProbes: healthLatencies.length,
      maxHealthLatencyMs: round(Math.max(0, ...healthLatencies)),
      uiDownloadBytes: uiBytes,
    });
    expect(Math.max(0, ...healthLatencies)).toBeLessThanOrEqual(MAX_INTERACTION_MS);
  });
});
