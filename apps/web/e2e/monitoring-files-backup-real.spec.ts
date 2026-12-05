import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
} from '@playwright/test';

// Real API + real child processes + real files (T064, US7): the dashboard alert -> first error
// line (SC-004), notifications and the browser-permission denial, file safety on a temporary
// project, secret-free export (SC-009), invalid snapshots and a confirmed replacement restore.
// Names are unique per run because the e2e database is shared with the other specs. The restore
// describe is last, serial, and puts the configuration back (it replaces the GLOBAL configuration).

type Api = APIRequestContext;

type Snapshot = {
  format: string;
  schemaVersion: number;
  exportedAt: string;
  secrets: 'none' | 'plaintext' | 'encrypted';
  excludes: string[];
  data: Record<string, Array<Record<string, unknown>>>;
  checksum: string;
};

type NotificationItem = {
  id: string;
  type: string;
  title: string;
  read: boolean;
  projectId: string | null;
  executionId: string | null;
  deliveredVia: 'in-app' | 'browser';
  browserDelivery: { requested: boolean; permission: string | null; delivered: boolean };
};

type FirstError = { executionId: string; seq: number; stream: string; text: string };

type ApiFailure = { status: number; code: string; errorCode: string | undefined; text: string };

// ---------------------------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------------------------

async function createSession(page: Page): Promise<Api> {
  const response = await page.request.post('/api/v1/session');
  expect(response.ok()).toBe(true);
  return page.request;
}

async function dataOf<T>(response: APIResponse, status = 200): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return ((await response.json()) as { data: T }).data;
}

async function failureOf(response: APIResponse): Promise<ApiFailure> {
  const text = await response.text();
  let code = '';
  let errorCode: string | undefined;
  try {
    const body = JSON.parse(text) as {
      error?: { code?: string; details?: { errorCode?: string } };
    };
    code = body.error?.code ?? '';
    errorCode = body.error?.details?.errorCode;
  } catch {
    // Not JSON: the status and text are still reported.
  }
  return { status: response.status(), code, errorCode, text };
}

async function createProject(api: Api, name: string, path: string): Promise<string> {
  return (
    await dataOf<{ id: string }>(await api.post('/api/v1/projects', { data: { name, path } }), 201)
  ).id;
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
  return (await dataOf<{ id: string }>(response, 201)).id;
}

async function runAction(api: Api, actionId: string): Promise<string> {
  const response = await api.post(`/api/v1/actions/${actionId}/run`, { data: {} });
  return (await dataOf<{ id: string }>(response, 202)).id;
}

async function executionState(api: Api, id: string): Promise<string> {
  return (await dataOf<{ state: string }>(await api.get(`/api/v1/executions/${id}`))).state;
}

async function waitForState(api: Api, id: string, states: string[]): Promise<void> {
  await expect
    .poll(() => executionState(api, id), { timeout: 30_000 })
    .toEqual(expect.stringMatching(new RegExp(`^(${states.join('|')})$`)));
}

async function createEnvProfile(
  api: Api,
  name: string,
  variables: Array<{ key: string; value: string; secret?: boolean }>,
): Promise<string> {
  const created = await dataOf<{ id: string }>(
    await api.post('/api/v1/env-profiles', { data: { name } }),
    201,
  );
  await dataOf(
    await api.put(`/api/v1/env-profiles/${created.id}/variables`, { data: { variables } }),
  );
  return created.id;
}

async function exportSnapshot(api: Api, includeSecrets = false): Promise<Snapshot> {
  const query = includeSecrets ? '?includeSecrets=true&confirm=true' : '';
  return dataOf<Snapshot>(await api.get(`/api/v1/config/export${query}`));
}

async function unreadCount(api: Api, projectId?: string): Promise<number> {
  const query = projectId === undefined ? '' : `?projectId=${projectId}`;
  return (
    await dataOf<{ unread: number }>(await api.get(`/api/v1/notifications/unread-count${query}`))
  ).unread;
}

async function notificationsOf(api: Api, query: string): Promise<NotificationItem[]> {
  return (
    await dataOf<{ items: NotificationItem[] }>(await api.get(`/api/v1/notifications?${query}`))
  ).items;
}

async function listBackupFiles(
  api: Api,
): Promise<Array<{ name: string; kind: 'backup' | 'pre-restore' }>> {
  return (
    await dataOf<{ backups: Array<{ name: string; kind: 'backup' | 'pre-restore' }> }>(
      await api.get('/api/v1/config/backups'),
    )
  ).backups;
}

/** `node -e` script: a warning line, then the real error, then a stack line (stderr, with gaps). */
function failingScript(tag: string): string {
  return [
    'const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));',
    '(async () => {',
    `  console.log('starting build ${tag}');`,
    '  await wait(80);',
    "  console.error('warning: option --legacy is deprecated and ignored');",
    '  await wait(80);',
    `  console.error('Error: cannot resolve module left-pad (${tag})');`,
    '  await wait(80);',
    "  console.error('    at resolve (/app/index.js:12:5)');",
    '  process.exit(3);',
    '})();',
  ].join('\n');
}

const LONG_RUNNING = 'setInterval(() => {}, 1000)';

/** Everything a test creates, removed in `dispose` (the e2e database is shared). */
class Scope {
  readonly suffix = Math.random().toString(36).slice(2, 8);
  api: Api | null = null;
  readonly dirs: string[] = [];
  readonly projectIds: string[] = [];
  readonly envProfileIds: string[] = [];
  readonly appProfileIds: string[] = [];
  readonly editorIds: string[] = [];
  readonly executionIds: string[] = [];
  readonly overrideProjectIds: string[] = [];

  async dir(label: string): Promise<string> {
    const path = await mkdtemp(join(tmpdir(), `dwp-e2e-mfb-${label}-`));
    this.dirs.push(path);
    return path;
  }

  async project(name: string, path: string): Promise<string> {
    const id = await createProject(this.api as Api, name, path);
    this.projectIds.push(id);
    return id;
  }

  async dispose(): Promise<void> {
    const api = this.api;
    if (api) {
      for (const id of this.executionIds.splice(0)) {
        await api.post(`/api/v1/executions/${id}/cancel`).catch(() => undefined);
      }
      for (const id of this.overrideProjectIds.splice(0)) {
        await api.delete(`/api/v1/notification-preferences/${id}`).catch(() => undefined);
      }
      for (const id of this.editorIds.splice(0)) {
        await api.delete(`/api/v1/editors/config/${id}`).catch(() => undefined);
      }
      for (const id of this.appProfileIds.splice(0)) {
        await api.delete(`/api/v1/profiles/${id}`).catch(() => undefined);
      }
      for (const id of this.envProfileIds.splice(0).reverse()) {
        await api.delete(`/api/v1/env-profiles/${id}`).catch(() => undefined);
      }
      for (const id of this.projectIds.splice(0)) {
        await api
          .delete(`/api/v1/projects/${id}`, { data: { confirm: true } })
          .catch(() => undefined);
      }
    }
    for (const path of this.dirs.splice(0)) await rm(path, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------------------------

/** Fake Notification API so permission prompts and displayed notifications are observable. */
async function stubNotification(
  page: Page,
  options: { permission: 'default' | 'granted' | 'denied'; next: 'granted' | 'denied' | 'default' },
): Promise<void> {
  await page.addInitScript(
    ({ permission, next }) => {
      const w = window as unknown as {
        Notification?: unknown;
        __notif: { requests: number; shown: Array<{ title: string }> };
      };
      w.__notif = { requests: 0, shown: [] };
      class FakeNotification {
        static permission = permission;
        static async requestPermission() {
          w.__notif.requests += 1;
          FakeNotification.permission = next;
          return next;
        }
        constructor(title: string) {
          w.__notif.shown.push({ title });
        }
      }
      w.Notification = FakeNotification;
    },
    { permission: options.permission, next: options.next },
  );
}

const notifState = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __notif: { requests: number; shown: unknown[] } }).__notif,
  );

/** Resolves once this page has asked the realtime socket for the `notifications` topic. */
function notificationsSubscribed(page: Page): Promise<void> {
  return new Promise((resolve) => {
    page.on('websocket', (socket) => {
      socket.on('framesent', (frame) => {
        const payload = typeof frame.payload === 'string' ? frame.payload : '';
        if (payload.includes('"subscribe"') && payload.includes('"notifications"')) resolve();
      });
    });
  });
}

async function pick(page: Page, combobox: Locator, optionText: string | RegExp): Promise<void> {
  await expect(async () => {
    await combobox.click();
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option')
      .filter({ hasText: optionText })
      .first()
      .click({ timeout: 3000 });
  }).toPass({ timeout: 20_000 });
}

const popconfirm = (page: Page) => page.locator('.ant-popconfirm');

/** No trace of a secret anywhere in the page: markup, visible text and browser storage. */
async function expectNoSecretInPage(page: Page, secret: string): Promise<void> {
  expect(await page.content()).not.toContain(secret);
  expect(await page.locator('body').innerText()).not.toContain(secret);
  const stored = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
  );
  expect(stored).not.toContain(secret);
}

const editorBox = (page: Page, path: string) =>
  page.getByRole('textbox', { name: `Nội dung ${path}` });
const fileEntry = (page: Page, name: string) =>
  page.getByRole('list', { name: /^Nội dung / }).getByRole('button', { name, exact: true });

async function openFiles(page: Page, projectId: string): Promise<void> {
  await page.goto(`/files?project=${projectId}`);
  await expect(page.getByRole('list', { name: /^Nội dung / })).toBeVisible();
}

function bellLocator(page: Page): Locator {
  return page.getByRole('button', { name: /^Thông báo, \d+ chưa đọc$/ });
}

async function bellCount(page: Page): Promise<number> {
  const label = (await bellLocator(page).getAttribute('aria-label')) ?? '';
  return Number(/(\d+)/.exec(label)?.[1] ?? Number.NaN);
}

/** Creates a project with an action that fails with a warning line before the real error. */
async function seedFailingRun(
  scope: Scope,
  label: string,
): Promise<{
  projectId: string;
  projectName: string;
  actionName: string;
  executionId: string;
  firstError: FirstError;
  warningSeq: number;
}> {
  const api = scope.api as Api;
  const projectName = `mfb-${label}-${scope.suffix}`;
  const projectId = await scope.project(projectName, await scope.dir(label));
  const actionName = `Build ${label} ${scope.suffix}`;
  const actionId = await createAction(api, projectId, actionName, failingScript(scope.suffix));
  const executionId = await runAction(api, actionId);
  scope.executionIds.push(executionId);
  await waitForState(api, executionId, ['failed']);

  const summary = await dataOf<{ firstError: FirstError | null }>(
    await api.get(`/api/v1/analytics/executions/${executionId}`),
  );
  expect(summary.firstError, 'the failed execution has a first error line').not.toBeNull();
  const output = await dataOf<{
    entries: Array<{ seq: number; stream: string; text: string }>;
  }>(await api.get(`/api/v1/executions/${executionId}/output`));
  const warning = output.entries.find((entry) => entry.text.includes('option --legacy'));
  expect(warning, 'the warning line is in the output').toBeDefined();
  return {
    projectId,
    projectName,
    actionName,
    executionId,
    firstError: summary.firstError as FirstError,
    warningSeq: (warning as { seq: number }).seq,
  };
}

// ---------------------------------------------------------------------------------------------
// 1. Dashboard alert -> first error line (SC-004) and notifications
// ---------------------------------------------------------------------------------------------

test.describe('dashboard and notifications (real server)', () => {
  let scope: Scope;
  test.beforeEach(() => {
    scope = new Scope();
  });
  test.afterEach(async () => {
    await scope.dispose();
  });

  test('a failed run raises a dashboard alert that opens its first error line in 1 action and under 5 s (SC-004)', async ({
    page,
  }) => {
    scope.api = await createSession(page);
    const run = await seedFailingRun(scope, 'sc004');

    // The first error line is the real error, not the earlier warning on the same stream.
    expect(run.firstError.stream).toBe('stderr');
    expect(run.firstError.text).toContain(
      `Error: cannot resolve module left-pad (${scope.suffix})`,
    );
    expect(run.firstError.seq).toBeGreaterThan(run.warningSeq);

    await page.goto('/');
    await expect(page.getByRole('heading', { name: /^Cảnh báo \(\d+\)$/ })).toBeVisible();
    const alert = page
      .locator('li[data-alert-kind="execution_failed"]')
      .filter({ hasText: `${run.actionName} thất bại` });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(run.projectName);
    await expect(alert).toContainText('Mã thoát 3');
    const link = alert.locator('a.dwp-ov-alert-link');
    await expect(link).toHaveAttribute(
      'href',
      `/executions/${run.executionId}?seq=${run.firstError.seq}`,
    );
    await expect(link).toHaveAttribute('data-direct', 'true');

    // From the alert to the first error line: one action (the click), measured in time.
    let actions = 0;
    const started = Date.now();
    await link.click();
    actions += 1;
    await expect(page).toHaveURL(
      new RegExp(`/executions/${run.executionId}\\?seq=${run.firstError.seq}$`),
    );
    const focused = page.locator('.dwp-output-line[data-focus="true"]');
    await expect(focused).toBeVisible();
    await expect(focused).toBeInViewport();
    const elapsed = Date.now() - started;

    await expect(focused).toHaveAttribute('data-seq', String(run.firstError.seq));
    await expect(focused).toHaveClass(/is-stderr/);
    await expect(focused).toContainText('Dòng lỗi đầu tiên');
    await expect(focused).toContainText(`Error: cannot resolve module left-pad (${scope.suffix})`);
    await expect(focused).toHaveAttribute('aria-current', 'location');
    // The warning that came first is NOT the marked line.
    const warningLine = page.locator(`.dwp-output-line[data-seq="${run.warningSeq}"]`);
    await expect(warningLine).toContainText('option --legacy');
    await expect(warningLine).not.toHaveAttribute('data-focus', 'true');
    // The marked line IS the one the server reports for the execution (same seq, same stream).
    await expect(page.locator('.dwp-output-line[data-focus="true"]')).toHaveCount(1);

    expect(actions, 'actions from alert to error line').toBeLessThanOrEqual(2);
    expect(elapsed, 'alert -> first error line (ms)').toBeLessThan(5000);
  });

  test('the same failure reaches the notification centre and the bell; marking it read lowers the unread count', async ({
    page,
  }) => {
    const api = (scope.api = await createSession(page));
    const run = await seedFailingRun(scope, 'notif');

    await expect
      .poll(async () => (await notificationsOf(api, `executionId=${run.executionId}`)).length, {
        timeout: 20_000,
      })
      .toBe(1);
    const [notification] = await notificationsOf(api, `executionId=${run.executionId}`);
    expect(notification).toMatchObject({
      type: 'execution.failed',
      projectId: run.projectId,
      read: false,
      deliveredVia: 'in-app',
    });
    expect(await unreadCount(api, run.projectId)).toBe(1);

    await page.goto('/notifications');
    const item = page.locator(`[data-notification-id="${notification?.id}"]`);
    await expect(item).toBeVisible();
    await expect(item).toContainText('Chưa đọc');
    await expect(item).toContainText(run.projectName);
    // From the notification straight to the first error line (also one action).
    await expect(item.getByRole('link', { name: /^Mở dòng lỗi đầu tiên/ })).toHaveAttribute(
      'href',
      `/executions/${run.executionId}?seq=${run.firstError.seq}`,
    );

    await expect(bellLocator(page)).toBeVisible();
    await expect.poll(async () => (await bellCount(page)) - (await unreadCount(api))).toBe(0);
    const unreadBefore = await unreadCount(api);

    await page.getByRole('button', { name: `Đánh dấu đã đọc: ${run.actionName} thất bại` }).click();
    await expect(item).toHaveAttribute('data-read', 'true');
    await expect(item).not.toContainText('Chưa đọc');
    await expect.poll(() => unreadCount(api, run.projectId)).toBe(0);
    const [after] = await notificationsOf(api, `executionId=${run.executionId}`);
    expect(after?.read).toBe(true);
    // The bell follows the server's count, which went down because of this notification.
    await expect.poll(async () => (await bellCount(page)) - (await unreadCount(api))).toBe(0);
    expect(await unreadCount(api)).toBeLessThan(unreadBefore + 1);
  });

  test('browser notifications with the permission denied: nothing is claimed as sent, the server keeps it in-app', async ({
    page,
  }) => {
    const api = (scope.api = await createSession(page));
    const projectName = `mfb-denied-${scope.suffix}`;
    const projectId = await scope.project(projectName, await scope.dir('denied'));
    scope.overrideProjectIds.push(projectId);
    const actionId = await createAction(
      api,
      projectId,
      `Fails ${scope.suffix}`,
      "console.error('Error: denied-case ' + process.argv.length); process.exit(2);",
    );

    // The browser will refuse the permission prompt (stub: the user clicks "Block").
    await stubNotification(page, { permission: 'default', next: 'denied' });
    const subscribed = notificationsSubscribed(page);
    await page.goto('/notifications');
    await subscribed;
    expect((await notifState(page)).requests, 'no prompt on page load').toBe(0);

    // Opt in for THIS project only (an override), so other specs keep their preferences.
    await pick(
      page,
      page.getByRole('combobox', { name: 'Project cần đặt thông báo riêng' }),
      projectName,
    );
    await page.getByRole('switch', { name: `Thông báo trình duyệt (${projectName})` }).click();
    await expect.poll(async () => (await notifState(page)).requests).toBe(1);
    const permission = page.locator('[data-permission="denied"]');
    await expect(permission).toContainText('Chưa gửi thông báo trình duyệt vì quyền bị từ chối');
    await expect
      .poll(
        async () =>
          await dataOf<{ browser: boolean; source: string }>(
            await api.get(`/api/v1/notification-preferences/${projectId}`),
          ),
      )
      .toMatchObject({ browser: true, source: 'project' });
    const config = await dataOf<{ requested: boolean }>(
      await api.get(`/api/v1/notifications/browser-config?projectId=${projectId}`),
    );
    expect(config.requested).toBe(true);

    // A failure while the page is open: the client tries to show it, is refused and reports it.
    const executionId = await runAction(api, actionId);
    scope.executionIds.push(executionId);
    await waitForState(api, executionId, ['failed']);
    await expect
      .poll(
        async () => (await notificationsOf(api, `executionId=${executionId}`))[0]?.browserDelivery,
        { timeout: 20_000 },
      )
      .toMatchObject({ requested: true, permission: 'denied', delivered: false });
    const [notification] = await notificationsOf(api, `executionId=${executionId}`);
    expect(notification?.deliveredVia, 'the server never claims a browser delivery').toBe('in-app');

    expect((await notifState(page)).shown, 'the browser showed nothing').toHaveLength(0);
    const item = page.locator(`[data-notification-id="${notification?.id}"]`);
    await expect(item).toContainText('Chưa gửi thông báo trình duyệt vì quyền bị từ chối');
    await expect(item).toContainText('Chỉ trong ứng dụng');
    await expect(item).not.toContainText('Đã hiện qua trình duyệt');
    await expect(page.getByText('Thông báo trình duyệt gần nhất chưa được gửi')).toBeVisible();
    // Still delivered in the app: the notification exists and is unread.
    await expect(item).toContainText('Chưa đọc');
  });
});

// ---------------------------------------------------------------------------------------------
// 2. Safe file editing on a real project directory
// ---------------------------------------------------------------------------------------------

test.describe('files (real server)', () => {
  let scope: Scope;
  let root: string;
  let projectId: string;
  let projectName: string;

  test.beforeEach(async ({ page }) => {
    scope = new Scope();
    scope.api = await createSession(page);
    root = await scope.dir('files');
    projectName = `mfb-files-${scope.suffix}`;
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'README.md'), '# Alpha\n\nTODO: write docs\n');
    await writeFile(join(root, 'src', 'index.ts'), 'export const answer = 42;\n');
    projectId = await scope.project(projectName, root);
  });
  test.afterEach(async () => {
    await scope.dispose();
  });

  test('editing in the UI changes the file on disk and keeps a recovery copy; restoring it needs a confirmation', async ({
    page,
  }) => {
    const api = scope.api as Api;
    await openFiles(page, projectId);
    await fileEntry(page, 'README.md').click();
    const box = editorBox(page, 'README.md');
    await expect(box).toHaveValue('# Alpha\n\nTODO: write docs\n');

    await box.fill('# Alpha\n\nDONE: docs written\n');
    await expect(page.getByText('Có thay đổi chưa lưu')).toBeVisible();
    await box.press('Control+s');
    await expect(
      page.getByRole('status').filter({ hasText: 'Đã lưu. Bản cũ được sao lưu' }),
    ).toBeVisible();
    expect(await readFile(join(root, 'README.md'), 'utf8')).toBe('# Alpha\n\nDONE: docs written\n');

    const backupsUrl = `/api/v1/projects/${projectId}/files/backups?path=README.md`;
    const first = await dataOf<{ backups: Array<{ id: string; size: number; reason: string }> }>(
      await api.get(backupsUrl),
    );
    expect(first.backups).toHaveLength(1);
    expect(first.backups[0]).toMatchObject({
      reason: 'write',
      size: Buffer.byteLength('# Alpha\n\nTODO: write docs\n'),
    });
    const backupList = page.getByRole('list', { name: 'Bản sao phục hồi' });
    await expect(backupList.getByRole('listitem')).toHaveCount(1);

    // Saving the same content writes nothing and creates no new copy.
    await box.fill('# Alpha\n\nDONE: docs written\n');
    await expect(page.getByRole('button', { name: 'Lưu' })).toBeDisabled();

    // Restore the old version: the confirmation says what happens; cancelling changes nothing.
    await page.getByRole('button', { name: /^Khôi phục bản sao lúc/ }).click();
    await expect(popconfirm(page)).toContainText('được sao lưu rồi bị thay bằng bản này');
    await popconfirm(page).getByRole('button', { name: 'Hủy' }).click();
    expect(await readFile(join(root, 'README.md'), 'utf8')).toBe('# Alpha\n\nDONE: docs written\n');
    await page.getByRole('button', { name: /^Khôi phục bản sao lúc/ }).click();
    await popconfirm(page).getByRole('button', { name: 'Khôi phục', exact: true }).click();
    await expect(box).toHaveValue('# Alpha\n\nTODO: write docs\n');
    expect(await readFile(join(root, 'README.md'), 'utf8')).toBe('# Alpha\n\nTODO: write docs\n');
    // The version that was replaced by the restore is itself recoverable.
    const second = await dataOf<{ backups: Array<{ reason: string }> }>(await api.get(backupsUrl));
    expect(second.backups).toHaveLength(2);
    expect(second.backups.map((backup) => backup.reason)).toContain('restore');
    await expect(backupList.getByRole('listitem')).toHaveCount(2);
  });

  test('a file changed outside the portal shows the conflict dialog; overwriting needs a tick and keeps the other version', async ({
    page,
  }) => {
    const api = scope.api as Api;
    await openFiles(page, projectId);
    await fileEntry(page, 'README.md').click();
    const box = editorBox(page, 'README.md');
    await expect(box).toHaveValue('# Alpha\n\nTODO: write docs\n');
    await box.fill('# Alpha (mine)\n');

    const external = '# Alpha (changed by another tool, longer than before)\n';
    await writeFile(join(root, 'README.md'), external);
    await page.getByRole('button', { name: 'Lưu' }).click();

    const dialog = page.getByRole('dialog', { name: 'Xung đột phiên bản file' });
    await expect(dialog).toContainText('File đã đổi trên đĩa');
    await expect(dialog).toContainText('Chưa ghi gì');
    expect(await readFile(join(root, 'README.md'), 'utf8')).toBe(external);

    await dialog.getByRole('button', { name: 'Xem bản trên đĩa' }).click();
    await expect(dialog.getByLabel('Nội dung bản trên đĩa')).toContainText(
      'changed by another tool',
    );

    const confirm = dialog.getByRole('button', { name: 'Xác nhận ghi đè' });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('checkbox').check();
    await confirm.click();
    await expect(dialog).toBeHidden();
    expect(await readFile(join(root, 'README.md'), 'utf8')).toBe('# Alpha (mine)\n');

    // The version that was on disk is recoverable from the copies.
    const { backups } = await dataOf<{
      backups: Array<{ id: string; size: number }>;
    }>(await api.get(`/api/v1/projects/${projectId}/files/backups?path=README.md`));
    const kept = backups.find((backup) => backup.size === Buffer.byteLength(external));
    expect(kept, 'a copy of the externally changed version').toBeDefined();
    const current = await dataOf<{ etag: string }>(
      await api.get(`/api/v1/projects/${projectId}/files/content?path=README.md`),
    );
    await dataOf(
      await api.post(`/api/v1/projects/${projectId}/files/backups/restore`, {
        data: { path: 'README.md', backupId: kept?.id, etag: current.etag },
      }),
    );
    expect(await readFile(join(root, 'README.md'), 'utf8')).toBe(external);
  });

  test('traversal, symlinks leaving the project and .git are refused; the UI explains why and nothing outside is touched', async ({
    page,
  }) => {
    const api = scope.api as Api;
    const outside = await scope.dir('outside');
    const secretText = `OUTSIDE-SECRET-${scope.suffix}`;
    await writeFile(join(outside, 'secret.txt'), secretText);
    await symlink(outside, join(root, 'link-out'));
    await symlink(join(outside, 'secret.txt'), join(root, 'link-file'));
    await mkdir(join(root, '.git'));
    await writeFile(join(root, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n');

    // API: every route refuses the escape (and says so with a domain code).
    const base = `/api/v1/projects/${projectId}/files`;
    const read = async (path: string) =>
      failureOf(await api.get(`${base}/content?path=${encodeURIComponent(path)}`));
    for (const path of ['link-out/secret.txt', 'link-file']) {
      const refused = await read(path);
      expect(refused.status, path).toBe(403);
      expect(refused.code, path).toBe('PATH_NOT_ALLOWED');
      expect(refused.text, path).not.toContain(secretText);
    }
    expect(await failureOf(await api.get(`${base}?path=link-out`))).toMatchObject({ status: 403 });
    for (const path of ['../outside.txt', join(outside, 'secret.txt'), 'src/../../x']) {
      expect(await read(path), path).toMatchObject({
        status: 403,
        code: 'PATH_NOT_ALLOWED',
        errorCode: 'INVALID_PATH',
      });
    }
    for (const path of ['link-out/evil.txt', 'link-file']) {
      const refused = await failureOf(
        await api.put(`${base}/content`, { data: { path, content: 'pwned', etag: null } }),
      );
      expect(refused.status, path).toBe(403);
      expect(refused.code, path).toBe('PATH_NOT_ALLOWED');
    }
    const gitWrite = await failureOf(
      await api.put(`${base}/content`, {
        data: { path: '.git/config', content: 'x', etag: null },
      }),
    );
    expect(gitWrite.status).toBe(403);
    expect(await readFile(join(outside, 'secret.txt'), 'utf8')).toBe(secretText);
    await expect(readFile(join(outside, 'evil.txt'), 'utf8')).rejects.toThrow();
    expect(await readFile(join(root, '.git', 'config'), 'utf8')).toContain(
      'repositoryformatversion',
    );

    // Search never follows the link either.
    const found = await dataOf<{ matches: Array<{ path: string }> }>(
      await api.get(`${base}/search?query=secret&mode=name`),
    );
    expect(found.matches.map((match) => match.path)).not.toContain('link-out/secret.txt');

    // UI: the escaping links are listed, blocked and explained; their target is never read.
    await openFiles(page, projectId);
    const listing = page.getByRole('list', { name: /^Nội dung / });
    for (const name of ['link-out', 'link-file']) {
      const entry = listing.locator('[data-entry-kind="symlink"]').filter({ hasText: name });
      await expect(entry).toContainText('Symlink trỏ ra ngoài project nên bị chặn');
      await expect(entry.getByRole('button')).toHaveCount(0);
    }
    await expect(page.locator('body')).not.toContainText(secretText);

    // A new file under the link: the server refuses it, the editor says the path is blocked.
    await page.getByRole('textbox', { name: /Tạo file mới trong/ }).fill('link-out/evil.txt');
    await page.getByRole('button', { name: 'Tạo', exact: true }).click();
    await editorBox(page, 'link-out/evil.txt').fill('pwned');
    await page.getByRole('button', { name: 'Lưu' }).click();
    const blocked = page.getByRole('alert').filter({ hasText: 'Đường dẫn bị chặn' });
    await expect(blocked).toBeVisible();
    await expect(blocked).toContainText('symlink thoát project');
    await expect(readFile(join(outside, 'evil.txt'), 'utf8')).rejects.toThrow();

    // A traversal path is refused in the UI before any request.
    await page.getByRole('textbox', { name: /Tạo file mới trong/ }).fill('../secret.txt');
    await page.getByRole('button', { name: 'Tạo', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'không được chứa' })).toBeVisible();

    // .git: listed and readable, never writable.
    await fileEntry(page, '.git/').click();
    // The refused new file is still in the editor as an unsaved draft: leaving it asks first.
    await page
      .getByRole('dialog', { name: 'Bỏ thay đổi chưa lưu?' })
      .getByRole('button', { name: /Bỏ thay đổi và tiếp tục/ })
      .click();
    await fileEntry(page, 'config').click();
    await expect(page.getByText('.git chỉ đọc', { exact: true })).toBeVisible();
    await expect(editorBox(page, '.git/config')).toHaveAttribute('readonly', '');
    await expect(page.getByRole('button', { name: 'Lưu' })).toBeDisabled();
    expect(await readFile(join(root, '.git', 'config'), 'utf8')).toContain(
      'repositoryformatversion',
    );
  });

  test('an external editor that is not configured or cannot run is reported as unavailable, never replaced', async ({
    page,
  }) => {
    const api = scope.api as Api;
    const editorName = `ghost-${scope.suffix}`;
    const created = await dataOf<{ id: string }>(
      await api.post('/api/v1/editors/config', {
        data: {
          name: editorName,
          executable: `/nonexistent/dwp-editor-${scope.suffix}`,
          argsTemplate: ['{file}'],
        },
      }),
      201,
    );
    scope.editorIds.push(created.id);

    const listed = await dataOf<
      Array<{ id: string; available: boolean; unavailableReason: string | null }>
    >(await api.get('/api/v1/editors'));
    const mine = listed.find((editor) => editor.id === created.id);
    expect(mine?.available).toBe(false);
    // `/editors` words the reason itself (the open-in-editor 409 carries the code instead).
    expect(mine?.unavailableReason).toContain(`/nonexistent/dwp-editor-${scope.suffix}`);

    await openFiles(page, projectId);
    await fileEntry(page, 'README.md').click();
    const group = page.getByRole('group', { name: 'Mở trong editor ngoài' });
    const status = group.getByRole('list', { name: 'Trạng thái editor ngoài' });
    const row = status.locator('li').filter({ hasText: editorName });
    await expect(row).toHaveAttribute('data-editor-available', 'false');
    await expect(row).toContainText('Không khả dụng:');
    await expect(row).toContainText(`/nonexistent/dwp-editor-${scope.suffix}`);
    if (!listed.some((editor) => editor.available)) {
      await expect(group.getByRole('button', { name: 'Mở trong editor' })).toBeDisabled();
    }

    // Asking for it anyway (or for an editor that was never configured) is a 409 with the reason;
    // no process is started and no other editor takes over.
    const unavailable = await failureOf(
      await api.post(`/api/v1/projects/${projectId}/files/open-in-editor`, {
        data: { path: 'README.md', editorId: created.id },
      }),
    );
    expect(unavailable).toMatchObject({
      status: 409,
      code: 'CONFLICT',
      errorCode: 'EDITOR_UNAVAILABLE',
    });
    expect(unavailable.text).toContain('executable_not_found');
    expect(unavailable.text).not.toContain('"pid"');
    const unknown = await failureOf(
      await api.post(`/api/v1/projects/${projectId}/files/open-in-editor`, {
        data: { path: 'README.md', editorId: `no-such-editor-${scope.suffix}` },
      }),
    );
    expect(unknown).toMatchObject({ status: 409, errorCode: 'EDITOR_UNAVAILABLE' });
    expect(unknown.text).toContain('not_configured');
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Secret-free export (SC-009) and invalid snapshots (nothing changes)
// ---------------------------------------------------------------------------------------------

test.describe('export and snapshot validation (real server)', () => {
  let scope: Scope;
  let secret: string;
  let projectId: string;
  let profileId: string;
  let secretKey: string;

  test.beforeEach(async ({ page }) => {
    scope = new Scope();
    scope.api = await createSession(page);
    secret = `s3cret-${scope.suffix}-VALUE`;
    secretKey = `MFB_SECRET_${scope.suffix.toUpperCase()}`;
    projectId = await scope.project(`mfb-export-${scope.suffix}`, await scope.dir('export'));
    const actionId = await createAction(
      scope.api,
      projectId,
      `Deploy ${scope.suffix}`,
      "console.log('deploy')",
    );
    profileId = await createEnvProfile(scope.api, `mfb-env-${scope.suffix}`, [
      { key: 'MFB_PLAIN', value: `plain-${scope.suffix}` },
      { key: secretKey, value: secret, secret: true },
    ]);
    scope.envProfileIds.push(profileId);
    await dataOf(
      await scope.api.put(`/api/v1/actions/${actionId}/env-profile`, { data: { profileId } }),
    );
  });
  test.afterEach(async () => {
    await scope.dispose();
  });

  test('the default export (API and the UI download) contains no secret value; including secrets needs a confirmation (SC-009)', async ({
    page,
  }) => {
    const api = scope.api as Api;

    // API: default export.
    const response = await api.get('/api/v1/config/export');
    const text = await response.text();
    expect(response.status()).toBe(200);
    expect(text, 'default API export').not.toContain(secret);
    const snapshot = (JSON.parse(text) as { data: Snapshot }).data;
    expect(snapshot.secrets).toBe('none');
    const row = (snapshot.data['env_variables'] ?? []).find((entry) => entry['key'] === secretKey);
    expect(row, 'the secret variable is listed without its value').toMatchObject({
      is_secret: 1,
      value: null,
    });
    expect(
      (snapshot.data['env_variables'] ?? []).find((entry) => entry['key'] === 'MFB_PLAIN'),
    ).toBeDefined();

    // API: asking for the secrets needs an explicit confirmation.
    for (const query of ['includeSecrets=true', 'includeSecrets=true&confirm=false']) {
      const refused = await failureOf(await api.get(`/api/v1/config/export?${query}`));
      expect(refused, query).toMatchObject({
        status: 412,
        code: 'CONFIRMATION_REQUIRED',
        errorCode: 'CONFIRMATION_REQUIRED',
      });
      expect(refused.text, query).not.toContain(secret);
    }

    // UI: the default download.
    await page.goto('/settings/backup');
    await expect(page.getByText(/Mặc định không có giá trị secret/)).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Xuất cấu hình (không secret)' }).click(),
    ]);
    const exported = await readFile(await download.path(), 'utf8');
    expect(exported, 'default UI download').not.toContain(secret);
    expect(download.suggestedFilename()).not.toContain('CO-SECRET');
    const parsed = JSON.parse(exported) as Snapshot;
    expect(parsed.secrets).toBe('none');
    expect(parsed.format).toBe('dwp-config-snapshot');
    expect(
      (parsed.data['env_variables'] ?? []).find((entry) => entry['key'] === secretKey),
    ).toMatchObject({ is_secret: 1, value: null });
    expect(parsed.data['projects']?.some((entry) => entry['id'] === projectId)).toBe(true);
    await expect(
      page.getByRole('status').filter({ hasText: 'Tệp không chứa giá trị secret' }),
    ).toBeVisible();
    await expectNoSecretInPage(page, secret);

    // A backup written by the portal is secret-free as well (stored file, listed and downloadable).
    await page.getByRole('button', { name: 'Tạo bản sao lưu (không secret)' }).click();
    const created = page.getByRole('status').filter({ hasText: /^Đã tạo backup-/ });
    await expect(created).toBeVisible();
    const backupName = /backup-[^\s]+\.json/.exec((await created.textContent()) ?? '')?.[0] ?? '';
    expect(backupName).not.toBe('');
    const stored = await api.get(`/api/v1/config/backups/${backupName}`);
    expect(await stored.text(), 'portal backup file').not.toContain(secret);
    expect((await listBackupFiles(api)).find((entry) => entry.name === backupName)?.kind).toBe(
      'backup',
    );
    await expectNoSecretInPage(page, secret);

    // Opting in: UI needs the tick; the file then (and only then) carries the value.
    await page.getByRole('checkbox', { name: /Kèm giá trị secret/ }).check();
    const withSecrets = page.getByRole('button', { name: 'Xuất kèm secret' });
    await expect(withSecrets).toBeDisabled();
    await page.getByRole('checkbox', { name: /Tôi hiểu tệp chứa secret thật/ }).check();
    const [secretDownload] = await Promise.all([
      page.waitForEvent('download'),
      withSecrets.click(),
    ]);
    expect(secretDownload.suggestedFilename()).toContain('CO-SECRET');
    expect(await readFile(await secretDownload.path(), 'utf8')).toContain(secret);
    await expect(page.locator('body')).not.toContainText(secret);

    const confirmed = await api.get('/api/v1/config/export?includeSecrets=true&confirm=true');
    expect(confirmed.headers()['cache-control']).toContain('no-store');
    expect(await confirmed.text()).toContain(secret);
    // Nothing leaked into what the default export returns afterwards.
    expect(await (await api.get('/api/v1/config/export')).text()).not.toContain(secret);
  });

  test('damaged or unknown-version snapshots are rejected by validate, preview and restore without exposing their values', async ({
    page,
  }) => {
    const api = scope.api as Api;
    const base = await exportSnapshot(api);
    const tamperName = `TAMPER-${scope.suffix}`;
    const leak = `leaked-secret-${scope.suffix}`;

    const edited = structuredClone(base);
    const project = edited.data['projects']?.find((entry) => entry['id'] === projectId);
    expect(project).toBeDefined();
    (project as Record<string, unknown>)['name'] = tamperName;
    const variable = edited.data['env_variables']?.find((entry) => entry['key'] === secretKey);
    expect(variable).toBeDefined();
    (variable as Record<string, unknown>)['value'] = leak;
    const unknownVersion = { ...structuredClone(base), schemaVersion: 999 };
    const notASnapshot = { ...structuredClone(base), format: `something-else-${scope.suffix}` };

    const cases: Array<{
      label: string;
      snapshot: unknown;
      expected: RegExp;
      forbidden: string[];
    }> = [
      {
        label: 'content changed after the export (checksum)',
        snapshot: edited,
        expected: /checksum does not match|secret has a value/i,
        forbidden: [tamperName, leak],
      },
      {
        label: 'schemaVersion from the future',
        snapshot: unknownVersion,
        expected: /Schema version 999 is not supported/,
        forbidden: [],
      },
      {
        label: 'not a portal snapshot',
        snapshot: notASnapshot,
        expected: /not a portal configuration snapshot/i,
        forbidden: [`something-else-${scope.suffix}`],
      },
    ];

    for (const entry of cases) {
      const response = await api.post('/api/v1/config/validate', {
        data: { snapshot: entry.snapshot },
      });
      const text = await response.text();
      expect(response.status(), entry.label).toBe(200);
      const report = (JSON.parse(text) as { data: { valid: boolean; errors: string[] } }).data;
      expect(report.valid, entry.label).toBe(false);
      expect(report.errors.join('\n'), entry.label).toMatch(entry.expected);
      for (const value of entry.forbidden)
        expect(text, `${entry.label}: ${value}`).not.toContain(value);

      // Preview and restore refuse it too (422), without a token being usable and without values.
      for (const path of ['/api/v1/config/restore/preview', '/api/v1/config/restore']) {
        const refused = await failureOf(
          await api.post(path, {
            data: {
              snapshot: entry.snapshot,
              ...(path.endsWith('restore') ? { token: 'not-a-token' } : {}),
            },
          }),
        );
        // Preview judges the snapshot (422); restore judges the token first (412). Either way: refused.
        expect(refused, `${entry.label} ${path}`).toMatchObject(
          path.endsWith('preview')
            ? { status: 422, errorCode: 'SNAPSHOT_INVALID' }
            : { status: 412, errorCode: 'CONFIRMATION_INVALID' },
        );
        for (const value of entry.forbidden) expect(refused.text).not.toContain(value);
      }
    }
    // Nothing changed.
    const unchanged = await dataOf<{ name: string }>(
      await api.get(`/api/v1/projects/${projectId}`),
    );
    expect(unchanged.name).toBe(`mfb-export-${scope.suffix}`);

    // UI: the same file through Settings -> Backup: errors without values, and no way to restore.
    await page.goto('/settings/backup');
    const input = page.getByLabel('Tệp snapshot (.json)');
    await input.setInputFiles({
      name: 'bad.json',
      mimeType: 'application/json',
      buffer: Buffer.from(`{"data": {"API_TOKEN": "${leak}" `),
    });
    await expect(
      page.getByRole('alert').filter({ hasText: 'Tệp không phải JSON hợp lệ.' }),
    ).toBeVisible();
    await expect(page.locator('body')).not.toContainText(leak);

    await input.setInputFiles({
      name: 'tampered.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(edited)),
    });
    const report = page.locator('[data-report-valid="false"]');
    await expect(report).toContainText('Snapshot không dùng được');
    await expect(report.getByRole('list', { name: 'Lỗi của snapshot' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xem trước khôi phục' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Khôi phục cấu hình' })).toHaveCount(0);
    await expectNoSecretInPage(page, leak);
    await expectNoSecretInPage(page, tamperName);

    await input.setInputFiles({
      name: 'future.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(unknownVersion)),
    });
    await expect(
      page.locator('[data-report-valid="false"]').getByRole('list', { name: 'Lỗi của snapshot' }),
    ).toContainText('Schema version 999 is not supported');
    await expect(page.getByRole('button', { name: 'Xem trước khôi phục' })).toHaveCount(0);
  });

  test('a confirmation token only works for the snapshot it was issued for', async () => {
    const api = scope.api as Api;
    const first = await exportSnapshot(api);
    const preview = await dataOf<{ token: string; checksum: string }>(
      await api.post('/api/v1/config/restore/preview', { data: { snapshot: first } }),
    );
    expect(preview.checksum).toBe(first.checksum);

    // A different (but valid) snapshot: one more project exists by now.
    const extra = await scope.project(`mfb-extra-${scope.suffix}`, await scope.dir('extra'));
    const second = await exportSnapshot(api);
    expect(second.checksum).not.toBe(first.checksum);
    const refused = await failureOf(
      await api.post('/api/v1/config/restore', {
        data: { snapshot: second, token: preview.token },
      }),
    );
    expect(refused).toMatchObject({
      status: 412,
      code: 'CONFIRMATION_REQUIRED',
      errorCode: 'CONFIRMATION_INVALID',
    });
    expect(refused.text).toContain('mismatch');
    const missing = await api.post('/api/v1/config/restore', { data: { snapshot: second } });
    expect(missing.status()).toBe(400);
    // Both attempts changed nothing.
    expect((await api.get(`/api/v1/projects/${extra}`)).status()).toBe(200);
    expect(await exportSnapshot(api).then((snapshot) => snapshot.checksum)).toBe(second.checksum);
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Confirmed replacement restore. Replaces the GLOBAL configuration of the shared e2e database,
//    so it is serial, last, short, and puts the pre-test state back when a test dies midway.
// ---------------------------------------------------------------------------------------------

test.describe('backup and restore (real server)', () => {
  test.describe.configure({ mode: 'serial' });

  let scope: Scope;
  /** Baselines whose restore has not completed yet: restored again in afterAll when a test failed. */
  const pendingBaselines: Snapshot[] = [];

  test.beforeEach(async ({ page }) => {
    scope = new Scope();
    scope.api = await createSession(page);
  });
  test.afterEach(async () => {
    await scope.dispose();
  });
  test.afterAll(async ({ playwright }) => {
    const baseline = pendingBaselines.shift();
    pendingBaselines.length = 0;
    if (!baseline) return;
    const baseURL = test.info().project.use.baseURL;
    const context = await playwright.request.newContext(baseURL ? { baseURL } : {});
    try {
      await context.post('/api/v1/session');
      const preview = await dataOf<{ token: string }>(
        await context.post('/api/v1/config/restore/preview', { data: { snapshot: baseline } }),
      );
      await context.post('/api/v1/config/restore', {
        data: { snapshot: baseline, token: preview.token, acknowledgeActiveRuns: true },
      });
    } finally {
      await context.dispose();
    }
  });

  async function importInUi(page: Page, snapshot: Snapshot, name: string): Promise<void> {
    await page.goto('/settings/backup');
    await page.getByLabel('Tệp snapshot (.json)').setInputFiles({
      name,
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(snapshot)),
    });
    await expect(page.locator('[data-report-valid="true"]')).toContainText('Snapshot hợp lệ');
    await page.getByRole('button', { name: 'Xem trước khôi phục' }).click();
    await expect(page.getByRole('table', { name: 'Thay đổi số dòng theo bảng' })).toBeVisible();
  }

  /** Delta shown by the preview for one table: "+n" / "-n" / 0 when unchanged and not listed. */
  async function previewDelta(page: Page, table: string): Promise<number> {
    const row = page
      .getByRole('table', { name: 'Thay đổi số dòng theo bảng' })
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: table, exact: true }) });
    if ((await row.count()) === 0) return 0;
    const text = (await row.locator('td').last().textContent()) ?? '';
    return Number(/\(([+-]?\d+)\)/.exec(text)?.[1] ?? 0);
  }

  test('restoring an older snapshot brings the configuration back exactly, keeps a pre-restore copy and leaves project files alone', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const api = scope.api as Api;
    const { suffix } = scope;
    const secret1 = `s3cret-${suffix}-KEEP`;
    const secret2 = `s3cret-${suffix}-NEWER`;

    // State at export time: project P1 (+ a file on disk), its action, an env profile with a
    // secret, and an application profile.
    const dir1 = await scope.dir('restore-1');
    await writeFile(join(dir1, 'keep.txt'), `on disk ${suffix}\n`);
    const p1Name = `mfb-restore-one-${suffix}`;
    const p1 = await scope.project(p1Name, dir1);
    const a1 = await createAction(api, p1, `Action one ${suffix}`, "console.log('one')");
    const e1 = await createEnvProfile(api, `mfb-env-one-${suffix}`, [
      { key: 'KEEP_PLAIN', value: 'plain-one' },
      { key: 'KEEP_SECRET', value: secret1, secret: true },
    ]);
    scope.envProfileIds.push(e1);
    const prof1 = await dataOf<{ id: string }>(
      await api.post('/api/v1/profiles', { data: { name: `mfb-prof-one-${suffix}` } }),
      201,
    );
    scope.appProfileIds.push(prof1.id);

    const baseline = await exportSnapshot(api);
    expect(baseline.secrets).toBe('none');
    pendingBaselines.push(baseline);

    // The database moves on after the export: new project/action/profile/secret, and P1 renamed.
    const dir2 = await scope.dir('restore-2');
    await writeFile(join(dir2, 'newer.txt'), `newer ${suffix}\n`);
    const p2Name = `mfb-restore-two-${suffix}`;
    const p2 = await scope.project(p2Name, dir2);
    const a2 = await createAction(api, p2, `Action two ${suffix}`, "console.log('two')");
    const e2 = await createEnvProfile(api, `mfb-env-two-${suffix}`, [
      { key: 'NEWER_SECRET', value: secret2, secret: true },
    ]);
    scope.envProfileIds.push(e2);
    const prof2 = await dataOf<{ id: string }>(
      await api.post('/api/v1/profiles', { data: { name: `mfb-prof-two-${suffix}` } }),
      201,
    );
    scope.appProfileIds.push(prof2.id);
    await dataOf(
      await api.patch(`/api/v1/projects/${p1}`, { data: { name: `renamed-${p1Name}` } }),
    );
    expect((await dataOf<{ name: string }>(await api.get(`/api/v1/projects/${p1}`))).name).toBe(
      `renamed-${p1Name}`,
    );
    const backupsBefore = await listBackupFiles(api);

    // UI: import the old snapshot, read the consequences, confirm, restore.
    await importInUi(page, baseline, 'baseline.json');
    const preview = page.getByLabel('Xem trước khôi phục', { exact: true }).last();
    await expect(preview).toBeVisible();
    // Fewer rows after the restore: the project, action, env profile and app profile created later.
    expect(await previewDelta(page, 'projects')).toBeLessThanOrEqual(-1);
    expect(await previewDelta(page, 'actions')).toBeLessThanOrEqual(-1);
    expect(await previewDelta(page, 'env_profiles')).toBeLessThanOrEqual(-1);
    expect(await previewDelta(page, 'app_profiles')).toBeLessThanOrEqual(-1);
    // The consequences are the server's own sentences, shown as they are.
    const consequences = page.getByRole('list', { name: 'Hậu quả của khôi phục' });
    await expect(consequences).toContainText('All current configuration will be replaced');
    await expect(consequences).toContainText('never merged');
    await expect(consequences).toContainText('project files on disk are not touched');
    const secretLines = page.getByRole('list', { name: 'Secret khi khôi phục' });
    await expect(secretLines).toContainText('giá trị secret hiện có được giữ lại');
    await expect(secretLines).toContainText('MẤT sau khi khôi phục');
    await expectNoSecretInPage(page, secret1);
    await expectNoSecretInPage(page, secret2);

    const restore = page.getByRole('button', { name: 'Khôi phục cấu hình' });
    await expect(restore).toBeDisabled();
    await page.getByRole('checkbox', { name: /sẽ bị thay thế hoàn toàn/ }).check();
    // Other specs can have runs in flight: then the second acknowledgement is required too.
    const runsAck = page.getByRole('checkbox', {
      name: /execution\/workflow run đang chạy sẽ bị ảnh hưởng/,
    });
    if ((await runsAck.count()) > 0) await runsAck.check();
    await expect(restore).toBeEnabled();
    await restore.click();

    const done = page.getByRole('status').filter({ hasText: 'Đã khôi phục cấu hình' });
    await expect(done).toBeVisible();
    pendingBaselines.length = 0; // restored: nothing left to put back
    const preRestore = /pre-restore-[^\s]+\.json/.exec((await done.textContent()) ?? '')?.[0] ?? '';
    expect(preRestore).not.toBe('');
    await expect(page.getByRole('list', { name: 'Danh sách bản sao lưu' })).toContainText(
      preRestore,
    );
    await expectNoSecretInPage(page, secret1);
    await expectNoSecretInPage(page, secret2);

    // API: the pre-restore copy exists, is listed as such, and holds the replaced state.
    const backupsAfter = await listBackupFiles(api);
    expect(backupsAfter.find((entry) => entry.name === preRestore)).toMatchObject({
      kind: 'pre-restore',
    });
    expect(backupsBefore.some((entry) => entry.name === preRestore)).toBe(false);
    const preText = await (await api.get(`/api/v1/config/backups/${preRestore}`)).text();
    expect(preText).toContain(p2Name);
    expect(preText, 'pre-restore keeps secrets encrypted, never in clear').not.toContain(secret1);
    expect(preText).not.toContain(secret2);

    // The configuration is back to what it was at export time (compared through the API).
    expect((await dataOf<{ name: string }>(await api.get(`/api/v1/projects/${p1}`))).name).toBe(
      p1Name,
    );
    expect((await api.get(`/api/v1/projects/${p2}`)).status()).toBe(404);
    const actionsOfP1 = await dataOf<Array<{ id: string; name: string }>>(
      await api.get(`/api/v1/projects/${p1}/actions`),
    );
    expect(actionsOfP1.map((action) => action.id)).toEqual([a1]);
    expect((await api.get(`/api/v1/projects/${p2}/actions`)).status()).toBe(404);
    expect((await api.get(`/api/v1/actions/${a2}/env-profile`)).status()).toBe(404);
    const profiles = await dataOf<Array<{ id: string }>>(await api.get('/api/v1/env-profiles'));
    expect(profiles.some((profile) => profile.id === e1)).toBe(true);
    expect(profiles.some((profile) => profile.id === e2)).toBe(false);
    const appProfiles = await dataOf<{ profiles: Array<{ id: string }> }>(
      await api.get('/api/v1/profiles'),
    );
    expect(appProfiles.profiles.some((profile) => profile.id === prof1.id)).toBe(true);
    expect(appProfiles.profiles.some((profile) => profile.id === prof2.id)).toBe(false);
    // A re-export now equals the baseline snapshot in every table that holds my data.
    const restored = await exportSnapshot(api);
    for (const table of ['projects', 'actions', 'env_profiles', 'env_variables', 'app_profiles']) {
      const mine = (rows: Snapshot['data']) =>
        JSON.stringify((rows[table] ?? []).filter((row) => JSON.stringify(row).includes(suffix)));
      expect(mine(restored.data), table).toBe(mine(baseline.data));
    }
    // The secret that existed at export time survived (the snapshot carried no value, the current
    // one is retained); the secret created later is gone with its profile.
    const withSecrets = await (
      await api.get('/api/v1/config/export?includeSecrets=true&confirm=true')
    ).text();
    expect(withSecrets).toContain(secret1);
    expect(withSecrets).not.toContain(secret2);

    // Files of the projects are not part of a restore: both directories are untouched.
    expect(await readFile(join(dir1, 'keep.txt'), 'utf8')).toBe(`on disk ${suffix}\n`);
    expect(await readFile(join(dir2, 'newer.txt'), 'utf8')).toBe(`newer ${suffix}\n`);
  });

  test('a restore while an execution is running is refused until the second, explicit acknowledgement', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const api = scope.api as Api;
    const { suffix } = scope;
    const dir = await scope.dir('restore-runs');
    const projectName = `mfb-runs-${suffix}`;
    const projectId = await scope.project(projectName, dir);
    const actionId = await createAction(api, projectId, `Long ${suffix}`, LONG_RUNNING);

    const baseline = await exportSnapshot(api);
    pendingBaselines.push(baseline);
    const later = await scope.project(`mfb-runs-later-${suffix}`, await scope.dir('restore-later'));

    const executionId = await runAction(api, actionId);
    scope.executionIds.push(executionId);
    await waitForState(api, executionId, ['running']);

    // API: the preview announces it, the restore without the acknowledgement is a 409 and changes nothing.
    const preview = await dataOf<{
      token: string;
      requiresActiveRunsAcknowledgement: boolean;
      activeRuns: { executions: number };
    }>(await api.post('/api/v1/config/restore/preview', { data: { snapshot: baseline } }));
    expect(preview.requiresActiveRunsAcknowledgement).toBe(true);
    expect(preview.activeRuns.executions).toBeGreaterThanOrEqual(1);
    const refused = await failureOf(
      await api.post('/api/v1/config/restore', {
        data: { snapshot: baseline, token: preview.token },
      }),
    );
    expect(refused).toMatchObject({ status: 409, code: 'CONFLICT', errorCode: 'ACTIVE_RUNS' });
    expect((await api.get(`/api/v1/projects/${later}`)).status()).toBe(200);
    expect(await executionState(api, executionId)).toBe('running');

    // UI: the warning names the running work and the restore button needs both ticks.
    await importInUi(page, baseline, 'baseline-runs.json');
    await expect(page.getByText('Đang có tiến trình chạy')).toBeVisible();
    await expect(page.getByText(/execution và \d+ workflow run đang hoạt động/)).toBeVisible();
    const restore = page.getByRole('button', { name: 'Khôi phục cấu hình' });
    await page.getByRole('checkbox', { name: /sẽ bị thay thế hoàn toàn/ }).check();
    await expect(restore).toBeDisabled();
    await expect(
      page.getByText('Tick xác nhận có execution/workflow run đang hoạt động.'),
    ).toBeVisible();
    await page
      .getByRole('checkbox', { name: /execution\/workflow run đang chạy sẽ bị ảnh hưởng/ })
      .check();
    await expect(restore).toBeEnabled();
    await restore.click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Đã khôi phục cấu hình' }),
    ).toBeVisible();
    pendingBaselines.length = 0;

    // Configuration is back (the project created later is gone); the run itself is not a
    // configuration, so it keeps going until the test stops it.
    expect((await api.get(`/api/v1/projects/${later}`)).status()).toBe(404);
    expect((await api.get(`/api/v1/projects/${projectId}`)).status()).toBe(200);
    expect(await executionState(api, executionId)).toBe('running');
    await api.post(`/api/v1/executions/${executionId}/cancel`);
    await waitForState(api, executionId, ['cancelled']);
  });
});
