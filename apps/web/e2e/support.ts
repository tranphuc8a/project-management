import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';

export const viewports = [
  { name: '1280', width: 1280, height: 900 },
  { name: '1024', width: 1024, height: 768 },
  { name: '768', width: 768, height: 900 },
  { name: '390', width: 390, height: 844 },
] as const;
export const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export function captureRuntimeErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

export async function expectNoHorizontalOverflow(page: Page, label: string) {
  // A popup that is still sliding in or out sits outside its final box for a moment.
  await waitForMotionToSettle(page);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    `unexpected horizontal overflow: ${label}`,
  ).toBe(false);
}

/**
 * Waits until the page stops moving: web fonts are loaded and every finite CSS animation and
 * transition (antd motion for Select dropdowns, drawers, modals, popovers, message toasts and the
 * dark/light theme switch) has ended, then lets React unmount what the motion was keeping alive.
 * axe computes color-contrast from the colors at the moment it runs, so a scan taken mid-fade
 * reports blended colors, and a closing Select dropdown still holds its unnamed listbox. A fast
 * runner reaches the scan inside that window; a slow machine rarely does.
 */
export async function waitForMotionToSettle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const finite = () =>
      document.getAnimations().filter((animation) => {
        const timing = animation.effect?.getComputedTiming();
        return timing !== undefined && Number.isFinite(timing.endTime);
      });
    await document.fonts.ready;
    // Ending a motion lets antd start the next one (hide, then unmount), so loop until quiet.
    for (let round = 0; round < 20; round++) {
      await nextFrame();
      await nextFrame();
      const running = finite();
      if (running.length === 0) return;
      await Promise.allSettled(running.map((animation) => animation.finished));
    }
  });
}

export async function expectNoSeriousAxeViolations(page: Page, label: string) {
  await waitForMotionToSettle(page);
  const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  const serious = results.violations.filter(
    ({ impact }) => impact === 'critical' || impact === 'serious',
  );
  expect(
    serious.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target).join(' | ')}`),
    label,
  ).toEqual([]);
}

/** Confirms the "Dừng <tên>?" popconfirm that guards stopping a started execution. */
export async function confirmStop(page: Page, actionName?: string) {
  const popconfirm = page.locator('.ant-popconfirm');
  await expect(popconfirm).toBeVisible();
  if (actionName) await expect(popconfirm).toContainText(`Dừng ${actionName}?`);
  await popconfirm.getByRole('button', { name: 'Dừng', exact: true }).click();
  await expect(popconfirm).toBeHidden();
}

// ---------------------------------------------------------------------------
// Mocked API: screen states and edge cases that a real backend cannot produce on demand.
// Mirrors docs/14-executions-contract.md (run → ExecutionDto, output via /output?afterSeq).
// ---------------------------------------------------------------------------

export type MockAction = {
  id: string;
  category: string;
  name: string;
  description?: string;
  executable?: string;
  args?: string[];
  useShell?: boolean;
  workingDirectory?: string;
  timeoutMs?: number | null;
  maxAttempts?: number;
  /** TCP port of the action (US4); reported as `port` on the action DTO. */
  port?: number | null;
};

export type MockProject = {
  id: string;
  name: string;
  description: string;
  path: string;
  projectType: string | null;
  language: string | null;
  framework: string | null;
  workingDirectory: string;
  defaultPort: number | null;
  tags: string[];
  favorite: boolean;
  pinned: boolean;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  actions: MockAction[];
};

type ExecutionState =
  | 'pending'
  | 'queued'
  | 'starting'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out';

export type MockOutputEntry = {
  seq: number;
  at: string;
  stream: 'stdout' | 'stderr';
  text: string;
};

export type MockExecution = {
  id: string;
  projectId: string;
  actionId: string;
  actionName: string;
  rerunOf: string | null;
  state: ExecutionState;
  attempt: number;
  maxAttempts: number;
  exitCode: number | null;
  signal: string | null;
  timeoutMs: number | null;
  command: { executable: string; args: string[]; cwd: string; useShell: boolean };
  queuedAt: number;
  startedAt: number | null;
  endedAt: number | null;
  durationMs: number | null;
  attempts: Array<{
    attempt: number;
    state: ExecutionState;
    exitCode: number | null;
    signal: string | null;
    startedAt: number;
    endedAt: number | null;
  }>;
  environment: Record<string, string>;
  output: MockOutputEntry[];
  /** Reported by the output endpoint when earlier output was rotated away. */
  outputTruncated: boolean;
  /** Runs in a pseudo-terminal ("Run in Terminal"); a missing flag means pipes. */
  tty?: boolean;
};

export function entry(
  seq: number,
  stream: 'stdout' | 'stderr' = 'stdout',
  text = `line ${seq}\n`,
): MockOutputEntry {
  return { seq, at: new Date(1_700_000_000_000 + seq * 1000).toISOString(), stream, text };
}

export function makeExecution(overrides: Partial<MockExecution> & { id: string }): MockExecution {
  return {
    projectId: 'p-alpha',
    actionId: 'a-alpha-run',
    actionName: 'Run',
    rerunOf: null,
    state: 'running',
    attempt: 1,
    maxAttempts: 1,
    exitCode: null,
    signal: null,
    timeoutMs: null,
    command: { executable: 'npm', args: ['run', 'dev'], cwd: '/work/alpha-web', useShell: false },
    queuedAt: 1_700_000_000_000,
    startedAt: 1_700_000_000_500,
    endedAt: null,
    durationMs: null,
    attempts: [],
    environment: { NODE_ENV: 'development', PATH: '/usr/bin', API_TOKEN: '***' },
    output: [],
    outputTruncated: false,
    ...overrides,
  };
}

export function mockProject(
  overrides: Partial<MockProject> & { id: string; name: string },
): MockProject {
  return {
    description: '',
    path: `/work/${overrides.name}`,
    projectType: null,
    language: null,
    framework: null,
    workingDirectory: `/work/${overrides.name}`,
    defaultPort: null,
    tags: [],
    favorite: false,
    pinned: false,
    archived: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    actions: [],
    ...overrides,
  };
}

export const alpha = mockProject({
  id: 'p-alpha',
  name: 'alpha-web',
  language: 'TypeScript',
  framework: 'React',
  tags: ['web'],
  updatedAt: 1_700_000_900_000,
  actions: [
    { id: 'a-alpha-build', category: 'build', name: 'Build' },
    { id: 'a-alpha-run', category: 'run', name: 'Run' },
  ],
});
export const beta = mockProject({
  id: 'p-beta',
  name: 'beta-api',
  language: 'Python',
  tags: ['api'],
  favorite: true,
  actions: [{ id: 'a-beta-run', category: 'run', name: 'Run' }],
});
export const gamma = mockProject({ id: 'p-gamma', name: 'gamma-notes', pinned: true });

type ExecutionDtoShape = Omit<
  MockExecution,
  'attempts' | 'environment' | 'output' | 'outputTruncated'
>;

function pick<T extends object, K extends keyof T>(source: T, omit: readonly K[]): Omit<T, K> {
  const copy = { ...source };
  for (const key of omit) delete copy[key];
  return copy;
}

function toDto(execution: MockExecution): ExecutionDtoShape {
  return pick(execution, ['attempts', 'environment', 'output', 'outputTruncated']);
}

function toDetail(execution: MockExecution) {
  return pick(execution, ['output', 'outputTruncated']);
}

export type MockModule = {
  id: string;
  projectId: string;
  name: string;
  path: string;
  kind: string;
  defaultPort: number | null;
  createdAt: number;
  updatedAt: number;
};

export class MockApi {
  readonly requests: Array<{ method: string; path: string; search: string; body: unknown }> = [];
  projects: MockProject[];
  listFailures = 0;
  /** Every execution the mock knows, newest last. */
  executions = new Map<string, MockExecution>();
  /** What `POST /actions/:id/run` creates (identity fields are filled from the action). */
  runResult: MockExecution = makeExecution({
    id: 'exec-1',
    state: 'running',
    output: [entry(1, 'stdout', 'starting\n')],
  });
  runConflict = false;
  /** Like the server: an action with a queued/starting/running execution answers 409 on run. */
  enforceActionConflict = true;
  /** Execution id -> sequential group key it was started with. */
  private readonly groups = new Map<string, string>();
  /** State of an execution created by `POST /executions/:id/rerun`. */
  rerunState: ExecutionState = 'queued';
  /** Capabilities `GET /health` announces (`projects.duplicate`, `repos.clone`...). */
  features: string[] = [];
  /** `skipped[]` that `POST /projects/:id/duplicate` reports. */
  duplicateSkipped: Array<{ kind: 'project' | 'module' | 'action'; name: string; reason: string }> =
    [];
  /** Makes `POST /repos/clone` fail up front (INVALID_URL, TARGET_EXISTS...). */
  cloneStartError: { status: number; code: string; message: string } | null = null;
  /** The clone job: running for two polls, then done (or failed with `cloneFailure`). */
  cloneJob: {
    id: string;
    polls: number;
    request: {
      url: string;
      parentDir: string;
      directoryName?: string;
      asProject?: { name?: string };
    };
    cancelled: boolean;
  } | null = null;
  cloneFailure: { code: string; message: string } | null = null;
  /** Clone worked but registering the project failed. */
  cloneProjectError: string | null = null;
  /** Makes the next `PATCH /projects/:id` fail like the server would (e.g. PATH_NOT_ALLOWED). */
  patchError: { status: number; code: string; message: string } | null = null;
  /** Per-project modules (list-view specs); a project starts with one `web-module`. */
  moduleStore = new Map<string, MockModule[]>();
  detection: unknown = null;
  detectError: { status: number; code: string; message: string } | null = null;
  cancelFails = false;
  historyFailures = 0;
  queueFailures = 0;
  outputFailures = 0;
  detailFailures = 0;
  /** Artificial latency for the executions endpoints (to observe loading states). */
  executionsLatencyMs = 0;
  private counter = 0;

  constructor(projects: MockProject[]) {
    this.projects = projects;
  }

  cloneJobDto() {
    const job = this.cloneJob as NonNullable<MockApi['cloneJob']>;
    const name = job.request.directoryName ?? 'cloned';
    const targetPath = `${job.request.parentDir}/${name}`;
    const base = {
      id: job.id,
      url: job.request.url,
      targetPath,
      branch: null,
      depth: null,
      startedAt: 1,
      repo: null,
      project: null,
      projectError: null,
    };
    if (job.cancelled) {
      return {
        ...base,
        state: 'cancelled',
        progress: { phase: null, percent: null, message: null },
        finishedAt: 2,
        error: { code: 'CANCELLED', message: 'Clone đã bị hủy.' },
      };
    }
    if (job.polls < 4) {
      return {
        ...base,
        state: 'running',
        progress: { phase: 'Receiving objects', percent: 20 * (job.polls + 1), message: null },
        finishedAt: null,
        error: null,
      };
    }
    if (this.cloneFailure) {
      return {
        ...base,
        state: 'failed',
        progress: { phase: null, percent: null, message: null },
        finishedAt: 2,
        error: this.cloneFailure,
      };
    }
    let project: { id: string; name: string } | null = null;
    if (job.request.asProject && !this.cloneProjectError) {
      const existing = this.projects.find((p) => p.id === 'p-cloned');
      const created =
        existing ??
        mockProject({ id: 'p-cloned', name: job.request.asProject.name ?? name, path: targetPath });
      if (!existing) this.projects.push(created);
      project = { id: created.id, name: created.name };
    }
    return {
      ...base,
      state: 'succeeded',
      progress: { phase: 'Receiving objects', percent: 100, message: null },
      finishedAt: 2,
      error: null,
      repo: null,
      project,
      projectError: job.request.asProject ? this.cloneProjectError : null,
    };
  }

  modulesOf(projectId: string): MockModule[] {
    let modules = this.moduleStore.get(projectId);
    if (!modules) {
      modules = [
        {
          id: 'm1',
          projectId,
          name: 'web-module',
          path: 'apps/web',
          kind: 'service',
          defaultPort: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ];
      this.moduleStore.set(projectId, modules);
    }
    return modules;
  }

  calls(method: string, pathPattern: RegExp) {
    return this.requests.filter((r) => r.method === method && pathPattern.test(r.path));
  }

  seed(...executions: MockExecution[]) {
    for (const execution of executions)
      this.executions.set(execution.id, structuredClone(execution));
  }

  private isActive(execution: MockExecution) {
    return ['queued', 'starting', 'running'].includes(execution.state);
  }

  /** Ends an execution the way the backend would (state, exit code, timestamps). */
  settle(id: string, state: ExecutionState = 'succeeded') {
    const execution = this.executions.get(id);
    if (!execution) throw new Error(`Unknown execution ${id}`);
    execution.state = state;
    execution.exitCode = state === 'succeeded' ? 0 : state === 'failed' ? 1 : null;
    execution.endedAt = (execution.startedAt ?? execution.queuedAt) + 1000;
    execution.durationMs = 1000;
  }

  protected findAction(actionId: string) {
    for (const project of this.projects) {
      const action = project.actions.find((a) => a.id === actionId);
      if (action) return { project, action };
    }
    return null;
  }

  private actionDto(project: MockProject, a: MockAction) {
    return {
      id: a.id,
      category: a.category,
      name: a.name,
      projectId: project.id,
      moduleId: null,
      description: a.description ?? '',
      executable: a.executable ?? 'npm',
      args: a.args ?? ['run', a.category === 'build' ? 'build' : 'dev'],
      useShell: a.useShell ?? false,
      workingDirectory: a.workingDirectory ?? project.path,
      timeoutMs: a.timeoutMs ?? null,
      maxAttempts: a.maxAttempts ?? 1,
      port: a.port ?? null,
      createdAt: 1,
      updatedAt: 1,
    };
  }

  async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    const method = request.method();
    const body = request.postData() ? (JSON.parse(request.postData() as string) as unknown) : null;
    this.requests.push({ method, path, search: url.search, body });
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const error = (status: number, code: string, message: string) =>
      json(status, { error: { code, message, requestId: 'req-mock' } });
    const query = url.searchParams;

    if (method === 'GET' && path === '/projects') {
      if (this.listFailures > 0) {
        this.listFailures -= 1;
        return error(500, 'INTERNAL_ERROR', 'Máy chủ gặp lỗi khi đọc danh sách.');
      }
      const includeArchived = query.get('includeArchived') === 'true';
      return json(200, {
        data: this.projects.filter((p) => includeArchived || !p.archived),
        nextCursor: null,
      });
    }
    const flag = path.match(/^\/projects\/([^/]+)\/(favorite|pin|archive)$/);
    if (method === 'POST' && flag) {
      const project = this.projects.find((p) => p.id === flag[1]);
      const value = (body as { value: boolean }).value;
      if (!project) return error(404, 'NOT_FOUND', 'The project was not found.');
      if (flag[2] === 'favorite') project.favorite = value;
      if (flag[2] === 'pin') project.pinned = value;
      if (flag[2] === 'archive') project.archived = value;
      return json(200, { data: project });
    }

    // The realtime client creates the local session before opening its socket.
    if (method === 'POST' && path === '/session') return json(200, { data: { ok: true } });
    // The shell's bottom panel probes the terminals list; an empty list keeps the console quiet.
    if (method === 'GET' && path === '/terminals') return json(200, { data: { sessions: [] } });

    // --- Notifications (US7): the shell bell asks for the unread count on every page, so the base
    // mock answers it; specs that care about notifications use `MonitoringFilesBackupApi`.
    if (method === 'GET' && path === '/notifications/unread-count') {
      return json(200, { data: { unread: 0 } });
    }

    // --- Environments (US5): no profiles by default, so screens that only list them stay quiet.
    if (method === 'GET' && path === '/env-profiles') return json(200, { data: [] });
    const actionEnv = path.match(/^\/actions\/([^/]+)\/env-profile$/);
    if (actionEnv) {
      const profileId = method === 'PUT' ? (body as { profileId: string | null }).profileId : null;
      return json(200, { data: { actionId: actionEnv[1], profileId } });
    }

    // --- Actions -------------------------------------------------------------------------
    const createAction = path.match(/^\/projects\/([^/]+)\/actions$/);
    if (method === 'POST' && createAction) {
      const project = this.projects.find((p) => p.id === createAction[1]);
      if (!project) return error(404, 'NOT_FOUND', 'The project was not found.');
      const input = body as Omit<MockAction, 'id'>;
      if (input.workingDirectory && !input.workingDirectory.startsWith(project.path)) {
        return error(403, 'PATH_NOT_ALLOWED', 'Working directory is outside the project.');
      }
      this.counter += 1;
      const created: MockAction = { ...input, id: `a-new-${this.counter}` };
      project.actions.push(created);
      return json(201, { data: this.actionDto(project, created) });
    }
    const runMatch = path.match(/^\/actions\/([^/]+)\/run$/);
    if (method === 'POST' && runMatch) {
      const found = this.findAction(runMatch[1] as string);
      if (!found) return error(404, 'NOT_FOUND', 'The action was not found.');
      const active = [...this.executions.values()].filter((e) => this.isActive(e));
      if (
        this.runConflict ||
        (this.enforceActionConflict && active.some((e) => e.actionId === found.action.id))
      ) {
        return error(409, 'CONFLICT', 'Action đang chạy hoặc đang chờ.');
      }
      const run = body as { mode?: string; groupKey?: string; tty?: boolean } | null;
      // Several runs may start from one template: later ones get their own id.
      const taken = this.executions.has(this.runResult.id);
      this.counter += 1;
      const created = structuredClone({
        ...this.runResult,
        ...(taken ? { id: `${this.runResult.id}-${this.counter}` } : {}),
        projectId: found.project.id,
        actionId: found.action.id,
        actionName: found.action.name,
        ...(run?.tty ? { tty: true } : {}),
      });
      // Sequential runs of one group wait behind the group's unfinished work.
      if (run?.mode === 'sequential' && run.groupKey) {
        const blocked = active.some((e) => this.groups.get(e.id) === run.groupKey);
        if (blocked) {
          created.state = 'queued';
          created.startedAt = null;
        }
        this.groups.set(created.id, run.groupKey);
      }
      this.executions.set(created.id, created);
      return json(202, { data: toDto(created) });
    }
    const actionMatch = path.match(/^\/actions\/([^/]+)$/);
    if (actionMatch && (method === 'PATCH' || method === 'DELETE')) {
      const found = this.findAction(actionMatch[1] as string);
      if (!found) return error(404, 'NOT_FOUND', 'The action was not found.');
      if (method === 'DELETE') {
        found.project.actions = found.project.actions.filter((a) => a.id !== found.action.id);
        return route.fulfill({ status: 204 });
      }
      const patch = body as Partial<MockAction>;
      if (patch.workingDirectory && !patch.workingDirectory.startsWith(found.project.path)) {
        return error(403, 'PATH_NOT_ALLOWED', 'Working directory is outside the project.');
      }
      Object.assign(found.action, patch);
      return json(200, { data: this.actionDto(found.project, found.action) });
    }

    // --- Executions ----------------------------------------------------------------------
    if (path.startsWith('/executions')) {
      if (this.executionsLatencyMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.executionsLatencyMs));
      }
      const all = [...this.executions.values()];
      if (method === 'GET' && path === '/executions') {
        if (this.historyFailures > 0) {
          this.historyFailures -= 1;
          return error(500, 'INTERNAL_ERROR', 'Không đọc được lịch sử.');
        }
        const limit = Number(query.get('limit') ?? 50);
        const offset = Number(query.get('offset') ?? 0);
        const projectId = query.get('projectId');
        const state = query.get('state');
        const matching = all
          .filter((e) => !projectId || e.projectId === projectId)
          .filter((e) => !state || e.state === state)
          .reverse();
        const page = matching.slice(offset, offset + limit);
        return json(200, {
          data: page.map(toDto),
          nextCursor: offset + limit < matching.length ? String(offset + limit) : null,
        });
      }
      if (method === 'GET' && path === '/executions/queue') {
        if (this.queueFailures > 0) {
          this.queueFailures -= 1;
          return error(500, 'INTERNAL_ERROR', 'Không đọc được hàng đợi.');
        }
        return json(200, {
          data: {
            queued: all.filter((e) => e.state === 'queued').map(toDto),
            running: all.filter((e) => e.state === 'starting' || e.state === 'running').map(toDto),
          },
        });
      }
      const detail = path.match(/^\/executions\/([^/]+)(\/output|\/log|\/cancel|\/rerun)?$/);
      if (detail) {
        const current = this.executions.get(detail[1] as string);
        if (!current) return error(404, 'NOT_FOUND', 'The execution was not found.');
        const sub = detail[2];
        if (!sub && method === 'GET') {
          if (this.detailFailures > 0) {
            this.detailFailures -= 1;
            return error(500, 'INTERNAL_ERROR', 'Không đọc được execution.');
          }
          return json(200, { data: toDetail(current) });
        }
        if (sub === '/output' && method === 'GET') {
          if (this.outputFailures > 0) {
            this.outputFailures -= 1;
            return error(500, 'INTERNAL_ERROR', 'Không đọc được output.');
          }
          const afterSeq = Number(query.get('afterSeq') ?? 0);
          const stream = query.get('stream');
          const limit = Number(query.get('limit') ?? 1000);
          const entries = current.output
            .filter((e) => e.seq > afterSeq && (!stream || e.stream === stream))
            .slice(0, limit);
          return json(200, {
            data: {
              entries,
              truncated: current.outputTruncated,
              lastSeq:
                entries.length > 0
                  ? (entries[entries.length - 1] as MockOutputEntry).seq
                  : afterSeq,
            },
          });
        }
        if (sub === '/log' && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'text/plain',
            headers: { 'content-disposition': `attachment; filename="${current.id}.log"` },
            body: current.output.map((e) => e.text).join(''),
          });
        }
        if (sub === '/cancel' && method === 'POST') {
          if (this.cancelFails) return error(500, 'INTERNAL_ERROR', 'Không thể dừng tiến trình.');
          const wasRunning = current.state === 'running' || current.state === 'starting';
          current.state = 'cancelled';
          current.signal = wasRunning ? 'SIGTERM' : null;
          current.endedAt = (current.startedAt ?? current.queuedAt) + 1000;
          current.durationMs = current.startedAt ? 1000 : null;
          return json(200, { data: toDetail(current) });
        }
        if (sub === '/rerun' && method === 'POST') {
          if (['queued', 'starting', 'running', 'pending'].includes(current.state)) {
            return error(409, 'CONFLICT', 'Execution chưa kết thúc.');
          }
          this.counter += 1;
          const created = makeExecution({
            ...structuredClone(current),
            id: `exec-rerun-${this.counter}`,
            rerunOf: current.id,
            state: this.rerunState,
            exitCode: null,
            signal: null,
            startedAt: null,
            endedAt: null,
            durationMs: null,
            attempts: [],
            output: [],
            outputTruncated: false,
          });
          this.executions.set(created.id, created);
          return json(202, { data: toDto(created) });
        }
      }
    }

    if (method === 'GET' && path === '/health') {
      return json(200, { data: { status: 'ok', bootId: 'mock', features: this.features } });
    }

    // --- Project metadata and modules (list-view specs) ------------------------------------
    const projectPatch = path.match(/^\/projects\/([^/]+)$/);
    if (method === 'PATCH' && projectPatch) {
      const project = this.projects.find((p) => p.id === projectPatch[1]);
      if (!project) return error(404, 'NOT_FOUND', 'The project was not found.');
      if (this.patchError) {
        const failure = this.patchError;
        this.patchError = null;
        return error(failure.status, failure.code, failure.message);
      }
      const patch = body as Partial<MockProject>;
      if (patch.workingDirectory !== undefined) {
        const cwd = patch.workingDirectory;
        if (cwd.startsWith('..') || (cwd.startsWith('/') && !cwd.startsWith(project.path))) {
          return error(403, 'PATH_NOT_ALLOWED', 'The selected project path is not allowed.');
        }
      }
      Object.assign(project, patch, { updatedAt: project.updatedAt + 1000 });
      return json(200, { data: project });
    }
    const moduleCollection = path.match(/^\/projects\/([^/]+)\/modules(?:\/([^/]+))?$/);
    if (moduleCollection && (method === 'POST' || method === 'PATCH' || method === 'DELETE')) {
      const project = this.projects.find((p) => p.id === moduleCollection[1]);
      if (!project) return error(404, 'NOT_FOUND', 'The project was not found.');
      const modules = this.modulesOf(project.id);
      const input = (body ?? {}) as Partial<MockModule>;
      if (input.path !== undefined && input.path.startsWith('..')) {
        return error(
          403,
          'PATH_NOT_ALLOWED',
          'Module path must be an existing directory inside the project.',
        );
      }
      if (method === 'POST') {
        this.counter += 1;
        const created: MockModule = {
          id: `m-new-${this.counter}`,
          projectId: project.id,
          name: input.name ?? '',
          path: input.path ?? '',
          kind: input.kind ?? '',
          defaultPort: input.defaultPort ?? null,
          createdAt: 2,
          updatedAt: 2,
        };
        modules.push(created);
        return json(201, { data: created });
      }
      const existing = modules.find((m) => m.id === moduleCollection[2]);
      if (!existing) return error(404, 'NOT_FOUND', 'The project was not found.');
      if (method === 'DELETE') {
        this.moduleStore.set(
          project.id,
          modules.filter((m) => m.id !== existing.id),
        );
        return route.fulfill({ status: 204 });
      }
      Object.assign(existing, input);
      return json(200, { data: existing });
    }
    const duplicate = path.match(/^\/projects\/([^/]+)\/duplicate$/);
    if (method === 'POST' && duplicate && this.features.includes('projects.duplicate')) {
      const source = this.projects.find((p) => p.id === duplicate[1]);
      if (!source) return error(404, 'NOT_FOUND', 'The project was not found.');
      const input = body as { name: string; path: string; includeModules: boolean };
      if (input.path === source.path) {
        return error(422, 'VALIDATION_FAILED', 'The copy needs a different directory.');
      }
      if (this.projects.some((p) => p.path === input.path)) {
        return error(409, 'CONFLICT', 'A project is already registered for this path.');
      }
      this.counter += 1;
      const copy = mockProject({
        ...structuredClone(source),
        id: `p-copy-${this.counter}`,
        name: input.name,
        path: input.path,
        workingDirectory: input.path,
      });
      this.projects.push(copy);
      return json(201, {
        data: { project: copy, modules: [], actions: [], skipped: this.duplicateSkipped },
      });
    }

    // --- Clone jobs (always 202 + job; polled until it settles) ---------------------------------
    if (method === 'POST' && path === '/repos/clone' && this.features.includes('repos.clone')) {
      const input = body as {
        url: string;
        parentDir: string;
        directoryName?: string;
        asProject?: { name?: string };
      };
      if (this.cloneStartError) {
        const failure = this.cloneStartError;
        return error(failure.status, failure.code, failure.message);
      }
      this.cloneJob = {
        id: 'clone-1',
        polls: 0,
        request: input,
        cancelled: false,
      };
      return json(202, { data: this.cloneJobDto() });
    }
    const cloneMatch = path.match(/^\/repos\/clone\/([^/]+)(\/cancel)?$/);
    if (cloneMatch && this.cloneJob && cloneMatch[1] === this.cloneJob.id) {
      if (cloneMatch[2] === '/cancel' && method === 'POST') this.cloneJob.cancelled = true;
      else this.cloneJob.polls += 1;
      return json(200, { data: this.cloneJobDto() });
    }

    if (method === 'POST' && path === '/projects/detect') {
      if (this.detectError) {
        return error(this.detectError.status, this.detectError.code, this.detectError.message);
      }
      return json(200, { data: this.detection });
    }
    if (method === 'POST' && path === '/projects/import') {
      const accepted = (body as { accept: string[] }).accept;
      const created = mockProject({
        id: 'p-imported',
        name: 'imported-app',
        actions: accepted.map((id) => ({ id: `act-${id}`, category: 'run', name: id })),
      });
      this.projects.push(created);
      return json(201, {
        data: { detection: this.detection, project: created, modules: [], actions: [] },
      });
    }
    if (method === 'POST' && path === '/projects') {
      const created = mockProject({ id: 'p-manual', name: (body as { name: string }).name });
      this.projects.push(created);
      return json(201, { data: created });
    }
    const detail = path.match(/^\/projects\/([^/]+)(\/modules|\/actions)?$/);
    if (detail) {
      const project = this.projects.find((p) => p.id === detail[1]);
      if (!project) return error(404, 'NOT_FOUND', 'The project was not found.');
      if (method === 'DELETE') {
        if (!(body as { confirm?: boolean } | null)?.confirm) {
          return error(412, 'CONFIRMATION_REQUIRED', 'Confirm deletion.');
        }
        this.projects = this.projects.filter((p) => p.id !== project.id);
        return route.fulfill({ status: 204 });
      }
      if (detail[2] === '/modules') {
        return json(200, { data: this.modulesOf(project.id) });
      }
      if (detail[2] === '/actions') {
        return json(200, { data: project.actions.map((a) => this.actionDto(project, a)) });
      }
      return json(200, { data: project });
    }
    // The Executions screens ask the ports module which listeners belong to a running execution.
    if (method === 'GET' && path === '/ports') {
      return json(200, { data: { listeners: [], unreadableProcesses: 0 } });
    }
    return error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }
}

export async function installMock(page: Page, api: MockApi) {
  await page.route('**/api/v1/**', (route) => api.handle(route));
  // No realtime server in mocked tests: the socket opens and closes, so screens fall back to
  // polling `afterSeq`, which is exactly the degraded path that must keep working.
  await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    void ws.close();
  });
}
