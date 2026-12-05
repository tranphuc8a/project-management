import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { openFilters } from './list-support';

// Real API + real child processes + real TCP listeners (T043, US4): managed listener, occupied-port
// preflight with a suggested alternative (SC-005), stopping an unmanaged process. Names are unique per
// run because the e2e database is shared; every process started here is cleaned up in afterEach.

type Api = APIRequestContext;

const PROCESS_TABLE = 'table[aria-label="Danh sách process"] tbody tr.ant-table-row';
// Rows of the list view: at 1280px a huge table hides its lowest-priority columns, a list shows all.
const PROCESS_ROWS = 'ul[aria-label="Danh sách process"] > li';

/** The scope filter lives in the Tray's "Bộ lọc" dialog (list frame v2). */
async function showAllProcesses(page: Page) {
  await openFilters(page);
  await page.getByText('Tất cả process', { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: /^Bộ lọc/ })).toHaveCount(0);
}

type PortOwner = {
  pid: number;
  status: string;
  managed: boolean;
  executionId: string | null;
  command: string;
};
type PortCheck = { port: number; available: boolean; owner: PortOwner | null };
type ProcessItem = { pid: number; status: string; protected: boolean; name: string };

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

async function createAction(
  api: Api,
  projectId: string,
  data: { name: string; script: string; port?: number },
): Promise<string> {
  const response = await api.post(`/api/v1/projects/${projectId}/actions`, {
    data: {
      category: 'run',
      name: data.name,
      executable: process.execPath,
      args: ['-e', data.script],
      ...(data.port === undefined ? {} : { port: data.port }),
    },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data.id;
}

async function checkPort(api: Api, port: number): Promise<PortCheck> {
  const response = await api.get(`/api/v1/ports/${port}`);
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { data: PortCheck }).data;
}

async function listExecutions(
  api: Api,
  projectId: string,
): Promise<Array<{ id: string; actionId: string; state: string }>> {
  const response = await api.get(`/api/v1/executions?projectId=${projectId}`);
  expect(response.ok()).toBe(true);
  return (
    (await response.json()) as { data: Array<{ id: string; actionId: string; state: string }> }
  ).data;
}

/** A TCP port that is free right now (it could in theory be taken before it is used). */
function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/** `node -e` script that listens on `port` (loopback) until it is killed. */
function listenerScript(port: number, tag: string): string {
  return `/* ${tag} */ require('node:net').createServer().listen(${port}, '127.0.0.1', () => console.log('LISTENING')); setInterval(() => {}, 1000);`;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test.describe('processes & ports (real server)', () => {
  let directory: string;
  let suffix: string;
  let api: Api | null;
  const children: ChildProcess[] = [];
  const executionIds: string[] = [];

  /** A listener started by this test itself, never through the portal (so: unmanaged). */
  async function spawnListener(port: number): Promise<ChildProcess & { pid: number }> {
    const child = spawn(process.execPath, ['-e', listenerScript(port, `foreign-${suffix}`)], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    children.push(child);
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', () => reject(new Error('The test listener exited early.')));
      child.stdout?.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('LISTENING')) resolve();
      });
    });
    expect(child.pid).toBeDefined();
    return child as ChildProcess & { pid: number };
  }

  test.beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-e2e-pp-'));
    suffix = Math.random().toString(36).slice(2, 8);
    api = null;
  });

  test.afterEach(async () => {
    // Executions first (their process trees die with them), then the processes this test spawned.
    for (const id of executionIds.splice(0)) {
      await api?.post(`/api/v1/executions/${id}/cancel`).catch(() => undefined);
    }
    for (const child of children.splice(0)) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    await rm(directory, { recursive: true, force: true });
  });

  test('a listener started by the portal shows as managed in Processes and in Ports', async ({
    page,
  }) => {
    api = await createSession(page);
    const projectId = await createProject(api, `pp-managed-${suffix}`, directory);
    const port = await pickFreePort();
    await createAction(api, projectId, {
      name: `Serve ${suffix}`,
      script: listenerScript(port, `managed-${suffix}`),
      port,
    });

    // The port is free, so the preflight is silent and the run starts at once.
    await page.goto(`/projects/${projectId}`);
    await page.getByRole('button', { name: `Chạy Serve ${suffix}`, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect
      .poll(async () => (await listExecutions(api!, projectId)).map((item) => item.state), {
        timeout: 20_000,
      })
      .toEqual(['running']);
    const [execution] = await listExecutions(api, projectId);
    executionIds.push(execution!.id);

    // The real listener is up and the backend knows who owns it.
    await expect.poll(async () => (await checkPort(api!, port)).available).toBe(false);
    const owner = (await checkPort(api, port)).owner;
    expect(owner).not.toBeNull();
    expect(owner).toMatchObject({ managed: true, status: 'managed', executionId: execution!.id });
    const pid = owner!.pid;
    expect(isAlive(pid)).toBe(true);

    // Processes (default scope = portal): the process is there, Managed, linked to its execution.
    // The link to the execution is a field of the huge density (drawn in the list view).
    await page.goto('/processes?view=list&size=huge');
    await page.getByLabel('Tìm process').fill(String(pid));
    const row = page
      .locator(PROCESS_ROWS)
      .filter({ has: page.locator('.dwp-pp-pid', { hasText: new RegExp(`^pid ${pid}$`) }) });
    await expect(row).toHaveCount(1);
    await expect(row.getByText('Do portal quản lý', { exact: true })).toBeVisible();
    await expect(row.getByText('Ngoài portal', { exact: true })).toHaveCount(0);
    await expect(
      row.getByRole('button', { name: `Mở execution của process ${pid}` }),
    ).toBeVisible();
    await expect(
      row.getByRole('button', { name: new RegExp(`^Dừng process ${pid} `) }),
    ).toBeVisible();

    // Ports: the same port is listed with a managed owner and leads back to that process.
    await page.goto('/ports');
    await page.getByLabel('Tìm cổng', { exact: true }).fill(String(port));
    const portRow = page
      .locator('table[aria-label="Cổng đang lắng nghe"] tbody tr.ant-table-row')
      .filter({ has: page.locator('.dwp-pp-port-number', { hasText: new RegExp(`^${port}$`) }) });
    await expect(portRow).toHaveCount(1);
    await expect(portRow.getByText('Do portal quản lý', { exact: true })).toBeVisible();
    await expect(portRow).toContainText(`pid ${pid}`);
    await portRow
      .getByRole('button', { name: `Xem trong Processes (process ${pid}, cổng ${port})` })
      .click();
    await expect(page).toHaveURL(new RegExp(`/processes\\?pid=${pid}$`));
    await expect(
      page.getByRole('dialog').getByText(new RegExp(`^Process ${pid} · `)),
    ).toBeVisible();
  });

  test('an occupied port is resolved in two interactions by changing the action port; the owner survives', async ({
    page,
  }) => {
    api = await createSession(page);
    const stopRequests: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && /\/processes\/\d+\/stop$/.test(request.url())) {
        stopRequests.push(request.url());
      }
    });

    const occupied = await pickFreePort();
    const foreign = await spawnListener(occupied);
    const projectId = await createProject(api, `pp-conflict-${suffix}`, directory);
    // The action itself listens on any free port; what matters here is the port it declares.
    const actionId = await createAction(api, projectId, {
      name: `Web ${suffix}`,
      script: `/* web-${suffix} */ require('node:net').createServer().listen(0, '127.0.0.1'); setInterval(() => {}, 1000);`,
      port: occupied,
    });

    await page.goto(`/projects/${projectId}`);
    await expect(page.getByText(`cổng ${occupied}`)).toBeVisible();

    let interactions = 0;
    await page.getByRole('button', { name: `Chạy Web ${suffix}`, exact: true }).click();
    interactions += 1;

    // The warning names the owner (unmanaged, our pid) and the choices; nothing was started.
    const dialog = page.getByRole('dialog', { name: `Cổng ${occupied} đang được sử dụng` });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Ngoài portal', { exact: true })).toBeVisible();
    await expect(dialog).toContainText(`pid ${foreign.pid}`);
    await expect(dialog).toContainText('Portal không tự dừng chủ của cổng');
    await expect(dialog.getByRole('button', { name: 'Chạy vẫn' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Hủy' })).toBeVisible();
    expect(await listExecutions(api, projectId)).toHaveLength(0);

    const suggestions = dialog.getByRole('button', { name: /^Đổi cổng của action sang \d+$/ });
    await expect(suggestions).not.toHaveCount(0);
    const label = (await suggestions.first().textContent()) ?? '';
    const alternative = Number(/(\d+)$/.exec(label.trim())?.[1]);
    expect(alternative).not.toBe(occupied);
    expect((await checkPort(api, alternative)).available).toBe(true);

    // Interaction 2: take the suggestion. The action is updated and runs.
    await suggestions.first().click();
    interactions += 1;
    await expect(dialog).toBeHidden();
    expect(interactions).toBeLessThanOrEqual(2);

    await expect
      .poll(
        async () => {
          const response = await api!.get(`/api/v1/projects/${projectId}/actions`);
          const actions = ((await response.json()) as { data: Array<{ id: string; port: number }> })
            .data;
          return actions.find((action) => action.id === actionId)?.port;
        },
        { timeout: 15_000 },
      )
      .toBe(alternative);
    await expect
      .poll(async () => (await listExecutions(api!, projectId)).map((item) => item.state), {
        timeout: 20_000,
      })
      .toEqual(['running']);
    executionIds.push((await listExecutions(api, projectId))[0]!.id);
    await expect(page.getByText(`cổng ${alternative}`)).toBeVisible();

    // The owner of the occupied port was never touched.
    expect(isAlive(foreign.pid)).toBe(true);
    expect(foreign.exitCode).toBeNull();
    expect(stopRequests).toEqual([]);
    const after = await checkPort(api, occupied);
    expect(after.available).toBe(false);
    expect(after.owner).toMatchObject({ pid: foreign.pid, managed: false, status: 'unmanaged' });
  });

  test('stopping an unmanaged process needs an acknowledgement and really ends it', async ({
    page,
  }) => {
    api = await createSession(page);
    const port = await pickFreePort();
    const foreign = await spawnListener(port);
    const pid = foreign.pid;
    const exited = new Promise<void>((resolve) => foreign.once('exit', () => resolve()));

    // Not part of the portal scope: it only appears once "all processes" is chosen.
    await page.goto('/processes');
    await page.getByLabel('Tìm process').fill(String(pid));
    const rows = page.locator(PROCESS_TABLE);
    const row = rows.filter({
      has: page.locator('.dwp-pp-pid', { hasText: new RegExp(`^pid ${pid}$`) }),
    });
    await expect(row).toHaveCount(0);
    await showAllProcesses(page);
    await expect(row).toHaveCount(1);
    await expect(row.getByText('Ngoài portal', { exact: true })).toBeVisible();

    await row.getByRole('button', { name: new RegExp(`^Dừng process ${pid} `) }).click();
    const dialog = page.getByRole('dialog', { name: `Dừng process ${pid}?` });
    await expect(dialog).toContainText('Không do portal quản lý');
    await expect(dialog).toContainText(String(pid));
    const confirm = dialog.getByRole('button', { name: 'Dừng process không được quản lý' });
    await expect(confirm).toBeDisabled();
    expect(isAlive(pid)).toBe(true);

    // Without the checkbox nothing can be sent; with it the request carries the acknowledgement.
    const checkbox = dialog.getByRole('checkbox');
    await checkbox.check();
    await expect(confirm).toBeEnabled();
    await checkbox.uncheck();
    await expect(confirm).toBeDisabled();
    expect(isAlive(pid)).toBe(true);
    await checkbox.check();
    const stopRequest = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().endsWith(`/processes/${pid}/stop`),
    );
    await confirm.click();
    expect((await stopRequest).postDataJSON()).toMatchObject({ acknowledged: true });

    await expect(page.getByText(`Đã dừng process ${pid}.`)).toBeVisible();
    await exited;
    await expect.poll(() => isAlive(pid), { timeout: 10_000 }).toBe(false);
    expect((await checkPort(api, port)).available).toBe(true);
    await expect(row).toHaveCount(0);
  });

  test('backend and other protected processes have no stop button', async ({ page }) => {
    api = await createSession(page);
    const response = await api.get('/api/v1/processes?scope=all&limit=1000');
    expect(response.ok()).toBe(true);
    const all = ((await response.json()) as { data: { processes: ProcessItem[] } }).data.processes;
    const guarded = all.filter((item) => item.protected);
    // pid 1 plus the backend and its ancestors (the e2e runner) are always protected.
    expect(guarded.length).toBeGreaterThanOrEqual(2);
    const sample = [...guarded].sort((a, b) => b.pid - a.pid).slice(0, 3);
    expect(sample.length).toBeGreaterThanOrEqual(2);

    await page.goto('/processes');
    await showAllProcesses(page);
    for (const item of sample) {
      await page.getByLabel('Tìm process').fill(String(item.pid));
      const row = page
        .locator(PROCESS_TABLE)
        .filter({ has: page.locator('.dwp-pp-pid', { hasText: new RegExp(`^pid ${item.pid}$`) }) });
      await expect(row).toHaveCount(1);
      await expect(row.getByText('Được bảo vệ', { exact: true })).toBeVisible();
      await expect(row.getByText('Không thể dừng')).toBeVisible();
      await expect(
        row.getByRole('button', { name: new RegExp(`^Dừng process ${item.pid} `) }),
      ).toHaveCount(0);
    }
    // The detail drawer says why, and offers no stop either.
    await page.getByLabel('Tìm process').fill(String(sample[0]!.pid));
    await page
      .getByRole('button', { name: new RegExp(`^Mở chi tiết process ${sample[0]!.pid} `) })
      .click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByText('Không thể dừng process này')).toBeVisible();
    await expect(drawer.getByRole('button', { name: /^Dừng process/ })).toHaveCount(0);
  });
});
