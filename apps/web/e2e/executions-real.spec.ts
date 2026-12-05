import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { listArea } from './list-support';

// Real API + real child processes (T030): output channels, history, rerun, concurrent,
// sequential and cancellation. Names are unique per run because the e2e database is shared.

type Api = APIRequestContext;

async function createSession(page: Page): Promise<Api> {
  const api = page.request;
  const response = await api.post('/api/v1/session');
  expect(response.ok()).toBe(true);
  return api;
}

async function createProject(api: Api, name: string, path: string): Promise<string> {
  const response = await api.post('/api/v1/projects', { data: { name, path } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data.id;
}

async function createAction(
  api: Api,
  projectId: string,
  name: string,
  script: string,
): Promise<string> {
  const response = await api.post(`/api/v1/projects/${projectId}/actions`, {
    data: { category: 'run', name, executable: process.execPath, args: ['-e', script] },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data.id;
}

async function runAction(
  api: Api,
  actionId: string,
  body: Record<string, unknown> = {},
): Promise<string> {
  const response = await api.post(`/api/v1/actions/${actionId}/run`, { data: body });
  expect(response.status()).toBe(202);
  return ((await response.json()) as { data: { id: string } }).data.id;
}

async function executionState(api: Api, id: string): Promise<string> {
  const response = await api.get(`/api/v1/executions/${id}`);
  return ((await response.json()) as { data: { state: string } }).data.state;
}

async function waitForState(api: Api, id: string, states: string[]): Promise<void> {
  await expect
    .poll(() => executionState(api, id), { timeout: 20_000 })
    .toEqual(expect.stringMatching(new RegExp(`^(${states.join('|')})$`)));
}

const LONG = 'setInterval(() => {}, 1000)';

test.describe('executions (real server)', () => {
  let directory: string;
  let suffix: string;

  test.beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-e2e-exec-'));
    suffix = Math.random().toString(36).slice(2, 8);
  });
  test.afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test('runs an action from the project, shows separate channels, history and a rerun', async ({
    page,
  }) => {
    const api = await createSession(page);
    const projectId = await createProject(api, `exec-both-${suffix}`, directory);
    await createAction(
      api,
      projectId,
      `Both ${suffix}`,
      "console.log('out-line'); console.error('err-line');",
    );

    await page.goto(`/projects/${projectId}`);
    await page.getByRole('button', { name: `Chạy Both ${suffix}` }).click();
    await expect(page.getByText(/Kết thúc: thành công/)).toBeVisible({ timeout: 20_000 });

    await page
      .getByRole('link', { name: /Chi tiết & lịch sử/ })
      .or(page.getByRole('button', { name: /Chi tiết & lịch sử/ }))
      .click();
    await expect(page).toHaveURL(/\/executions\/[^/]+$/);
    const detailUrl = page.url();
    const output = page.getByRole('log', { name: 'Output' });
    await expect(
      output.locator('.dwp-output-line.is-stdout, .dwp-output-line:not(.is-stderr)').first(),
    ).toContainText('out-line');
    await expect(output.locator('.dwp-output-line.is-stderr')).toContainText('err-line');
    await expect(output).not.toContainText('Failed to start');

    // Channel filter keeps identity: only stderr lines remain.
    await page.getByText(/^stderr \(/).click();
    await expect(output.locator('.dwp-output-line.is-stderr')).toHaveCount(1);
    await expect(output).not.toContainText('out-line');

    // Rerun creates a new execution; the original stays untouched.
    await page.getByRole('button', { name: 'Chạy lại', exact: true }).click();
    await expect(page).not.toHaveURL(detailUrl);
    await expect(page.getByText('Chạy lại từ')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible();

    await page.goto('/executions');
    const history = page
      .getByRole('region', { name: /Lịch sử/ })
      .or(page.locator('#history-heading').locator('..'));
    await expect(history).toContainText(`Both ${suffix}`);
    const listed = (await (await api.get(`/api/v1/executions?projectId=${projectId}`)).json()) as {
      data: Array<{ rerunOf: string | null }>;
    };
    expect(listed.data).toHaveLength(2);
    expect(listed.data.filter((entry) => entry.rerunOf !== null)).toHaveLength(1);
  });

  test('runs actions concurrently, then cancels one from the queue', async ({ page }) => {
    const api = await createSession(page);
    const projectId = await createProject(api, `exec-conc-${suffix}`, directory);
    const aId = await createAction(api, projectId, `LongA ${suffix}`, LONG);
    const bId = await createAction(api, projectId, `LongB ${suffix}`, LONG);
    const a = await runAction(api, aId);
    const b = await runAction(api, bId);
    await waitForState(api, a, ['running']);
    await waitForState(api, b, ['running']);

    await page.goto('/executions');
    const running = listArea(page, 'Hàng đợi và đang chạy');
    await expect(running).toContainText(`LongA ${suffix}`);
    await expect(running).toContainText(`LongB ${suffix}`);

    await page.getByRole('button', { name: `Hủy LongA ${suffix}` }).click();
    // LongA is already running, so cancelling asks first.
    await page
      .locator('.ant-popconfirm')
      .getByRole('button', { name: 'Dừng', exact: true })
      .click();
    await waitForState(api, a, ['cancelled']);
    expect(await executionState(api, b)).toBe('running');
    await expect(running).not.toContainText(`LongA ${suffix}`);

    await api.post(`/api/v1/executions/${b}/cancel`);
    await waitForState(api, b, ['cancelled']);
  });

  test('queues sequential work of one group behind the running job', async ({ page }) => {
    const api = await createSession(page);
    const projectId = await createProject(api, `exec-seq-${suffix}`, directory);
    const slowId = await createAction(
      api,
      projectId,
      `Slow ${suffix}`,
      'setTimeout(() => {}, 6000)',
    );
    const quickId = await createAction(api, projectId, `Quick ${suffix}`, "console.log('quick')");
    const group = { mode: 'sequential', groupKey: `g-${suffix}` };
    const slow = await runAction(api, slowId, group);
    const quick = await runAction(api, quickId, group);
    expect(await executionState(api, quick)).toBe('queued');

    await page.goto('/executions');
    const queue = listArea(page, 'Hàng đợi và đang chạy');
    await expect(queue).toContainText(`Quick ${suffix}`);
    await expect(queue).toContainText('Trong hàng đợi');

    await waitForState(api, slow, ['succeeded']);
    await waitForState(api, quick, ['succeeded']);
    const detail = (await (await api.get(`/api/v1/executions/${quick}`)).json()) as {
      data: { startedAt: number };
    };
    const slowDetail = (await (await api.get(`/api/v1/executions/${slow}`)).json()) as {
      data: { endedAt: number };
    };
    expect(detail.data.startedAt).toBeGreaterThanOrEqual(slowDetail.data.endedAt);
  });
});
