import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExecutionScheduler } from '@dwp/core';
import {
  LinuxProcessInspector,
  NodeProcessDriver,
  ProcessTerminator,
  readProcessStartTicks,
} from '@dwp/host';
import {
  ExecutionsRepository,
  ManagedProcessesRepository,
  openDatabase,
  ProjectsRepository,
} from '@dwp/storage';
import { ExecutionRunner } from '../../src/executions/execution-runner';
import { LogStore } from '../../src/executions/log-store';
import { ExecutionService } from '../../src/executions/service';
import {
  AcknowledgementRequiredError,
  ProcessIdentityMismatchError,
  ProcessNotFoundError,
  ProcessesService,
  ProtectedProcessError,
} from '../../src/processes/service';

// Real processes and full /proc scans: be generous on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

async function waitFor<T>(read: () => Promise<T | undefined | false> | T | undefined | false) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  return readProcessStartTicks(pid) !== undefined && !isZombie(pid);
}

function isZombie(pid: number): boolean {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return raw.slice(raw.lastIndexOf(')') + 2, raw.lastIndexOf(')') + 3) === 'Z';
  } catch {
    return true;
  }
}

const LONG_RUNNING = 'setInterval(() => {}, 1000)';
// Spawns a grandchild and reports its pid.
const WITH_CHILD =
  "const {spawn}=require('node:child_process');" +
  "const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});" +
  "console.log('child='+c.pid);setInterval(()=>{},1000)";

describe('ProcessesService', () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let executions: ExecutionsRepository;
  let registry: ManagedProcessesRepository;
  let projectId: string;
  const executionServices: ExecutionService[] = [];
  const strangers: ChildProcess[] = [];
  const extraPids: number[] = [];

  const inspector = new LinuxProcessInspector();
  const terminator = new ProcessTerminator({ inspector });

  /** A backend instance: execution service + process service wired as the server will wire them. */
  function backend() {
    const executionService: ExecutionService = new ExecutionService({
      projects,
      executions,
      runner: new ExecutionRunner(new NodeProcessDriver(), {
        gracePeriodMs: 100,
        batchIntervalMs: 10,
      }),
      logStore: new LogStore(join(directory, 'logs')),
      scheduler: new ExecutionScheduler({ maxConcurrent: 4 }),
      environment: () => ({ PATH: process.env.PATH ?? '' }),
      processRegistry: {
        registerStart: (registration) => processes.registerStart(registration),
        registerExit: (id, endedAt) => processes.registerExit(id, endedAt),
      },
    });
    const processes: ProcessesService = new ProcessesService({
      inspector,
      terminator,
      registry,
      active: () => executionService.activeProcesses(),
      stopExecution: (id) => executionService.cancel(id),
      stopGraceMs: 200,
    });
    executionServices.push(executionService);
    return { executionService, processes };
  }

  function action(name: string, script: string) {
    return projects.createAction({
      projectId,
      category: 'run',
      name,
      executable: process.execPath,
      args: ['-e', script],
      workingDirectory: directory,
    });
  }

  function spawnStranger(script = LONG_RUNNING): ChildProcess {
    const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] });
    strangers.push(child);
    return child;
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-processes-'));
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    executions = new ExecutionsRepository(database);
    registry = new ManagedProcessesRepository(database);
    projectId = projects.createProject({ name: 'Demo', path: directory }).id;
  });

  afterEach(async () => {
    for (const child of strangers.splice(0)) child.kill('SIGKILL');
    for (const pid of extraPids.splice(0)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
    for (const service of executionServices.splice(0)) await service.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  async function startManaged(executionService: ExecutionService, script = LONG_RUNNING) {
    const run = action(`Run ${Math.random()}`, script);
    const execution = executionService.startAction(run.id);
    const ref = await waitFor(() => executionService.activeProcesses()[0]);
    return { execution, run, ref };
  }

  it('lists a managed process with its execution, project and action association', async () => {
    const { executionService, processes } = backend();
    const { execution, run, ref } = await startManaged(executionService);

    const { processes: listed } = await processes.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      pid: ref.identity.pid,
      status: 'managed',
      managed: true,
      executionId: execution.id,
      projectId,
      actionId: run.id,
      rootPid: null,
      depth: 0,
      ppid: process.pid,
      protected: false,
    });
    expect(listed[0]?.startTicks).toBe(ref.identity.startTicks);
    expect(listed[0]?.args).toEqual(['-e', LONG_RUNNING]);
    expect(registry.listRunning().map((r) => r.id)).toEqual([ref.identity.id]);
  });

  it('shows descendants of a managed process as part of its tree', async () => {
    const { executionService, processes } = backend();
    const { ref, execution } = await startManaged(executionService, WITH_CHILD);

    const tree = await waitFor(async () => {
      const detail = await processes.detail(ref.identity.pid);
      return detail && detail.tree.length === 2 ? detail : undefined;
    });
    const [root, child] = tree.tree;
    expect(root).toMatchObject({ pid: ref.identity.pid, depth: 0, status: 'managed' });
    expect(child).toMatchObject({
      ppid: ref.identity.pid,
      rootPid: ref.identity.pid,
      depth: 1,
      status: 'managed',
      executionId: execution.id,
    });
    expect(tree.requiresAcknowledgement).toBe(false);
    const { processes: listed } = await processes.list();
    expect(listed.map((p) => p.pid)).toEqual([ref.identity.pid, child?.pid]);
  });

  it('keeps unmanaged processes out of the portal scope and lists them as unmanaged in scope all', async () => {
    const { processes } = backend();
    const marker = `stranger-${process.pid}-${Date.now()}`;
    const stranger = spawnStranger(`${LONG_RUNNING}; /* ${marker} */`);
    const pid = stranger.pid as number;

    expect((await processes.list()).processes).toEqual([]);
    const all = await waitFor(async () => {
      const result = await processes.list({ scope: 'all', query: marker });
      return result.processes.length > 0 ? result : undefined;
    });
    expect(all.processes.map((p) => p.pid)).toEqual([pid]);
    expect(all.processes[0]).toMatchObject({
      status: 'unmanaged',
      managed: false,
      executionId: null,
    });
    expect((await processes.detail(pid))?.requiresAcknowledgement).toBe(true);
    expect((await processes.list({ scope: 'all', limit: 1 })).truncated).toBe(true);
  });

  it('stops a managed process normally through its execution, without acknowledgement', async () => {
    const { executionService, processes } = backend();
    const { execution, ref } = await startManaged(executionService, WITH_CHILD);
    const childPid = await waitFor(async () => {
      const detail = await processes.detail(ref.identity.pid);
      return detail?.tree[1]?.pid;
    });

    const result = await processes.stop(ref.identity.pid);
    expect(result).toMatchObject({
      pid: ref.identity.pid,
      status: 'managed',
      outcome: 'stopped',
      method: 'execution_cancel',
      executionId: execution.id,
      survivors: [],
    });
    expect(executionService.get(execution.id)?.state).toBe('cancelled');
    await waitFor(() => !isAlive(childPid));
    expect(isAlive(ref.identity.pid)).toBe(false);
    await waitFor(() => registry.get(ref.identity.id)?.state === 'exited');
  });

  it('refuses to stop an unmanaged process without acknowledgement and leaves it running', async () => {
    const { processes } = backend();
    const stranger = spawnStranger();
    const pid = stranger.pid as number;
    await waitFor(() => processes.get(pid));

    const attempt = processes.stop(pid);
    await expect(attempt).rejects.toBeInstanceOf(AcknowledgementRequiredError);
    await expect(attempt).rejects.toMatchObject({ code: 'ACKNOWLEDGEMENT_REQUIRED', pid });
    await expect(processes.stop(pid, { acknowledged: false })).rejects.toMatchObject({
      code: 'ACKNOWLEDGEMENT_REQUIRED',
    });
    expect(isAlive(pid)).toBe(true);
    expect(stranger.exitCode).toBeNull();
  });

  it('stops an unmanaged process once acknowledged, after checking its identity', async () => {
    const { processes } = backend();
    const stranger = spawnStranger();
    const pid = stranger.pid as number;
    const info = await waitFor(() => processes.get(pid));
    const exited = new Promise((resolve) => stranger.once('exit', resolve));

    const result = await processes.stop(pid, {
      acknowledged: true,
      expectedStartTicks: info.startTicks as number,
    });
    await exited;
    expect(result).toMatchObject({ status: 'unmanaged', outcome: 'stopped', method: 'terminate' });
    expect(result.signalled).toContain(pid);
    expect(isAlive(pid)).toBe(false);
  });

  it('rejects an acknowledged stop when the pid no longer has the inspected identity', async () => {
    const { processes } = backend();
    const stranger = spawnStranger();
    const pid = stranger.pid as number;
    const info = await waitFor(() => processes.get(pid));

    await expect(
      processes.stop(pid, {
        acknowledged: true,
        expectedStartTicks: (info.startTicks as number) + 1,
      }),
    ).rejects.toBeInstanceOf(ProcessIdentityMismatchError);
    expect(isAlive(pid)).toBe(true);
  });

  it('reports a missing process and never touches the backend, its ancestors or pid 1', async () => {
    const { processes } = backend();
    await expect(processes.stop(4_194_303, { acknowledged: true })).rejects.toBeInstanceOf(
      ProcessNotFoundError,
    );
    for (const pid of [process.pid, process.ppid, 1, 2]) {
      await expect(processes.stop(pid, { acknowledged: true })).rejects.toBeInstanceOf(
        ProtectedProcessError,
      );
    }
    const self = await processes.get(process.pid);
    expect(self?.protected).toBe(true);
  });

  describe('after a backend restart', () => {
    it('reports a surviving process without an execution as orphan, never kills it, and lets it be stopped safely', async () => {
      const first = backend();
      const { execution, ref } = await startManaged(first.executionService);
      const pid = ref.identity.pid;

      // The "new backend" has its own runner/registry view: it knows nothing about the process.
      const second = backend();
      expect(second.executionService.recoverOnStartup()).toBe(1);
      expect(second.executionService.get(execution.id)).toMatchObject({
        state: 'failed',
        signal: 'INTERRUPTED',
      });
      expect(await second.processes.reconcileOnStartup()).toEqual({ orphans: 1, lost: 0 });
      expect(isAlive(pid)).toBe(true);

      const { processes: listed } = await second.processes.list();
      expect(listed[0]).toMatchObject({
        pid,
        status: 'orphan',
        managed: true,
        executionId: execution.id,
        projectId,
      });
      // Listing is read-only.
      expect(isAlive(pid)).toBe(true);

      const result = await second.processes.stop(pid);
      expect(result).toMatchObject({ status: 'orphan', method: 'terminate', outcome: 'stopped' });
      expect(isAlive(pid)).toBe(false);
      expect(registry.get(ref.identity.id)?.state).toBe('exited');
      expect((await second.processes.list()).processes).toEqual([]);
    });

    it('reports processes that are gone, or whose pid was reused, as lost', async () => {
      const { processes } = backend();
      const dead = spawnStranger('process.exit(0)');
      const deadPid = dead.pid as number;
      const deadTicks = readProcessStartTicks(deadPid) as number;
      await new Promise((resolve) => dead.once('exit', resolve));

      const reusedBy = spawnStranger();
      const reusedPid = reusedBy.pid as number;
      const command = { executable: 'node', args: ['server.js'], cwd: directory };
      const common = { executionId: 'e1', projectId, actionId: 'a1', commandHash: 'h', command };
      registry.register({
        id: 'gone',
        ...common,
        pid: deadPid,
        startTicks: deadTicks,
        startedAt: Date.now() - 5000,
      });
      registry.register({
        id: 'reused',
        ...common,
        pid: reusedPid,
        startTicks: (readProcessStartTicks(reusedPid) as number) - 777,
        startedAt: Date.now() - 600_000,
      });

      expect(await processes.reconcileOnStartup()).toEqual({ orphans: 0, lost: 2 });
      expect(registry.get('gone')).toMatchObject({ state: 'lost' });
      expect(registry.get('reused')?.lostReason).toMatch(/reused/);
      expect(isAlive(reusedPid)).toBe(true);

      const { processes: listed } = await processes.list();
      expect(listed.map((p) => [p.pid, p.status, p.managed]).sort()).toEqual(
        [
          [deadPid, 'lost', false],
          [reusedPid, 'lost', false],
        ].sort(),
      );
      expect(listed.every((p) => p.lostReason !== null)).toBe(true);
      // The reused pid is now a stranger: stopping it still needs acknowledgement.
      await expect(processes.stop(reusedPid)).rejects.toBeInstanceOf(AcknowledgementRequiredError);
      expect((await processes.get(deadPid))?.status).toBe('lost');
    });

    it('does not treat a freshly started process of this backend as an orphan or lost', async () => {
      const { executionService, processes } = backend();
      const { ref } = await startManaged(executionService);
      expect(await processes.reconcileOnStartup()).toEqual({ orphans: 0, lost: 0 });
      expect((await processes.list()).processes[0]).toMatchObject({
        pid: ref.identity.pid,
        status: 'managed',
      });
    });
  });
});
