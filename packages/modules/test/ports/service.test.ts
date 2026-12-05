import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExecutionScheduler } from '@dwp/core';
import {
  LinuxPortInspector,
  LinuxProcessInspector,
  NodeProcessDriver,
  ProcessTerminator,
} from '@dwp/host';
import {
  ExecutionsRepository,
  ManagedProcessesRepository,
  openDatabase,
  PortBindingsRepository,
  ProjectsRepository,
} from '@dwp/storage';
import { ExecutionRunner } from '../../src/executions/execution-runner';
import { LogStore } from '../../src/executions/log-store';
import { ExecutionService } from '../../src/executions/service';
import { PortServiceError, PortsService } from '../../src/ports/service';
import { ProcessesService } from '../../src/processes/service';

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

/** A port that was free a moment ago, with some headroom above it. */
async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        const value = typeof address === 'object' && address ? address.port : 0;
        server.close(() => resolve(value));
      });
    });
    if (port >= 2000 && port < 60_000) return port;
  }
}

const listenScript = (port: number) =>
  `require('node:net').createServer(()=>{}).listen(${port},'127.0.0.1',()=>console.log('listening'));`;

describe('PortsService', () => {
  let directory: string;
  let database: ReturnType<typeof openDatabase>;
  let projects: ProjectsRepository;
  let bindings: PortBindingsRepository;
  let service: PortsService;
  let executionService: ExecutionService;
  let projectId: string;
  const strangers: ChildProcess[] = [];

  function listener(port: number): ChildProcess {
    const child = spawn(process.execPath, ['-e', listenScript(port)], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    strangers.push(child);
    return child;
  }

  function action(name: string, script = 'setInterval(()=>{},1000)', forProject = projectId) {
    return projects.createAction({
      projectId: forProject,
      category: 'run',
      name,
      executable: process.execPath,
      args: ['-e', script],
      workingDirectory: directory,
    });
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-ports-'));
    database = openDatabase(':memory:');
    projects = new ProjectsRepository(database);
    bindings = new PortBindingsRepository(database);
    const executions = new ExecutionsRepository(database);
    const registry = new ManagedProcessesRepository(database);
    projectId = projects.createProject({ name: 'Demo', path: directory }).id;

    const inspector = new LinuxProcessInspector();
    const processes: ProcessesService = new ProcessesService({
      inspector,
      terminator: new ProcessTerminator({ inspector }),
      registry,
      active: () => executionService.activeProcesses(),
      stopExecution: (id) => executionService.cancel(id),
    });
    executionService = new ExecutionService({
      projects,
      executions,
      runner: new ExecutionRunner(new NodeProcessDriver(), {
        gracePeriodMs: 100,
        batchIntervalMs: 10,
      }),
      logStore: new LogStore(join(directory, 'logs')),
      scheduler: new ExecutionScheduler({ maxConcurrent: 4 }),
      environment: () => ({ PATH: process.env.PATH ?? '' }),
      processRegistry: processes,
    });
    service = new PortsService({
      ports: new LinuxPortInspector(),
      processes,
      bindings,
      projects,
    });
  });

  afterEach(async () => {
    for (const child of strangers.splice(0)) child.kill('SIGKILL');
    await executionService.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  });

  describe('check', () => {
    it('reports a free port as available with no owner', async () => {
      const port = await freePort();
      expect(await service.check(port)).toEqual({
        port,
        available: true,
        owner: null,
        ownerUnknown: false,
        bindings: [],
      });
    });

    it('reports the unmanaged process that holds a port, and leaves it running', async () => {
      const port = await freePort();
      const child = listener(port);
      const check = await waitFor(async () => {
        const result = await service.check(port);
        return result.available ? undefined : result;
      });

      expect(check.owner).toMatchObject({
        pid: child.pid,
        status: 'unmanaged',
        managed: false,
        executionId: null,
        projectId: null,
      });
      expect(check.owner?.command).toBe(process.execPath);
      expect(check.ownerUnknown).toBe(false);
      expect(child.exitCode).toBeNull();
      expect(child.signalCode).toBeNull();
    });

    it('identifies a managed owner through its process identity, with execution and project', async () => {
      const port = await freePort();
      const run = action('Serve', listenScript(port) + 'setInterval(()=>{},1000)');
      const execution = executionService.startAction(run.id);
      const check = await waitFor(async () => {
        const result = await service.check(port);
        return result.owner ? result : undefined;
      });
      expect(check.owner).toMatchObject({
        managed: true,
        status: 'managed',
        executionId: execution.id,
        projectId,
        actionId: run.id,
      });
    });

    it('does not call a stranger managed just because a binding exists for its port', async () => {
      const port = await freePort();
      bindings.create({ projectId, port, label: 'web' });
      listener(port);
      const check = await waitFor(async () => {
        const result = await service.check(port);
        return result.available ? undefined : result;
      });
      expect(check.owner?.managed).toBe(false);
      expect(check.bindings).toHaveLength(1);
    });

    it('rejects ports outside 1-65535', async () => {
      await expect(service.check(0)).rejects.toMatchObject({ code: 'INVALID_PORT' });
      await expect(service.check(70_000)).rejects.toBeInstanceOf(PortServiceError);
    });
  });

  describe('list', () => {
    it('lists listening sockets with owners and bindings', async () => {
      const port = await freePort();
      const child = listener(port);
      bindings.create({ projectId, port });
      const listed = await waitFor(async () => {
        const result = await service.list();
        return result.listeners.find((entry) => entry.port === port) ? result : undefined;
      });
      const entry = listed.listeners.find((candidate) => candidate.port === port);
      expect(entry).toMatchObject({ address: '127.0.0.1', family: 'tcp4', pid: child.pid });
      expect(entry?.owner?.managed).toBe(false);
      expect(entry?.bindings).toHaveLength(1);
      expect((await service.list({ query: String(port) })).listeners).toHaveLength(1);
      expect((await service.list({ query: 'definitely-not-a-command' })).listeners).toEqual([]);
    });
  });

  describe('bindings', () => {
    it('creates, lists, updates and deletes bindings for a project and an action', () => {
      const run = action('Serve');
      const wide = service.createBinding({ projectId, port: 4100, label: 'web' });
      const scoped = service.createBinding({ projectId, actionId: run.id, port: 4101 });
      expect(service.listBindings({ projectId }).map((b) => b.port)).toEqual([4100, 4101]);
      expect(service.getBinding(scoped.id).actionId).toBe(run.id);
      expect(service.updateBinding(wide.id, { port: 4102, label: 'api' })).toMatchObject({
        port: 4102,
        label: 'api',
      });
      service.deleteBinding(wide.id);
      expect(() => service.getBinding(wide.id)).toThrow(PortServiceError);
      expect(() => service.deleteBinding(wide.id)).toThrow(/not found/i);
    });

    it('validates ports, targets and duplicates with stable error codes', () => {
      const otherProject = projects.createProject({
        name: 'Other',
        path: join(directory, 'other'),
      });
      const otherAction = action('Other action', 'setInterval(()=>{},1000)', otherProject.id);
      const codeOf = (fn: () => unknown) => {
        try {
          fn();
        } catch (error) {
          return (error as PortServiceError).code;
        }
        return undefined;
      };
      expect(codeOf(() => service.createBinding({ projectId, port: 0 }))).toBe('INVALID_PORT');
      expect(codeOf(() => service.createBinding({ projectId: 'missing', port: 4100 }))).toBe(
        'BINDING_TARGET_NOT_FOUND',
      );
      expect(
        codeOf(() => service.createBinding({ projectId, actionId: otherAction.id, port: 4100 })),
      ).toBe('BINDING_TARGET_NOT_FOUND');
      service.createBinding({ projectId, port: 4100 });
      expect(codeOf(() => service.createBinding({ projectId, port: 4100 }))).toBe(
        'BINDING_CONFLICT',
      );
      expect(codeOf(() => service.updateBinding('missing', { label: 'x' }))).toBe(
        'BINDING_NOT_FOUND',
      );
    });
  });

  describe('suggest', () => {
    it('proposes up to three nearby free ports that are not bound elsewhere', async () => {
      const port = await freePort();
      bindings.create({ projectId, port: port + 1 });
      const { suggestions } = await service.suggest(port);
      expect(suggestions.length).toBeGreaterThan(0);
      expect(suggestions.length).toBeLessThanOrEqual(3);
      expect(new Set(suggestions).size).toBe(suggestions.length);
      expect(suggestions).not.toContain(port);
      expect(suggestions).not.toContain(port + 1);
      for (const candidate of suggestions) {
        expect(Math.abs(candidate - port)).toBeLessThanOrEqual(200);
        expect(candidate).toBeGreaterThanOrEqual(1024);
        expect(await new LinuxPortInspector().isAvailable(candidate)).toBe(true);
      }
      expect((await service.suggest(port, 1)).suggestions).toHaveLength(1);
    });

    it('never suggests a privileged port', async () => {
      const { suggestions } = await service.suggest(80);
      expect(suggestions.every((candidate) => candidate >= 1024)).toBe(true);
    });
  });

  describe('preflight', () => {
    function setActionPort(actionId: string, port: number) {
      database.prepare('UPDATE actions SET port = ? WHERE id = ?').run(port, actionId);
    }

    it('reports no conflict when the action has no port to check', async () => {
      const run = action('No port');
      expect(await service.preflight({ actionId: run.id })).toEqual({
        actionId: run.id,
        port: null,
        source: 'none',
        conflict: false,
        owner: null,
        ownerUnknown: false,
        suggestions: [],
      });
    });

    it('reports no conflict when the action port is free', async () => {
      const port = await freePort();
      const run = action('Free');
      setActionPort(run.id, port);
      expect(await service.preflight({ actionId: run.id })).toMatchObject({
        port,
        source: 'action',
        conflict: false,
        owner: null,
        suggestions: [],
      });
    });

    it('detects an occupied port, names the owner, suggests alternatives and stops nothing', async () => {
      const port = await freePort();
      const child = listener(port);
      const run = action('Conflicting');
      setActionPort(run.id, port);
      // Another action already claims the next port, so it must not be offered.
      const other = action('Other');
      bindings.create({ projectId, actionId: other.id, port: port + 1 });
      await waitFor(async () => !(await service.check(port)).available);

      const result = await service.preflight({ actionId: run.id });
      expect(result).toMatchObject({
        actionId: run.id,
        port,
        source: 'action',
        conflict: true,
        ownerUnknown: false,
      });
      expect(result.owner).toMatchObject({ pid: child.pid, managed: false });
      expect(result.suggestions.length).toBeGreaterThan(0);
      expect(result.suggestions.length).toBeLessThanOrEqual(3);
      expect(result.suggestions).not.toContain(port);
      expect(result.suggestions).not.toContain(port + 1);
      expect(child.exitCode).toBeNull();
      expect(child.signalCode).toBeNull();
      // The owner is still reachable: the conflict was only reported.
      expect((await service.check(port)).available).toBe(false);
    });

    it('falls back to the action binding and honours an explicit port override', async () => {
      const bound = await freePort();
      const typed = await freePort();
      const run = action('Bound');
      bindings.create({ projectId, actionId: run.id, port: bound });
      expect(await service.preflight({ actionId: run.id })).toMatchObject({
        port: bound,
        source: 'binding',
        conflict: false,
      });
      expect(await service.preflight({ actionId: run.id, port: typed })).toMatchObject({
        port: typed,
        source: 'request',
      });
    });

    it('rejects an unknown action', async () => {
      await expect(service.preflight({ actionId: 'missing' })).rejects.toMatchObject({
        code: 'BINDING_TARGET_NOT_FOUND',
      });
    });
  });
});
