import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// Node actions against the real API and real child processes (FB-D5): "Retry from the failed
// node" after a one-shot action failed once and then succeeds, "Mark success" on a node that keeps
// failing (its dependent runs), and "Skip". Names are unique per run (the e2e database is shared);
// everything started here is cancelled in afterEach.

test.describe.configure({ timeout: 120_000 });

type Api = APIRequestContext;
type RunMember = { memberId: string; state: string; overridden: boolean; attempt: number };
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

const FAILING = "console.log('boom'); process.exit(1);";
const OK = "console.log('ok');";
/** Fails the first time it runs (it leaves a marker file) and succeeds from then on. */
const flaky = (marker: string) =>
  `const fs=require('node:fs');const f=${JSON.stringify(marker)};` +
  `if(!fs.existsSync(f)){fs.writeFileSync(f,'1');console.log('first run fails');process.exit(1);}` +
  `console.log('second run ok');`;

test.describe('workspace node actions (real API)', () => {
  let api: Api | null = null;
  let directory = '';
  let suffix = '';
  const projectIds: string[] = [];

  test.beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-e2e-d5-'));
    suffix = Math.random().toString(36).slice(2, 8);
    api = null;
  });

  test.afterEach(async () => {
    for (const projectId of projectIds.splice(0)) {
      const response = await api
        ?.get(`/api/v1/executions?projectId=${projectId}`)
        .catch(() => null);
      if (!response?.ok()) continue;
      const list = ((await response.json()) as { data: Array<{ id: string; state: string }> }).data;
      for (const execution of list) {
        if (['queued', 'starting', 'running'].includes(execution.state)) {
          await api?.post(`/api/v1/executions/${execution.id}/cancel`).catch(() => undefined);
        }
      }
    }
  });

  /** `a` (the script given) <- `b` (exits 0): a workspace, its members and the edge, via the API. */
  async function twoNodes(scriptA: string) {
    const client = api as Api;
    const make = async (role: string, script: string) => {
      const dir = join(directory, role);
      await mkdir(dir, { recursive: true });
      const name = `da-${role}-${suffix}`;
      const project = await dataOf<{ id: string }>(
        await client.post('/api/v1/projects', { data: { name, path: dir } }),
        201,
      );
      projectIds.push(project.id);
      const action = await dataOf<{ id: string }>(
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
      return { projectId: project.id, actionId: action.id, label: `${name} · Run` };
    };
    const a = await make('a', scriptA);
    const b = await make('b', OK);
    const workspace = await dataOf<{ id: string }>(
      await client.post('/api/v1/workspaces', { data: { name: `ws-da-${suffix}` } }),
      201,
    );
    await dataOf(
      await client.put(`/api/v1/workspaces/${workspace.id}/graph`, {
        data: {
          members: [
            { id: `${suffix}-a`, projectId: a.projectId, actionId: a.actionId },
            { id: `${suffix}-b`, projectId: b.projectId, actionId: b.actionId },
          ],
          dependencies: [{ memberId: `${suffix}-b`, dependsOnMemberId: `${suffix}-a` }],
        },
      }),
    );
    return { workspaceId: workspace.id, a: `${suffix}-a`, b: `${suffix}-b`, label: a.label };
  }

  const waitRun = async (
    workspaceId: string,
    predicate: (runs: Run[]) => boolean,
  ): Promise<Run[]> => {
    let last: Run[] = [];
    await expect
      .poll(
        async () => {
          last = await dataOf<Run[]>(
            await (api as Api).get(`/api/v1/workspaces/${workspaceId}/runs`),
          );
          return predicate(last);
        },
        { timeout: 45_000, intervals: [200, 300, 500] },
      )
      .toBe(true);
    return last;
  };

  const stateOf = (run: Run | undefined, memberId: string) =>
    run?.members.find((item) => item.memberId === memberId)?.state;

  async function startAndOpen(page: Page, ids: { workspaceId: string; a: string }) {
    // A long settle window: a one-shot that exits 1 must be seen as failing, not as a settled service.
    await dataOf(
      await (api as Api).post(`/api/v1/workspaces/${ids.workspaceId}/start`, {
        data: { settleMs: 5000 },
      }),
      202,
    );
    await waitRun(ids.workspaceId, (runs) => stateOf(runs[0], ids.a) === 'failed');
    await page.goto(`/workspaces/${ids.workspaceId}?tab=canvas`);
    await expect(page.getByTestId(`dag-node-${ids.a}`)).toHaveAttribute('data-state', 'failed', {
      timeout: 30_000,
    });
  }

  test('"retry from the failed node" runs the failed action again in a new run and the graph completes', async ({
    page,
  }) => {
    api = page.request;
    expect((await api.post('/api/v1/session')).ok()).toBe(true);
    const ids = await twoNodes(flaky(join(directory, 'marker')));
    await startAndOpen(page, ids);

    const first = (
      await waitRun(ids.workspaceId, (runs) => runs.length > 0 && runs[0]?.status !== 'in_progress')
    )[0] as Run;
    expect(stateOf(first, ids.b)).toBe('blocked');

    await page.getByRole('button', { name: /Thử lại các node lỗi \(1\)/ }).click();
    const runs = await waitRun(
      ids.workspaceId,
      (list) =>
        list.length >= 2 && list[0]?.resumeOf === first.id && list[0]?.status === 'completed',
    );
    expect(stateOf(runs[0], ids.a)).toBe('succeeded');
    expect(stateOf(runs[0], ids.b)).toBe('succeeded');
    await expect(page.getByTestId(`dag-node-${ids.a}`)).toHaveAttribute('data-state', 'succeeded');
    await expect(page.getByTestId(`dag-node-${ids.b}`)).toHaveAttribute('data-state', 'succeeded');
  });

  test('"mark success" on a node that keeps failing lets what depends on it run', async ({
    page,
  }) => {
    api = page.request;
    expect((await api.post('/api/v1/session')).ok()).toBe(true);
    const ids = await twoNodes(FAILING);
    await startAndOpen(page, ids);

    await page.getByTestId(`dag-node-${ids.a}`).click();
    const panel = page.getByTestId('dag-detail');
    await panel.getByRole('button', { name: 'Đánh dấu thành công' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Đánh dấu');
    await dialog.getByRole('textbox').fill('đã sửa tay');
    await dialog.getByRole('button', { name: 'Đánh dấu thành công' }).click();

    const runs = await waitRun(
      ids.workspaceId,
      (list) => stateOf(list[0], ids.a) === 'succeeded' && stateOf(list[0], ids.b) === 'succeeded',
    );
    expect(runs[0]?.members.find((item) => item.memberId === ids.a)?.overridden).toBe(true);
    await expect(page.getByTestId(`dag-node-${ids.a}`)).toHaveAttribute('data-state', 'succeeded');
  });

  test('"skip" asks first and the node is skipped', async ({ page }) => {
    api = page.request;
    expect((await api.post('/api/v1/session')).ok()).toBe(true);
    const ids = await twoNodes(FAILING);
    await startAndOpen(page, ids);

    await page.getByTestId(`dag-node-${ids.a}`).click();
    await page.getByTestId('dag-detail').getByRole('button', { name: 'Bỏ qua node' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Bỏ qua node' }).click();
    await waitRun(ids.workspaceId, (list) => stateOf(list[0], ids.a) === 'skipped');
    await expect(page.getByTestId(`dag-node-${ids.a}`)).toHaveAttribute('data-state', 'skipped');
  });
});
