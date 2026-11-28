import type { Route } from '@playwright/test';
import type { PortBindingDto, PortListenerDto, PortOwnerDto, ProcessDto } from '@dwp/contracts';
import { MockApi, type MockProject } from './support';

// ---------------------------------------------------------------------------
// Mocked processes + ports API (docs/15-processes-ports-contract.md). It mirrors the server's
// rules that the UI depends on: 412 without `acknowledged`, 403 for protected pids, 409 when
// `expectedStartTicks` no longer matches, `scope=portal` hiding unmanaged processes.
// ---------------------------------------------------------------------------

export function makeProcess(overrides: Partial<ProcessDto> & { pid: number }): ProcessDto {
  return {
    ppid: 1,
    startTicks: overrides.pid * 100,
    startedAt: 1_700_000_000_000,
    name: `proc-${overrides.pid}`,
    command: 'node',
    args: [],
    user: 'dev',
    status: 'unmanaged',
    managed: false,
    executionId: null,
    projectId: null,
    actionId: null,
    rootPid: null,
    depth: 0,
    kernelState: 'S',
    cpuTimeMs: 1500,
    rssBytes: 64 * 1024 * 1024,
    threads: 4,
    lostReason: null,
    protected: false,
    ...overrides,
  };
}

export function ownerOf(process: ProcessDto): PortOwnerDto {
  return {
    pid: process.pid,
    command: process.command,
    args: process.args,
    startTicks: process.startTicks,
    user: process.user,
    status: process.status,
    managed: process.managed,
    executionId: process.executionId,
    projectId: process.projectId,
    actionId: process.actionId,
  };
}

export function makeListener(
  port: number,
  owner: ProcessDto | null,
  overrides: Partial<PortListenerDto> = {},
): PortListenerDto {
  return {
    port,
    address: '0.0.0.0',
    family: 'tcp4',
    pid: owner?.pid ?? null,
    owner: owner ? ownerOf(owner) : null,
    bindings: [],
    ...overrides,
  };
}

export type StopFailure = 'identity' | 'protected' | 'not_found';

export const processFixtures = {
  init: makeProcess({
    pid: 1,
    ppid: 0,
    name: 'systemd',
    command: '/sbin/init',
    user: 'root',
    protected: true,
  }),
  backend: makeProcess({
    pid: 2000,
    name: 'dwp-server',
    command: 'node',
    args: ['apps/server/src/main.ts'],
    protected: true,
  }),
  npm: makeProcess({
    pid: 4100,
    ppid: 2000,
    name: 'npm',
    command: 'npm',
    args: ['run', 'dev'],
    status: 'managed',
    managed: true,
    executionId: 'exec-1',
    projectId: 'p-alpha',
    actionId: 'a-alpha-run',
  }),
  vite: makeProcess({
    pid: 4101,
    ppid: 4100,
    name: 'vite',
    command: 'node',
    args: ['vite', '--port', '3000'],
    status: 'managed',
    managed: true,
    executionId: 'exec-1',
    projectId: 'p-alpha',
    actionId: 'a-alpha-run',
    rootPid: 4100,
    depth: 1,
  }),
  esbuild: makeProcess({
    pid: 4102,
    ppid: 4101,
    name: 'esbuild',
    command: 'esbuild',
    args: ['--service'],
    status: 'managed',
    managed: true,
    executionId: 'exec-1',
    projectId: 'p-alpha',
    actionId: 'a-alpha-run',
    rootPid: 4100,
    depth: 2,
  }),
  orphan: makeProcess({
    pid: 4200,
    ppid: 1,
    name: 'worker',
    command: 'node',
    args: ['worker.js'],
    status: 'orphan',
    managed: true,
    projectId: 'p-beta',
  }),
  lost: makeProcess({
    pid: 4300,
    ppid: null,
    startTicks: null,
    name: 'old-run',
    command: 'python3',
    args: ['app.py'],
    status: 'lost',
    managed: false,
    kernelState: null,
    cpuTimeMs: null,
    rssBytes: null,
    threads: null,
    lostReason: 'Process không còn tồn tại sau khi backend khởi động lại.',
  }),
  postgres: makeProcess({
    pid: 5000,
    name: 'postgres',
    command: '/usr/lib/postgresql/16/bin/postgres',
    args: ['-D', '/var/lib/postgresql/16/main'],
    user: 'postgres',
  }),
  http: makeProcess({
    pid: 5100,
    name: 'python3',
    command: 'python3',
    args: ['-m', 'http.server', '8000'],
  }),
};

export const allProcesses = Object.values(processFixtures);

export class ProcessPortsApi extends MockApi {
  processes: ProcessDto[] = [];
  listeners: PortListenerDto[] = [];
  bindings: PortBindingDto[] = [];
  unreadableProcesses = 0;
  /** `limit` is honoured; a smaller one sets `truncated`. */
  processFailures = 0;
  portFailures = 0;
  preflightFailures = 0;
  processDetailFailures = 0;
  latencyMs = 0;
  /** When set, replaces the `limit` the screen asked for (to produce `truncated`). */
  forceProcessLimit: number | null = null;
  /** Makes the stop of one pid fail the way the server would. */
  stopFailures = new Map<number, StopFailure>();
  private bindingCounter = 0;

  constructor(projects: MockProject[]) {
    super(projects);
  }

  seedProcesses(...processes: ProcessDto[]) {
    this.processes = structuredClone(processes);
  }

  seedBindings(...bindings: PortBindingDto[]) {
    this.bindings = structuredClone(bindings);
  }

  /** Listeners derive from the processes unless seeded explicitly. */
  seedListeners(...listeners: PortListenerDto[]) {
    this.listeners = structuredClone(listeners);
  }

  private descendants(pid: number): ProcessDto[] {
    const result: ProcessDto[] = [];
    const visit = (parent: number) => {
      for (const child of this.processes.filter(
        (item) => item.ppid === parent && item.pid !== parent,
      )) {
        result.push(child);
        visit(child.pid);
      }
    };
    visit(pid);
    return result;
  }

  private listenerFor(port: number) {
    return this.listeners.find((listener) => listener.port === port);
  }

  private freePorts(from: number, count: number): number[] {
    const taken = new Set([
      ...this.listeners.map((listener) => listener.port),
      ...this.bindings.map((binding) => binding.port),
    ]);
    const result: number[] = [];
    for (let port = from + 1; port <= 65_535 && result.length < count; port += 1) {
      if (!taken.has(port)) result.push(port);
    }
    return result;
  }

  override async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    if (!path.startsWith('/processes') && !path.startsWith('/ports')) return super.handle(route);

    const method = request.method();
    const body = request.postData() ? (JSON.parse(request.postData() as string) as unknown) : null;
    this.requests.push({ method, path, search: url.search, body });
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const error = (status: number, code: string, message: string) =>
      json(status, { error: { code, message, requestId: 'req-mock' } });
    const query = url.searchParams;
    if (this.latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, this.latencyMs));

    // --- Processes -----------------------------------------------------------------------
    if (method === 'GET' && path === '/processes') {
      if (this.processFailures > 0) {
        this.processFailures -= 1;
        return error(500, 'INTERNAL_ERROR', 'Không đọc được danh sách process.');
      }
      const scope = query.get('scope') ?? 'portal';
      const needle = (query.get('query') ?? '').toLowerCase();
      const limit = this.forceProcessLimit ?? Number(query.get('limit') ?? 200);
      const matching = this.processes
        .filter((item) => scope === 'all' || item.status !== 'unmanaged')
        .filter(
          (item) =>
            !needle ||
            [String(item.pid), item.name, item.command, ...item.args, item.user ?? '']
              .join(' ')
              .toLowerCase()
              .includes(needle),
        );
      return json(200, {
        data: { processes: matching.slice(0, limit), truncated: matching.length > limit },
      });
    }
    const processMatch = path.match(/^\/processes\/(\d+)(\/stop)?$/);
    if (processMatch) {
      const pid = Number(processMatch[1]);
      const current = this.processes.find((item) => item.pid === pid);
      if (!processMatch[2] && method === 'GET') {
        if (this.processDetailFailures > 0) {
          this.processDetailFailures -= 1;
          return error(500, 'INTERNAL_ERROR', 'Không đọc được chi tiết process.');
        }
        if (!current) return error(404, 'NOT_FOUND', 'The process was not found.');
        return json(200, {
          data: {
            ...current,
            tree: [current, ...this.descendants(pid)],
            requiresAcknowledgement: !current.managed,
          },
        });
      }
      if (processMatch[2] && method === 'POST') {
        const input = (body ?? {}) as { acknowledged?: boolean; expectedStartTicks?: number };
        const forced = this.stopFailures.get(pid);
        if (forced === 'not_found' || !current) {
          return error(404, 'NOT_FOUND', 'The process was not found.');
        }
        if (forced === 'protected' || current.protected) {
          return error(403, 'FORBIDDEN', 'The process is protected.');
        }
        if (forced === 'identity') {
          return error(409, 'CONFLICT', 'The pid now belongs to a different process.');
        }
        if (!current.managed && input.acknowledged !== true) {
          return error(412, 'CONFIRMATION_REQUIRED', 'Acknowledgement required.');
        }
        if (
          input.expectedStartTicks !== undefined &&
          input.expectedStartTicks !== current.startTicks
        ) {
          return error(409, 'CONFLICT', 'The pid now belongs to a different process.');
        }
        const gone = [current, ...this.descendants(pid)];
        this.processes = this.processes.filter((item) => !gone.includes(item));
        this.listeners = this.listeners.filter(
          (listener) => !gone.some((item) => item.pid === listener.pid),
        );
        return json(200, {
          data: {
            pid,
            status: current.status,
            outcome: 'stopped',
            method: current.executionId ? 'execution_cancel' : 'terminate',
            executionId: current.executionId,
            signalled: gone.map((item) => item.pid),
            killed: [],
            survivors: [],
          },
        });
      }
    }

    // --- Ports ---------------------------------------------------------------------------
    if (path.startsWith('/ports')) {
      if (method === 'GET' && path === '/ports') {
        if (this.portFailures > 0) {
          this.portFailures -= 1;
          return error(500, 'INTERNAL_ERROR', 'Không đọc được danh sách cổng.');
        }
        const needle = (query.get('query') ?? '').toLowerCase();
        const listeners = this.listeners.filter(
          (listener) =>
            !needle ||
            String(listener.port).includes(needle) ||
            [listener.owner?.command ?? '', ...(listener.owner?.args ?? [])]
              .join(' ')
              .toLowerCase()
              .includes(needle),
        );
        return json(200, {
          data: { listeners, unreadableProcesses: this.unreadableProcesses },
        });
      }
      if (method === 'POST' && path === '/ports/preflight') {
        if (this.preflightFailures > 0) {
          this.preflightFailures -= 1;
          return error(500, 'INTERNAL_ERROR', 'Không kiểm tra được cổng.');
        }
        const input = body as { actionId: string; port?: number };
        const found = this.findAction(input.actionId);
        if (!found) return error(404, 'NOT_FOUND', 'The action was not found.');
        const binding = this.bindings.find((item) => item.actionId === input.actionId);
        const port = input.port ?? found.action.port ?? binding?.port ?? null;
        const source = input.port
          ? 'request'
          : found.action.port
            ? 'action'
            : binding
              ? 'binding'
              : 'none';
        const listener = port === null ? undefined : this.listenerFor(port);
        return json(200, {
          data: {
            actionId: input.actionId,
            port,
            source,
            conflict: Boolean(listener),
            owner: listener?.owner ?? null,
            ownerUnknown: Boolean(listener && !listener.owner),
            suggestions: listener && port !== null ? this.freePorts(port, 3) : [],
          },
        });
      }
      if (path === '/ports/bindings' || path.startsWith('/ports/bindings/')) {
        if (method === 'GET' && path === '/ports/bindings') {
          return json(200, { data: this.bindings });
        }
        if (method === 'POST' && path === '/ports/bindings') {
          const input = body as {
            projectId: string;
            actionId?: string | null;
            port: number;
            label?: string;
          };
          if (this.bindings.some((item) => item.port === input.port)) {
            return error(409, 'CONFLICT', 'Port is already bound.');
          }
          this.bindingCounter += 1;
          const created: PortBindingDto = {
            id: `b-new-${this.bindingCounter}`,
            projectId: input.projectId,
            actionId: input.actionId ?? null,
            port: input.port,
            label: input.label ?? '',
            createdAt: 1,
            updatedAt: 1,
          };
          this.bindings.push(created);
          return json(201, { data: created });
        }
        const bindingMatch = path.match(/^\/ports\/bindings\/([^/]+)$/);
        const target = this.bindings.find((item) => item.id === bindingMatch?.[1]);
        if (!target) return error(404, 'NOT_FOUND', 'The binding was not found.');
        if (method === 'PATCH') {
          const patch = body as { port?: number; label?: string };
          if (
            patch.port !== undefined &&
            this.bindings.some((item) => item.id !== target.id && item.port === patch.port)
          ) {
            return error(409, 'CONFLICT', 'Port is already bound.');
          }
          Object.assign(target, patch);
          return json(200, { data: target });
        }
        if (method === 'DELETE') {
          this.bindings = this.bindings.filter((item) => item.id !== target.id);
          return route.fulfill({ status: 204 });
        }
      }
      const portMatch = path.match(/^\/ports\/(\d+)(\/suggest)?$/);
      if (portMatch && method === 'GET') {
        const port = Number(portMatch[1]);
        if (portMatch[2]) {
          const count = Number(query.get('count') ?? 3);
          return json(200, { data: { port, suggestions: this.freePorts(port, count) } });
        }
        const listener = this.listenerFor(port);
        return json(200, {
          data: {
            port,
            available: !listener,
            owner: listener?.owner ?? null,
            ownerUnknown: Boolean(listener && !listener.owner),
            bindings: this.bindings.filter((item) => item.port === port),
          },
        });
      }
    }
    return error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }
}
