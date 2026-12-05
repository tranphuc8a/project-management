import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// The whole Workspace DAG story against the real API and real child processes (FB-D6): a person
// draws three nodes on the canvas, connects them, gives one a retry policy, saves, starts, sees
// that node fail twice (retries exhausted), reads its attempts, uses "retry the failed nodes" and
// ends with a completed graph. The run is then read back from the database through the API.
// Names are unique per run (the e2e database is shared); everything started is stopped in afterEach.

test.describe.configure({ timeout: 240_000 });

type Api = APIRequestContext;
type RunMember = { memberId: string; projectId: string; state: string; reasonCode?: string };
type Run = {
  id: string;
  status: string;
  resumeOf: string | null;
  members: RunMember[];
};

const dataOf = async <T>(response: Awaited<ReturnType<Api['get']>>, status = 200): Promise<T> => {
  expect(response.status(), await response.text()).toBe(status);
  return ((await response.json()) as { data: T }).data;
};

const SERVICE = "console.log('ready'); setInterval(() => {}, 1000);";
const OK = "console.log('seeded');";
/** Fails the first two times it runs (a counter file survives between runs) and then succeeds. */
const failsTwice = (counter: string) =>
  `const fs=require('node:fs');const f=${JSON.stringify(counter)};let n=0;` +
  `try{n=Number(fs.readFileSync(f,'utf8'))}catch{}fs.writeFileSync(f,String(n+1));` +
  `if(n<2){console.log('attempt '+(n+1)+' fails');process.exit(1);}console.log('attempt '+(n+1)+' ok');`;

const ONE_SHOT = /bước một lần/;

async function choose(page: Page, testId: string, name: string) {
  await page.getByTestId(testId).click();
  await page.keyboard.type(name);
  await page.locator('.ant-select-dropdown:visible').getByTitle(name, { exact: true }).click();
}

test.describe('workspace DAG, whole story (real API)', () => {
  let api: Api | null = null;
  let suffix = '';
  let workspaceId = '';
  const projectIds: string[] = [];

  test.beforeEach(() => {
    suffix = Math.random().toString(36).slice(2, 8);
    workspaceId = '';
    api = null;
  });

  test.afterEach(async () => {
    if (!api) return;
    if (workspaceId) {
      await api.post(`/api/v1/workspaces/${workspaceId}/stop`).catch(() => undefined);
    }
    for (const projectId of projectIds.splice(0)) {
      const response = await api.get(`/api/v1/executions?projectId=${projectId}`).catch(() => null);
      if (!response?.ok()) continue;
      const list = ((await response.json()) as { data: Array<{ id: string; state: string }> }).data;
      for (const execution of list) {
        if (['queued', 'starting', 'running'].includes(execution.state)) {
          await api.post(`/api/v1/executions/${execution.id}/cancel`).catch(() => undefined);
        }
      }
    }
  });

  async function addProject(role: string, script: string, directory: string): Promise<string> {
    const client = api as Api;
    const dir = join(directory, role);
    await mkdir(dir, { recursive: true });
    const project = await dataOf<{ id: string }>(
      await client.post('/api/v1/projects', { data: { name: `fl-${role}-${suffix}`, path: dir } }),
      201,
    );
    projectIds.push(project.id);
    await dataOf(
      await client.post(`/api/v1/projects/${project.id}/actions`, {
        data: {
          category: 'run',
          name: 'Run',
          executable: process.execPath,
          args: ['-e', script],
        },
      }),
      201,
    );
    return project.id;
  }

  async function runs(): Promise<Run[]> {
    return dataOf<Run[]>(await (api as Api).get(`/api/v1/workspaces/${workspaceId}/runs`));
  }

  async function waitRuns(predicate: (list: Run[]) => boolean): Promise<Run[]> {
    let last: Run[] = [];
    await expect
      .poll(
        async () => {
          last = await runs();
          return predicate(last);
        },
        { timeout: 90_000, intervals: [300, 500, 1000] },
      )
      .toBe(true);
    return last;
  }

  test('draw, save, run, a node fails twice, read it, retry from the failed node, done', async ({
    page,
  }) => {
    api = page.request;
    expect((await api.post('/api/v1/session')).ok()).toBe(true);
    const directory = await mkdtemp(join(tmpdir(), 'dwp-e2e-d6-'));
    await addProject('db', SERVICE, directory);
    await addProject('migrate', failsTwice(join(directory, 'counter')), directory);
    await addProject('seed', OK, directory);
    const workspace = await dataOf<{ id: string }>(
      await api.post('/api/v1/workspaces', { data: { name: `ws-flow-${suffix}` } }),
      201,
    );
    workspaceId = workspace.id;

    // 1. A fresh visit opens on the canvas (the default from 768 px); the workspace has no members.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/workspaces/${workspaceId}`);
    await expect(page.getByRole('tab', { name: 'Canvas' })).toHaveAttribute(
      'aria-selected',
      'true',
      { timeout: 60_000 },
    );

    // 2. Draw: three members from the palette, then two edges by keyboard.
    await page.getByTestId('dag-mode').locator('label').filter({ hasText: 'Sửa' }).click();
    await expect(page.getByTestId('dag-edit-toolbar')).toBeVisible({ timeout: 30_000 });
    for (const role of ['db', 'migrate', 'seed']) {
      await choose(page, 'dag-palette-project', `fl-${role}-${suffix}`);
      await page.getByTestId('dag-palette-action').click();
      await page.locator('.ant-select-dropdown:visible').getByTitle('Run', { exact: true }).click();
      await page.getByTestId('dag-palette-add').click();
      await expect(
        page.locator('.dwp-dag-node').filter({ hasText: `fl-${role}-${suffix}` }),
      ).toHaveCount(1);
    }
    const card = (role: string) =>
      page.locator('.dwp-dag-node').filter({ hasText: `fl-${role}-${suffix}` });
    const stage = page.getByTestId('dag-stage');
    const connect = async (from: string) => {
      await card(from).click();
      await stage.focus();
      await page.keyboard.press('c');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
    };
    await connect('migrate'); // seed depends on migrate
    await connect('db'); // migrate depends on db
    await expect(page.locator('.react-flow__edge')).toHaveCount(2);

    // 3. migrate and seed are one-shot steps; migrate may be tried twice.
    for (const role of ['migrate', 'seed']) {
      await card(role).click();
      const panel = page.getByTestId('dag-edit-panel');
      await panel
        .locator('label')
        .filter({ hasText: 'Coi là sẵn sàng khi' })
        .locator('.ant-select')
        .click();
      await page.locator('.ant-select-dropdown:visible').getByText(ONE_SHOT).click();
      if (role === 'migrate') {
        await panel.getByTestId('dag-node-retry').click();
        await expect(panel.getByTestId('dag-node-attempts')).toHaveValue('2');
      }
    }

    // 4. Save, and the Run mode shows the saved graph.
    await page.getByTestId('dag-edit-save').click();
    await expect(page.getByTestId('dag-edit-status')).toHaveText('Chưa có thay đổi', {
      timeout: 30_000,
    });
    const saved = await dataOf<{
      members: Array<{ id: string; projectId: string; retry: unknown }>;
    }>(await api.get(`/api/v1/workspaces/${workspaceId}`));
    expect(saved.members).toHaveLength(3);
    const byProject = new Map(saved.members.map((m) => [m.projectId, m.id]));
    const [dbProject, migrateProject, seedProject] = projectIds;
    const migrateId = byProject.get(migrateProject as string) as string;
    const seedId = byProject.get(seedProject as string) as string;
    const dbId = byProject.get(dbProject as string) as string;
    expect(saved.members.find((m) => m.id === migrateId)?.retry).toMatchObject({ maxAttempts: 2 });
    await page.getByTestId('dag-mode').locator('label').filter({ hasText: 'Chạy / Xem' }).click();
    await expect(page.locator('.react-flow__node')).toHaveCount(3);

    // 5. Start. migrate fails, is tried again, fails again: retries exhausted, seed is blocked.
    await page.getByRole('button', { name: 'Khởi động workspace' }).click();
    await expect(page.getByTestId(`dag-node-${migrateId}`)).toHaveAttribute(
      'data-state',
      'failed',
      {
        timeout: 90_000,
      },
    );
    await expect(page.getByTestId(`dag-node-${seedId}`)).toHaveAttribute('data-state', 'blocked');
    await expect(page.getByTestId(`dag-node-${dbId}`)).toHaveAttribute('data-state', 'running');
    const first = (
      await waitRuns((list) => list[0]?.status === 'partial' || list[0]?.status === 'failed')
    )[0] as Run;
    expect(first.members.find((m) => m.memberId === migrateId)?.reasonCode).toBe(
      'retries_exhausted',
    );

    // 6. Detail: both attempts are listed.
    await page.getByTestId(`dag-node-${migrateId}`).click();
    const detail = page.getByTestId('dag-detail');
    await detail.getByRole('tab', { name: 'Lần thử' }).click();
    await expect(detail).toContainText('Lần 1', { timeout: 30_000 });
    await expect(detail).toContainText('Lần 2');
    await expect(detail.getByText('exit 1').first()).toBeVisible();

    // 7. Retry the failed nodes: a new run that keeps db and runs migrate (third time: ok) and seed.
    await page.getByRole('button', { name: /Thử lại các node lỗi \(1\)/ }).click();
    const after = await waitRuns(
      (list) =>
        list.length >= 2 && list[0]?.resumeOf === first.id && list[0]?.status === 'completed',
    );
    const second = after[0] as Run;
    expect(second.members.find((m) => m.memberId === migrateId)?.state).toBe('succeeded');
    expect(second.members.find((m) => m.memberId === seedId)?.state).toBe('succeeded');
    expect(second.members.find((m) => m.memberId === dbId)?.state).toBe('running');
    await expect(page.getByTestId(`dag-node-${migrateId}`)).toHaveAttribute(
      'data-state',
      'succeeded',
    );
    await expect(page.getByTestId(`dag-node-${seedId}`)).toHaveAttribute('data-state', 'succeeded');

    // 8. Both runs are in the database: the first one still tells how it failed.
    const reread = await dataOf<Run>(
      await api.get(`/api/v1/workspaces/${workspaceId}/runs/${first.id}`),
    );
    expect(reread.members.find((m) => m.memberId === seedId)?.state).toBe('blocked');
    const node = await dataOf<{ attempts: Array<{ attempt: number; state: string }> }>(
      await api.get(`/api/v1/workspaces/${workspaceId}/runs/${first.id}/nodes/${migrateId}`),
    );
    expect(node.attempts.map((a) => [a.attempt, a.state])).toEqual([
      [1, 'failed'],
      [2, 'failed'],
    ]);
  });
});
