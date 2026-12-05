import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

// Real API + real child processes (T056, US6): dependency-ordered workspace start with the SC-003
// startup-state measurement, partial failure, reverse stop, delete-while-running, a cycle refusal,
// and local workflow runs (data passing, failure conditions, cancel, remote targets refused).
// Names are unique per run because the e2e database is shared; every execution, workflow run and
// process started here is cleaned up in afterEach.

type Api = APIRequestContext;
type Key = 'db' | 'cache' | 'api' | 'worker' | 'web';

const KEYS: readonly Key[] = ['db', 'cache', 'api', 'worker', 'web'];
/** The diamond: db and cache first, then api and worker (both need db), then web (needs both). */
const EDGES: ReadonlyArray<[Key, Key]> = [
  ['api', 'db'],
  ['api', 'cache'],
  ['worker', 'db'],
  ['worker', 'cache'],
  ['web', 'api'],
  ['web', 'worker'],
];

type RunMember = {
  memberId: string;
  state: string;
  executionId: string | null;
  blockedBy: string[];
  reason: string | null;
};
type WorkspaceRun = { id: string; operation: string; status: string; members: RunMember[] };
type ExecutionInfo = {
  id: string;
  state: string;
  startedAt: number | null;
  endedAt: number | null;
};
type NodeRun = {
  nodeId: string;
  state: string;
  startedAt: number | null;
  endedAt: number | null;
  output: string;
};
type WorkflowRunDetail = { id: string; state: string; nodes: NodeRun[] };

async function createSession(page: Page): Promise<Api> {
  const response = await page.request.post('/api/v1/session');
  expect(response.ok()).toBe(true);
  return page.request;
}

async function dataOf<T>(response: Awaited<ReturnType<Api['get']>>, status = 200): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return ((await response.json()) as { data: T }).data;
}

async function createProject(api: Api, name: string, path: string): Promise<string> {
  const data = await dataOf<{ id: string }>(
    await api.post('/api/v1/projects', { data: { name, path } }),
    201,
  );
  return data.id;
}

async function createAction(
  api: Api,
  projectId: string,
  name: string,
  script: string,
): Promise<string> {
  const data = await dataOf<{ id: string }>(
    await api.post(`/api/v1/projects/${projectId}/actions`, {
      data: { category: 'run', name, executable: process.execPath, args: ['-e', script] },
    }),
    201,
  );
  return data.id;
}

const getExecution = async (api: Api, id: string) =>
  dataOf<ExecutionInfo>(await api.get(`/api/v1/executions/${id}`));

const getWorkspaceRun = async (api: Api, workspaceId: string, runId: string) =>
  dataOf<WorkspaceRun>(await api.get(`/api/v1/workspaces/${workspaceId}/runs/${runId}`));

const getWorkflowRun = async (api: Api, runId: string) =>
  dataOf<WorkflowRunDetail>(await api.get(`/api/v1/workflow-runs/${runId}`));

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A service: records its pid, says "ready" and stays alive until it is killed. */
const serviceScript = (pidFile: string, tag: string): string =>
  `/* ${tag} */ require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); console.log('ready'); setInterval(() => {}, 1000);`;

const FAILING_SCRIPT = "console.log('boom'); process.exit(1);";

// --- UI locators (labels come from the real screens) ---------------------------------------
const memberTable = (page: Page) => page.getByRole('table', { name: 'Trạng thái từng member' });
const stateRow = (page: Page, label: string) =>
  memberTable(page)
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: label, exact: true }) });
const memberItem = (page: Page, label: string) =>
  page
    .getByRole('list', { name: 'Member của workspace' })
    .getByRole('listitem')
    .filter({
      has: page.locator('strong').filter({ hasText: new RegExp(`^${escapeRegExp(label)}$`) }),
    });
const startButton = (page: Page) => page.getByRole('button', { name: 'Khởi động workspace' });
const stopButton = (page: Page) =>
  page.getByRole('button', { name: 'Dừng workspace', exact: true }).first();
const popconfirm = (page: Page) => page.locator('.ant-popconfirm');
const nodeItem = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function pick(page: Page, combobox: Locator, optionText: string, search = false) {
  await combobox.click();
  // The e2e database is shared and long: the dropdown list is virtualised, so filter it first.
  if (search) await page.keyboard.type(optionText);
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: optionText })
    .first()
    .click();
}

test.describe('workspaces & workflows (real server)', () => {
  // Real process work on a busy machine: allow generous time per test.
  test.describe.configure({ timeout: 120_000 });

  let directory: string;
  let suffix: string;
  let api: Api | null;
  const projectIds: string[] = [];
  const workflowRunIds: string[] = [];
  const pidFiles: string[] = [];

  /** One project (own directory) with a single `Run` action. */
  async function addProject(
    role: string,
    script: string,
  ): Promise<{ projectId: string; label: string }> {
    const dir = join(directory, role);
    await mkdir(dir, { recursive: true });
    const name = `ww-${role}-${suffix}`;
    const projectId = await createProject(api as Api, name, dir);
    projectIds.push(projectId);
    await createAction(api as Api, projectId, 'Run', script);
    return { projectId, label: `${name} · Run` };
  }

  type Diamond = {
    workspaceId: string;
    name: string;
    members: Record<Key, { memberId: string; projectId: string; label: string; pidFile: string }>;
  };

  /** Five services and the diamond dependency graph, built through the API. */
  async function createDiamond(options: { failing?: Key } = {}): Promise<Diamond> {
    const projects = {} as Record<Key, { projectId: string; label: string; pidFile: string }>;
    for (const key of KEYS) {
      const pidFile = join(directory, `${key}.pid`);
      pidFiles.push(pidFile);
      const script =
        options.failing === key ? FAILING_SCRIPT : serviceScript(pidFile, `${key}-${suffix}`);
      projects[key] = { ...(await addProject(key, script)), pidFile };
    }
    const name = `ws-${suffix}`;
    const workspace = await dataOf<{ id: string }>(
      await (api as Api).post('/api/v1/workspaces', { data: { name } }),
      201,
    );
    const actionOf = async (projectId: string) =>
      (
        await dataOf<Array<{ id: string }>>(
          await (api as Api).get(`/api/v1/projects/${projectId}/actions`),
        )
      )[0]?.id as string;
    const graph = await dataOf<{ members: Array<{ id: string; projectId: string }> }>(
      await (api as Api).put(`/api/v1/workspaces/${workspace.id}/graph`, {
        data: {
          members: await Promise.all(
            KEYS.map(async (key) => ({
              id: `${suffix}-${key}`,
              projectId: projects[key].projectId,
              actionId: await actionOf(projects[key].projectId),
              role: key,
            })),
          ),
          dependencies: EDGES.map(([from, to]) => ({
            memberId: `${suffix}-${from}`,
            dependsOnMemberId: `${suffix}-${to}`,
          })),
        },
      }),
    );
    const members = {} as Diamond['members'];
    for (const key of KEYS) {
      const member = graph.members.find((item) => item.projectId === projects[key].projectId);
      expect(member, `member of ${key}`).toBeDefined();
      members[key] = { memberId: (member as { id: string }).id, ...projects[key] };
    }
    return { workspaceId: workspace.id, name, members };
  }

  async function waitWorkspaceRun(
    workspaceId: string,
    runId: string,
    predicate: (run: WorkspaceRun) => boolean,
  ): Promise<WorkspaceRun> {
    let last: WorkspaceRun | null = null;
    await expect
      .poll(
        async () => {
          last = await getWorkspaceRun(api as Api, workspaceId, runId);
          return predicate(last);
        },
        { timeout: 30_000, intervals: [150, 250, 500] },
      )
      .toBe(true);
    return last as unknown as WorkspaceRun;
  }

  async function waitForFile(file: string): Promise<string> {
    let text = '';
    await expect
      .poll(
        async () => {
          text = await readFile(file, 'utf8').catch(() => '');
          return text.trim().length > 0;
        },
        { timeout: 20_000, intervals: [100, 200, 400] },
      )
      .toBe(true);
    return text.trim();
  }

  /** The pid a service wrote (its process may still be booting when the execution is `running`). */
  const readPid = async (file: string): Promise<number> => Number(await waitForFile(file));

  test.beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-e2e-ww-'));
    suffix = Math.random().toString(36).slice(2, 8);
    api = null;
  });

  test.afterEach(async () => {
    // Workflow runs first (they stop their own process trees), then every execution of the projects
    // this test created, then any leftover process recorded in a pid file.
    for (const id of workflowRunIds.splice(0)) {
      await api?.post(`/api/v1/workflow-runs/${id}/cancel`).catch(() => undefined);
    }
    for (const projectId of projectIds.splice(0)) {
      const response = await api
        ?.get(`/api/v1/executions?projectId=${projectId}`)
        .catch(() => null);
      if (!response?.ok()) continue;
      const list = ((await response.json()) as { data: ExecutionInfo[] }).data;
      for (const execution of list) {
        if (['queued', 'starting', 'running'].includes(execution.state)) {
          await api?.post(`/api/v1/executions/${execution.id}/cancel`).catch(() => undefined);
        }
      }
    }
    for (const file of pidFiles.splice(0)) {
      const pid = Number(await readFile(file, 'utf8').catch(() => ''));
      if (Number.isInteger(pid) && pid > 1 && isAlive(pid)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // already gone
        }
      }
    }
    await rm(directory, { recursive: true, force: true });
  });

  // =========================================================================================
  // SC-003: one click starts five services in dependency order
  // =========================================================================================

  test('one Start click: five member states within 1 second, dependencies start first, all running', async ({
    page,
  }) => {
    api = await createSession(page);
    const ws = await createDiamond();
    await page.goto(`/workspaces/${ws.workspaceId}?tab=list`);
    await expect(page.getByRole('heading', { level: 2, name: ws.name })).toBeVisible();
    await expect(startButton(page)).toBeEnabled();
    // Before any run the table shows the live status derived from executions.
    for (const key of KEYS) {
      await expect(stateRow(page, ws.members[key].label).getByText('Chưa chạy')).toBeVisible();
    }

    // Measured inside the page so that Playwright round trips do not count: from the click on
    // "Khởi động workspace" to the first moment all five members show a startup state.
    await page.evaluate(() => {
      const probe = {
        click: null as number | null,
        done: null as number | null,
        fetchStart: null as number | null,
        fetchEnd: null as number | null,
      };
      (window as unknown as { __sc3: typeof probe }).__sc3 = probe;
      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
        const isStart = /\/workspaces\/[^/]+\/start$/.test(url) && init?.method === 'POST';
        if (isStart) probe.fetchStart = performance.now();
        try {
          return await originalFetch(input, init);
        } finally {
          if (isStart) probe.fetchEnd = performance.now();
        }
      };
      document.addEventListener(
        'click',
        (event) => {
          const button = (event.target as Element | null)?.closest('button');
          if (button?.textContent?.includes('Khởi động workspace') && probe.click === null) {
            probe.click = performance.now();
          }
        },
        true,
      );
      const check = () => {
        if (probe.click === null || probe.done !== null) return;
        const rows = document.querySelectorAll(
          'table[aria-label="Trạng thái từng member"] tbody tr',
        );
        const started = Array.from(rows).filter((row) =>
          /Chờ khởi động|Đang khởi động|Đang chạy/.test(row.textContent ?? ''),
        );
        if (rows.length === 5 && started.length === 5) probe.done = performance.now();
      };
      new MutationObserver(check).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      setInterval(check, 5);
    });

    let startCalls = 0;
    let startRequestMs = -1;
    const isStart = (request: { method(): string; url(): string }) =>
      request.method() === 'POST' && /\/workspaces\/[^/]+\/start$/.test(request.url());
    page.on('request', (request) => {
      if (isStart(request)) startCalls += 1;
    });
    page.on('requestfinished', (request) => {
      if (isStart(request)) startRequestMs = request.timing().responseEnd;
    });
    await startButton(page).click();

    type Probe = {
      click: number;
      done: number | null;
      fetchStart: number | null;
      fetchEnd: number | null;
    };
    const readProbe = () => page.evaluate(() => (window as unknown as { __sc3: Probe }).__sc3);
    await expect.poll(async () => (await readProbe()).done, { timeout: 8000 }).not.toBeNull();
    const probe = await readProbe();
    const elapsed = (probe.done as number) - probe.click;
    const detail = `click->fetch ${Math.round((probe.fetchStart ?? NaN) - probe.click)} ms, fetch ${Math.round((probe.fetchEnd ?? NaN) - (probe.fetchStart ?? NaN))} ms, response->table ${Math.round((probe.done as number) - (probe.fetchEnd ?? NaN))} ms, POST start ${Math.round(startRequestMs)} ms (network)`;
    test.info().annotations.push({
      type: 'SC-003 click -> five startup states (ms)',
      description: `${Math.round(elapsed)}: ${detail}`,
    });
    console.log(`SC-003: ${Math.round(elapsed)} ms; ${detail}`);
    expect(
      elapsed,
      `five member states visible after ${Math.round(elapsed)} ms; ${detail}`,
    ).toBeLessThanOrEqual(1000);
    expect(startCalls).toBe(1);

    // The run table lists every member and its layer: dependencies first.
    await expect(
      page.getByRole('heading', { level: 2, name: 'Khởi động workspace' }),
    ).toBeVisible();
    for (const key of ['db', 'cache'] as const) {
      await expect(stateRow(page, ws.members[key].label)).toContainText('Lớp 1');
    }
    for (const key of ['api', 'worker'] as const) {
      await expect(stateRow(page, ws.members[key].label)).toContainText('Lớp 2');
    }
    await expect(stateRow(page, ws.members.web.label)).toContainText('Lớp 3');

    // Eventually all five run, each member visible by name with its state.
    for (const key of KEYS) {
      await expect(stateRow(page, ws.members[key].label).getByText('Đang chạy')).toBeVisible({
        timeout: 30_000,
      });
    }
    await expect(page.getByText('Hoàn tất', { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('5 member: 5 đang chạy').first()).toBeVisible();

    // The API agrees: one start run, completed, five running executions.
    const runs = await dataOf<WorkspaceRun[]>(
      await api.get(`/api/v1/workspaces/${ws.workspaceId}/runs?operation=start`),
    );
    expect(runs).toHaveLength(1);
    const run = await getWorkspaceRun(api, ws.workspaceId, runs[0]?.id as string);
    expect(run.status).toBe('completed');
    const executions = {} as Record<Key, ExecutionInfo>;
    for (const key of KEYS) {
      const member = run.members.find((item) => item.memberId === ws.members[key].memberId);
      expect(member?.state, key).toBe('running');
      executions[key] = await getExecution(api, member?.executionId as string);
      expect(executions[key].state, key).toBe('running');
      expect(isAlive(await readPid(ws.members[key].pidFile)), `${key} process`).toBe(true);
    }

    // Dependencies start before their dependents: db,cache <= api,worker <= web.
    const startedAt = (key: Key) => executions[key].startedAt as number;
    for (const [dependent, dependency] of EDGES) {
      expect(
        startedAt(dependent),
        `${dependent} must not start before ${dependency}`,
      ).toBeGreaterThanOrEqual(startedAt(dependency));
    }
    expect(Math.max(startedAt('db'), startedAt('cache'))).toBeLessThanOrEqual(
      Math.min(startedAt('api'), startedAt('worker')),
    );
    expect(Math.max(startedAt('api'), startedAt('worker'))).toBeLessThanOrEqual(startedAt('web'));

    // The live member list follows too, and each member links to its real execution.
    await expect(
      memberItem(page, ws.members.db.label).getByText('Đang chạy', { exact: true }),
    ).toBeVisible();
    await stateRow(page, ws.members.db.label)
      .getByRole('button', { name: /Xem execution\/output/ })
      .click();
    await expect(page).toHaveURL(new RegExp(`/executions/${executions.db.id}$`));
  });

  // =========================================================================================
  // Partial failure
  // =========================================================================================

  test('a foundation service that exits 1 blocks its dependents; the independent branch keeps running', async ({
    page,
  }) => {
    api = await createSession(page);
    const ws = await createDiamond({ failing: 'db' });
    // Started through the API with a long settle window: a dependency counts as ready only after it
    // stays up for `settleMs` (default 300 ms), and on a loaded machine a `node -e` that exits 1
    // can take longer than that to boot. The UI keeps the default, so it is not used for this step.
    const started = await dataOf<WorkspaceRun>(
      await api.post(`/api/v1/workspaces/${ws.workspaceId}/start`, { data: { settleMs: 5000 } }),
      202,
    );
    await page.goto(`/workspaces/${ws.workspaceId}?tab=list`);
    await expect(
      page.getByRole('heading', { level: 2, name: 'Khởi động workspace' }),
    ).toBeVisible();

    // db fails; every dependent (transitively) is blocked, naming the failed dependency.
    await expect(stateRow(page, ws.members.db.label).getByText('Thất bại')).toBeVisible({
      timeout: 30_000,
    });
    for (const key of ['api', 'worker', 'web'] as const) {
      const row = stateRow(page, ws.members[key].label);
      await expect(row.getByText('Bị chặn', { exact: true })).toBeVisible({ timeout: 15_000 });
      // The row says who blocks it: the failed foundation service (also for web, transitively).
      await expect(row).toContainText(/Bị chặn (bởi|vì)/);
      await expect(row).toContainText(ws.members.db.label.replace(/ · .*/, ''));
    }
    // The independent branch is untouched.
    await expect(stateRow(page, ws.members.cache.label).getByText('Đang chạy')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('Một phần thành công', { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByText('5 member: 1 đang chạy, 1 thất bại, 3 bị chặn').first(),
    ).toBeVisible();

    // API: blocked members carry blockedBy + reason and never got an execution.
    const run = await getWorkspaceRun(api, ws.workspaceId, started.id);
    expect(run.status).toBe('partial');
    for (const key of ['api', 'worker', 'web'] as const) {
      const member = run.members.find((item) => item.memberId === ws.members[key].memberId);
      expect(member?.state, key).toBe('blocked');
      expect(member?.blockedBy.length, `${key} blockedBy`).toBeGreaterThan(0);
      expect(member?.reason, `${key} reason`).toBeTruthy();
      expect(member?.executionId, `${key} execution`).toBeNull();
      const executions = await dataOf<unknown[]>(
        await api.get(`/api/v1/executions?projectId=${ws.members[key].projectId}`),
      );
      expect(executions, `${key} executions`).toHaveLength(0);
    }
    const cache = run.members.find((item) => item.memberId === ws.members.cache.memberId);
    expect((await getExecution(api, cache?.executionId as string)).state).toBe('running');
    expect(isAlive(await readPid(ws.members.cache.pidFile))).toBe(true);
    const db = run.members.find((item) => item.memberId === ws.members.db.memberId);
    expect((await getExecution(api, db?.executionId as string)).state).toBe('failed');
  });

  // =========================================================================================
  // Reverse stop
  // =========================================================================================

  test('stop asks first, names the reverse order, stops dependents before dependencies', async ({
    page,
  }) => {
    api = await createSession(page);
    const ws = await createDiamond();
    const started = await dataOf<WorkspaceRun>(
      await api.post(`/api/v1/workspaces/${ws.workspaceId}/start`, { data: {} }),
      202,
    );
    await waitWorkspaceRun(ws.workspaceId, started.id, (run) => run.status === 'completed');
    const pids = {} as Record<Key, number>;
    for (const key of KEYS) pids[key] = await readPid(ws.members[key].pidFile);

    await page.goto(`/workspaces/${ws.workspaceId}?tab=list`);
    await expect(memberTable(page).getByText('Đang chạy')).toHaveCount(5, { timeout: 15_000 });

    await stopButton(page).click();
    const confirm = popconfirm(page);
    await expect(confirm).toContainText(`Dừng workspace ${ws.name}?`);
    await expect(confirm).toContainText('Dừng theo thứ tự ngược');
    await expect(confirm).toContainText('sẽ bị kết thúc');
    // The reverse order lists dependents (web) before their dependencies (db).
    const text = (await confirm.innerText()).replace(/\s+/g, ' ');
    const at = (key: Key) => text.indexOf(ws.members[key].label);
    for (const key of KEYS)
      expect(at(key), `${key} named in the stop order`).toBeGreaterThanOrEqual(0);
    expect(at('web')).toBeLessThan(at('api'));
    expect(at('web')).toBeLessThan(at('worker'));
    expect(at('api')).toBeLessThan(at('db'));
    expect(at('worker')).toBeLessThan(at('cache'));

    // Declining changes nothing.
    await confirm.getByRole('button', { name: 'Không dừng' }).click();
    await expect(confirm).toBeHidden();
    const idle = await dataOf<WorkspaceRun[]>(
      await api.get(`/api/v1/workspaces/${ws.workspaceId}/runs?operation=stop`),
    );
    expect(idle).toHaveLength(0);
    expect(isAlive(pids.db)).toBe(true);

    await stopButton(page).click();
    await popconfirm(page).getByRole('button', { name: 'Dừng workspace', exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Dừng workspace' })).toBeVisible();
    await expect(memberTable(page).getByText('Đã dừng')).toHaveCount(5, { timeout: 30_000 });
    await expect(page.getByText('Hoàn tất', { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });
    // Note: the real server numbers a stop run's members by their START layer (web = layer 3), so
    // the "Lớp" column is not asserted here; the stop order is verified through end times below.

    // API: the stop run completed; end times follow the reverse order.
    const stops = await dataOf<WorkspaceRun[]>(
      await api.get(`/api/v1/workspaces/${ws.workspaceId}/runs?operation=stop`),
    );
    expect(stops).toHaveLength(1);
    const stopRun = await getWorkspaceRun(api, ws.workspaceId, stops[0]?.id as string);
    expect(stopRun.status).toBe('completed');
    const startRun = await getWorkspaceRun(api, ws.workspaceId, started.id);
    const endedAt = {} as Record<Key, number>;
    for (const key of KEYS) {
      const member = startRun.members.find((item) => item.memberId === ws.members[key].memberId);
      const execution = await getExecution(api, member?.executionId as string);
      expect(execution.state, `${key} execution`).toBe('cancelled');
      endedAt[key] = execution.endedAt as number;
    }
    for (const [dependent, dependency] of EDGES) {
      expect(endedAt[dependent], `${dependent} must stop before ${dependency}`).toBeLessThanOrEqual(
        endedAt[dependency],
      );
    }
    // The real processes are gone.
    for (const key of KEYS) {
      await expect.poll(() => isAlive(pids[key]), { timeout: 10_000 }).toBe(false);
    }
    // The history keeps both runs.
    await expect(
      page.getByRole('list', { name: 'Lịch sử run của workspace' }).getByRole('listitem'),
    ).toHaveCount(2);
  });

  // =========================================================================================
  // Delete while running
  // =========================================================================================

  test('deleting a running workspace removes only the record; its services keep running', async ({
    page,
  }) => {
    api = await createSession(page);
    const ws = await createDiamond();
    const started = await dataOf<WorkspaceRun>(
      await api.post(`/api/v1/workspaces/${ws.workspaceId}/start`, { data: {} }),
      202,
    );
    const finished = await waitWorkspaceRun(
      ws.workspaceId,
      started.id,
      (run) => run.status === 'completed',
    );
    const executionIds = finished.members.map((member) => member.executionId as string);
    expect(executionIds).toHaveLength(5);

    await page.goto(`/workspaces/${ws.workspaceId}?tab=list`);
    await expect(memberTable(page).getByText('Đang chạy')).toHaveCount(5, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Xóa workspace', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: `Xóa workspace ${ws.name}?` });
    await expect(dialog).toContainText('Chỉ bản ghi workspace');
    await expect(dialog).toContainText('5 member');
    await expect(dialog).toContainText('Service đang chạy không bị dừng');
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    await expect(dialog).toBeHidden();
    expect((await api.get(`/api/v1/workspaces/${ws.workspaceId}`)).status()).toBe(200);

    await page.getByRole('button', { name: 'Xóa workspace', exact: true }).click();
    await dialog.getByRole('button', { name: 'Xóa workspace' }).click();
    await expect(page).toHaveURL(/\/workspaces$/);
    await expect(page.getByRole('link', { name: ws.name })).toHaveCount(0);
    expect((await api.get(`/api/v1/workspaces/${ws.workspaceId}`)).status()).toBe(404);

    // Nothing was stopped: executions still run, processes are alive, projects are intact.
    for (const id of executionIds) expect((await getExecution(api, id)).state).toBe('running');
    for (const key of KEYS) expect(isAlive(await readPid(ws.members[key].pidFile))).toBe(true);
    for (const key of KEYS) {
      expect((await api.get(`/api/v1/projects/${ws.members[key].projectId}`)).status()).toBe(200);
    }

    // Clean up through the API, as the afterEach would: the executions still answer to cancel.
    for (const id of executionIds) {
      expect((await api.post(`/api/v1/executions/${id}/cancel`)).ok()).toBe(true);
    }
    for (const id of executionIds) {
      await expect.poll(async () => (await getExecution(api as Api, id)).state).toBe('cancelled');
    }
    for (const key of KEYS) {
      await expect
        .poll(async () => isAlive(await readPid(ws.members[key].pidFile)), { timeout: 10_000 })
        .toBe(false);
    }
  });

  // =========================================================================================
  // Dependency cycle
  // =========================================================================================

  test('a dependency that closes a cycle is refused with the chain, and nothing changes', async ({
    page,
  }) => {
    api = await createSession(page);
    const ws = await createDiamond();
    await page.goto(`/workspaces/${ws.workspaceId}?tab=list`);

    // web depends on api and worker, which depend on db: making db depend on web closes loops.
    await pick(
      page,
      memberItem(page, ws.members.db.label).getByLabel('Phụ thuộc vào (khởi động sau)'),
      ws.members.web.label,
    );
    const alert = page.getByRole('alert').filter({ hasText: 'Phụ thuộc tạo chu trình' });
    await expect(alert).toBeVisible();
    const text = (await alert.innerText()).replace(/\s+/g, ' ');
    const chain = text.slice(text.indexOf('Chu trình:'));
    // A closed chain: first member repeated at the end, db and web both on it.
    expect(chain).toContain(' → ');
    expect(chain).toContain(ws.members.db.label);
    expect(chain).toContain(ws.members.web.label);
    const names = chain
      .replace(/^Chu trình:\s*/, '')
      .replace(/\. Bỏ một phụ thuộc.*$/, '')
      .split(' → ');
    expect(names.length).toBeGreaterThanOrEqual(4);
    expect(names[0]).toBe(names.at(-1));

    // The server really stored nothing: db still has no dependency.
    const graph = await dataOf<{ dependencies: Array<{ memberId: string }> }>(
      await api.get(`/api/v1/workspaces/${ws.workspaceId}/graph`),
    );
    expect(graph.dependencies).toHaveLength(EDGES.length);
    expect(graph.dependencies.some((edge) => edge.memberId === ws.members.db.memberId)).toBe(false);
    await expect(
      memberItem(page, ws.members.db.label).getByText('Không phụ thuộc member nào'),
    ).toBeVisible();

    // The API refuses with the same chain in details.
    const response = await api.post(`/api/v1/workspaces/${ws.workspaceId}/dependencies`, {
      data: { memberId: ws.members.db.memberId, dependsOnMemberId: ws.members.web.memberId },
    });
    expect(response.status()).toBe(422);
    const body = (await response.json()) as {
      error: { details: { errorCode: string; reason: string; cycle: string[] } };
    };
    expect(body.error.details).toMatchObject({
      errorCode: 'WORKSPACE_GRAPH_INVALID',
      reason: 'cycle',
    });
    expect(body.error.details.cycle[0]).toBe(body.error.details.cycle.at(-1));
  });

  // =========================================================================================
  // Workflows
  // =========================================================================================

  /** A node that runs `code` with node itself (no shell); `args` follow the code. */
  const scriptNode = (
    id: string,
    code: string,
    args: string[] = [],
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    type: 'script' as const,
    script: { executable: process.execPath, args: ['-e', code, ...args] },
    ...extra,
  });

  async function createWorkflow(
    name: string,
    projectId: string,
    nodes: unknown[],
    edges: Array<{ from: string; to: string }>,
  ): Promise<string> {
    const data = await dataOf<{ id: string }>(
      await (api as Api).post('/api/v1/workflows', {
        data: { name, projectId, definition: { nodes, edges } },
      }),
      201,
    );
    return data.id;
  }

  async function runWorkflow(workflowId: string): Promise<string> {
    const run = await dataOf<{ id: string }>(
      await (api as Api).post(`/api/v1/workflows/${workflowId}/run`, { data: {} }),
      202,
    );
    workflowRunIds.push(run.id);
    return run.id;
  }

  test('a workflow A -> (B, C) -> D built in the editor runs locally, passes output, loads output lazily', async ({
    page,
  }) => {
    api = await createSession(page);
    const { projectId } = await addProject('wf', "console.log('unused')");
    const workDir = join(directory, 'wf');
    const marker = `alpha-${suffix}`;
    const bFile = join(workDir, 'b.txt');
    const name = `wf-ui-${suffix}`;
    const definition = {
      nodes: [
        scriptNode('A', 'process.stdout.write(process.argv[1])', [marker]),
        scriptNode(
          'B',
          "require('node:fs').writeFileSync(process.argv[1], process.argv[2]); console.log('B received ' + process.argv[2]);",
          [bFile, '${nodes.A.output}'],
        ),
        scriptNode('C', "console.log('C done')"),
        scriptNode('D', "console.log('D done')"),
      ],
      edges: [
        { from: 'A', to: 'B' },
        { from: 'A', to: 'C' },
        { from: 'B', to: 'D' },
        { from: 'C', to: 'D' },
      ],
    };

    await page.goto('/workflows/new');
    await page.getByLabel('Tên', { exact: true }).fill(name);
    await pick(page, page.getByLabel('Project', { exact: true }), `ww-wf-${suffix}`, true);
    await page.locator('.ant-segmented-item').filter({ hasText: 'JSON' }).click();
    await page.getByLabel('Định nghĩa workflow (JSON)').fill(JSON.stringify(definition, null, 2));
    await page.getByRole('button', { name: 'Kiểm tra định nghĩa' }).click();
    await expect(page.getByText('Định nghĩa hợp lệ', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Tạo workflow' }).click();
    await expect(page).toHaveURL(/\/workflows\/[^/]+$/);
    const workflowId = page.url().split('/').at(-1) as string;
    const saved = await dataOf<{ name: string; projectId: string }>(
      await api.get(`/api/v1/workflows/${workflowId}`),
    );
    expect(saved).toMatchObject({ name, projectId });

    const outputRequests: string[] = [];
    page.on('request', (request) => {
      if (/\/workflow-runs\/[^/]+\/nodes\/[^/]+\/output$/.test(request.url())) {
        outputRequests.push(request.url());
      }
    });

    await page.getByRole('button', { name: 'Chạy bản đã lưu' }).click();
    await expect(page).toHaveURL(/\/workflow-runs\/[^/]+$/);
    const runId = page.url().split('/').at(-1) as string;
    workflowRunIds.push(runId);
    await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();

    for (const id of ['A', 'B', 'C', 'D']) {
      await expect(nodeItem(page, id).getByText('Thành công', { exact: true })).toBeVisible({
        timeout: 30_000,
      });
    }
    await expect(nodeItem(page, 'D')).toContainText('Chạy sau: B, C');
    await expect(page.getByText('Thành công', { exact: true }).first()).toBeVisible();

    // Output is not part of the run page: nothing is fetched until the user asks.
    expect(outputRequests).toHaveLength(0);
    await nodeItem(page, 'B')
      .getByRole('button', { name: /Xem output/ })
      .click();
    const log = page.getByRole('region', { name: 'Output node B' });
    await expect(log).toContainText(`B received ${marker}`);
    expect(outputRequests).toHaveLength(1);
    await nodeItem(page, 'A')
      .getByRole('button', { name: /Xem output/ })
      .click();
    await expect(page.getByRole('region', { name: 'Output node A' })).toContainText(marker);
    expect(outputRequests).toHaveLength(2);
    await nodeItem(page, 'B')
      .getByRole('button', { name: /Ẩn output/ })
      .click();
    await expect(log).toBeHidden();

    // The real script wrote the file, and the API agrees with the page.
    expect((await readFile(bFile, 'utf8')).trim()).toBe(marker);
    const detail = await getWorkflowRun(api, runId);
    expect(detail.state).toBe('succeeded');
    const node = (id: string) => detail.nodes.find((item) => item.nodeId === id) as NodeRun;
    expect(node('A').output).toBe(marker);
    expect(node('B').output).toContain(`B received ${marker}`);
    // D started only after both B and C ended; B and C only after A.
    expect(node('D').startedAt as number).toBeGreaterThanOrEqual(node('B').endedAt as number);
    expect(node('D').startedAt as number).toBeGreaterThanOrEqual(node('C').endedAt as number);
    expect(node('B').startedAt as number).toBeGreaterThanOrEqual(node('A').endedAt as number);
    expect(node('C').startedAt as number).toBeGreaterThanOrEqual(node('A').endedAt as number);
  });

  test('an on-failure node runs after a failed node while the on-success branch is skipped', async ({
    page,
  }) => {
    api = await createSession(page);
    const { projectId } = await addProject('wf', "console.log('unused')");
    const name = `wf-cond-${suffix}`;
    const failedMarker = join(directory, 'wf', 'failure-handler.txt');
    const workflowId = await createWorkflow(
      name,
      projectId,
      [
        scriptNode('F', "console.error('nope'); process.exit(3)"),
        scriptNode(
          'ON_FAIL',
          "require('node:fs').writeFileSync(process.argv[1], 'handled'); console.log('handled failure')",
          [failedMarker],
          { condition: 'failure' },
        ),
        scriptNode('ON_OK', "console.log('should not run')", [], { condition: 'success' }),
      ],
      [
        { from: 'F', to: 'ON_FAIL' },
        { from: 'F', to: 'ON_OK' },
      ],
    );
    const runId = await runWorkflow(workflowId);

    await page.goto(`/workflow-runs/${runId}`);
    await expect(nodeItem(page, 'F').getByText('Thất bại', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(nodeItem(page, 'F')).toContainText('exit 3');
    await expect(nodeItem(page, 'ON_FAIL').getByText('Thành công', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(nodeItem(page, 'ON_FAIL')).toContainText('khi phụ thuộc thất bại');
    await expect(nodeItem(page, 'ON_OK').getByText('Bỏ qua', { exact: true })).toBeVisible();
    await expect(nodeItem(page, 'ON_OK')).toContainText('Bỏ qua:');
    await expect(page.getByRole('button', { name: 'Hủy run' })).toBeHidden({ timeout: 15_000 });

    expect((await readFile(failedMarker, 'utf8')).trim()).toBe('handled');
    const detail = await getWorkflowRun(api, runId);
    expect(detail.state).toBe('failed');
    expect(detail.nodes.find((item) => item.nodeId === 'ON_OK')?.state).toBe('skipped');
    await nodeItem(page, 'ON_FAIL')
      .getByRole('button', { name: /Xem output/ })
      .click();
    await expect(page.getByRole('region', { name: 'Output node ON_FAIL' })).toContainText(
      'handled failure',
    );
  });

  test('cancelling a running workflow run asks first and kills the whole process tree', async ({
    page,
  }) => {
    api = await createSession(page);
    const { projectId } = await addProject('wf', "console.log('unused')");
    const name = `wf-cancel-${suffix}`;
    const parentPidFile = join(directory, 'wf', 'parent.pid');
    const childPidFile = join(directory, 'wf', 'child.pid');
    pidFiles.push(parentPidFile, childPidFile);
    // The node spawns a long-lived grandchild: the whole tree must die, not only the direct child.
    const holder = [
      "const fs = require('node:fs');",
      "const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      'fs.writeFileSync(process.argv[1], String(process.pid));',
      'fs.writeFileSync(process.argv[2], String(child.pid));',
      "console.log('holding');",
      'setInterval(() => {}, 1000);',
    ].join(' ');
    const workflowId = await createWorkflow(
      name,
      projectId,
      [
        scriptNode('HOLD', holder, [parentPidFile, childPidFile]),
        scriptNode('AFTER', "console.log('never')"),
      ],
      [{ from: 'HOLD', to: 'AFTER' }],
    );
    const runId = await runWorkflow(workflowId);
    const parentPid = Number(await waitForFile(parentPidFile));
    const childPid = Number(await waitForFile(childPidFile));
    expect(isAlive(parentPid) && isAlive(childPid)).toBe(true);

    await page.goto(`/workflow-runs/${runId}`);
    await expect(nodeItem(page, 'HOLD').getByText('Đang chạy', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole('button', { name: 'Hủy run' }).first().click();
    const confirm = popconfirm(page);
    await expect(confirm).toContainText('Hủy run này?');
    await expect(confirm).toContainText('Dừng cả cây tiến trình');
    await confirm.getByRole('button', { name: 'Không hủy' }).click();
    await expect(confirm).toBeHidden();
    expect((await getWorkflowRun(api, runId)).state).toBe('running');
    expect(isAlive(parentPid)).toBe(true);

    await page.getByRole('button', { name: 'Hủy run' }).first().click();
    await popconfirm(page).getByRole('button', { name: 'Hủy run' }).click();
    await expect(nodeItem(page, 'HOLD').getByText('Đã hủy', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(nodeItem(page, 'AFTER')).toContainText(/Bỏ qua: run (đã bị hủy|cancelled)/);
    await expect(page.getByRole('button', { name: 'Hủy run' })).toBeHidden();

    expect((await getWorkflowRun(api, runId)).state).toBe('cancelled');
    await expect.poll(() => isAlive(parentPid), { timeout: 10_000 }).toBe(false);
    await expect.poll(() => isAlive(childPid), { timeout: 10_000 }).toBe(false);
  });

  test('a remote target in a workflow is refused by Validate with a clear message and is never stored', async ({
    page,
  }) => {
    api = await createSession(page);
    const { projectId } = await addProject('wf', "console.log('unused')");
    const name = `wf-remote-${suffix}`;
    const remote = {
      nodes: [
        scriptNode('a', "console.log('a')"),
        { ...scriptNode('b', "console.log('b')"), host: 'prod.example.com' },
      ],
      edges: [{ from: 'a', to: 'b' }],
    };

    await page.goto('/workflows/new');
    await page.getByLabel('Tên', { exact: true }).fill(name);
    await pick(page, page.getByLabel('Project', { exact: true }), `ww-wf-${suffix}`, true);
    await page.locator('.ant-segmented-item').filter({ hasText: 'JSON' }).click();
    await page.getByLabel('Định nghĩa workflow (JSON)').fill(JSON.stringify(remote));
    await page.getByRole('button', { name: 'Kiểm tra định nghĩa' }).click();
    const issues = page.getByRole('list', { name: 'Vấn đề của định nghĩa' });
    await expect(issues).toContainText('nodes[1].host');
    await expect(issues).toContainText('Remote execution targets are not supported');
    await expect(page.getByText(/Workflow chỉ chạy trên máy này/).first()).toBeVisible();

    // Saving is refused too, and nothing is stored.
    await page.getByRole('button', { name: 'Tạo workflow' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Định nghĩa workflow không hợp lệ' }),
    ).toBeVisible();
    const list = await dataOf<Array<{ name: string }>>(await api.get('/api/v1/workflows'));
    expect(list.some((item) => item.name === name)).toBe(false);

    // The API says the same: validate answers 200 with the issue, create answers 422.
    const validation = await dataOf<{ valid: boolean; issues: Array<{ path: string }> }>(
      await api.post('/api/v1/workflows/validate', { data: { definition: remote } }),
    );
    expect(validation.valid).toBe(false);
    expect(validation.issues.map((issue) => issue.path)).toContain('nodes[1].host');
    const create = await api.post('/api/v1/workflows', {
      data: { name, projectId, definition: remote },
    });
    expect(create.status()).toBe(422);
    expect(
      ((await create.json()) as { error: { details: { errorCode: string } } }).error.details,
    ).toMatchObject({ errorCode: 'WORKFLOW_INVALID' });
  });
});
