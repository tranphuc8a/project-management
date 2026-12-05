import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  EnvGitApi,
  envFixtures,
  makeGitFixture,
  patchFor,
  SECRET_PLAINTEXT,
} from './environments-git-support';
import { ReposApi } from './repos-support';
import {
  alpha,
  beta,
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  gamma,
  installMock,
  viewports,
} from './support';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function seeded() {
  const api = new ReposApi([structuredClone(alpha), structuredClone(beta), structuredClone(gamma)]);
  api.seedProfiles(envFixtures.base, envFixtures.staging, envFixtures.empty);
  api.actionProfiles.set('a-alpha-run', 'env-staging');
  // The repositories of the three projects' folders (independent records, same directories).
  api.addRepo({ id: 'r-alpha', name: 'alpha-web', path: alpha.path });
  api.addRepo(
    { id: 'r-beta', name: 'beta-api', path: beta.path },
    {
      ...makeGitFixture(),
      staged: [],
      unstaged: [],
      untracked: [],
      commits: [],
      branch: { name: 'main', upstream: null, ahead: 0, behind: 0 },
    },
  );
  // gamma's folder is registered but is not a Git repository on purpose.
  api.addRepo({ id: 'r-gamma', name: 'gamma-notes', path: gamma.path, isGit: false });
  return api;
}

const envCalls = (api: EnvGitApi, method: string, pattern: RegExp) => api.calls(method, pattern);
const executeCalls = (api: EnvGitApi) =>
  api.calls('POST', /^\/repos\/r-alpha\/git\/operations\/execute$/);
const describeCalls = (api: EnvGitApi) =>
  api.calls('POST', /^\/repos\/r-alpha\/git\/operations\/describe$/);

async function openProfile(page: Page, name: string) {
  await page
    .getByRole('list', { name: 'Danh sách env profile' })
    .getByRole('button', { name: new RegExp(`^${name} `) })
    .click();
  await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
}

async function chooseOption(page: Page, selectId: string, option: string | RegExp) {
  await page.locator(selectId).click();
  // The visible list, not antd's hidden accessibility copy of the options.
  const matcher =
    typeof option === 'string'
      ? new RegExp(`^${option.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
      : option;
  await page
    .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')
    .filter({ hasText: matcher })
    .first()
    .click();
}

/** The repository view is mounted (status loaded): its tabs exist from here on. */
async function expectRepoLoaded(page: Page, repo = 'alpha-web') {
  await expect(page.locator('.dwp-repobar-name')).toHaveText(repo, { timeout: 30_000 });
  await expect(page.getByRole('tablist', { name: /^Git của / })).toBeVisible();
  // Every tab stays a real, visible tab reachable by keyboard (Conflicts only when there is something).
  for (const name of ['Thay đổi', 'Lịch sử', 'Nhánh', 'Stash', 'Nâng cao']) {
    await expect(page.getByRole('tab', { name, exact: true })).toBeVisible();
  }
}

/** A row of the Changes list (the select button of one file). */
const fileRow = (page: Page, path: string) =>
  page.locator('.dwp-cfile-select').filter({ hasText: path });

/** The sync drawer replaces the old "Đồng bộ" tab. */
async function openSync(page: Page) {
  await page.getByRole('button', { name: /^Đồng bộ/ }).click();
  await expect(page.getByRole('dialog', { name: 'Đồng bộ' })).toBeVisible();
}

/** Tabs that group sections (Nhánh: Nhánh | Remote | Tag; Nâng cao: Thao tác | Reflog | Nguy hiểm). */
async function openSection(page: Page, tabName: string, section: string) {
  await page.getByRole('tab', { name: tabName, exact: true }).click();
  await page
    .locator('.dwp-repo-sections label.ant-radio-button-wrapper')
    .filter({ hasText: new RegExp(`^${section}$`) })
    .click();
}

const toast = (page: Page, text: string | RegExp) =>
  page.locator('.ant-message').getByText(text).first();

async function openRepo(page: Page, repoId = 'r-alpha', repo = 'alpha-web') {
  await page.goto(`/repositories/${repoId}`);
  await expectRepoLoaded(page, repo);
}

// ---------------------------------------------------------------------------
// Environments
// ---------------------------------------------------------------------------

test.describe('environments screen (mocked API)', () => {
  test('lists profiles as an inheritance tree, creates a child, reports a name conflict', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/environments');

    const list = page.getByRole('list', { name: 'Danh sách env profile' });
    await expect(page.getByRole('heading', { level: 2, name: 'Profile (3)' })).toBeVisible();
    await expect(list.getByRole('button', { name: /staging/ })).toContainText('kế thừa từ base');
    await expect(list.getByRole('button', { name: /^base/ })).toContainText('1 profile con');
    await expect(page.getByText('Chọn một profile', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Tạo profile' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Tạo profile' });
    await dialog.locator('#name').fill('base');
    await dialog.getByRole('button', { name: 'Tạo profile' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Tên profile đã tồn tại');

    await dialog.locator('#name').fill('qa');
    await chooseOption(page, '#parentId', 'staging');
    await dialog.getByRole('button', { name: 'Tạo profile' }).click();
    await expect(dialog).toBeHidden();
    const create = envCalls(api, 'POST', /^\/env-profiles$/).at(-1)?.body;
    expect(create).toEqual({ name: 'qa', parentId: 'env-staging' });

    await expect(page.getByRole('heading', { level: 2, name: 'qa', exact: true })).toBeVisible();
    await expect(page.getByText('base → staging → qa', { exact: false })).toBeVisible();
  });

  test('warns before a cycle, surfaces a server cycle error, and confirms a delete', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/environments');
    await openProfile(page, 'base');

    await page.getByRole('button', { name: 'Sửa', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Sửa profile base' });
    await chooseOption(page, '#parentId', /staging/);
    await expect(dialog.getByRole('alert')).toContainText('base → staging → base');
    await expect(dialog.getByRole('button', { name: 'Lưu profile' })).toBeDisabled();
    expect(envCalls(api, 'PATCH', /^\/env-profiles\/env-base$/)).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Hủy' }).click();

    // A stale client list: the server still catches the cycle.
    api.nextPatchCycle = true;
    await page.getByRole('button', { name: 'Sửa', exact: true }).click();
    const again = page.getByRole('dialog', { name: 'Sửa profile base' });
    await chooseOption(page, '#parentId', 'ci');
    await again.getByRole('button', { name: 'Lưu profile' }).click();
    await expect(again.getByRole('alert')).toContainText('Kế thừa tạo chu trình');
    await again.getByRole('button', { name: 'Hủy' }).click();

    // Deleting a parent names what it takes along.
    await page.getByRole('button', { name: 'Xóa', exact: true }).click();
    const remove = page.getByRole('dialog', { name: 'Xóa profile base?' });
    await expect(remove).toContainText('2 biến');
    await expect(remove).toContainText('1 profile con đang kế thừa từ profile này');
    await expect(remove.getByRole('button', { name: 'Hủy' })).toBeFocused();
    expect(envCalls(api, 'DELETE', /^\/env-profiles\/env-base$/)).toHaveLength(0);
    await remove.getByRole('button', { name: 'Hủy' }).click();

    await openProfile(page, 'ci');
    await page.getByRole('button', { name: 'Xóa', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Xóa profile ci?' })
      .getByRole('button', { name: 'Xóa profile' })
      .click();
    await expect.poll(() => envCalls(api, 'DELETE', /^\/env-profiles\/env-empty$/).length).toBe(1);
    await expect(page.getByText('Chọn một profile', { exact: true })).toBeVisible();
  });

  test('edits variables: secret value is kept unless retyped, history masks secrets', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/environments');
    await openProfile(page, 'staging');

    await expect(page.getByLabel('Giá trị của LOG_LEVEL')).toHaveValue('debug');
    await expect(page.getByRole('img', { name: 'API_KEY chưa có giá trị' })).toBeVisible();

    // A row without a key is refused before anything is sent.
    await page.getByRole('button', { name: 'Thêm biến' }).click();
    await page.getByRole('button', { name: 'Lưu biến' }).click();
    await expect(page.getByText('Nhập tên biến.')).toBeVisible();
    expect(envCalls(api, 'PUT', /\/variables$/)).toHaveLength(0);

    await page.getByLabel('Tên biến 4').fill('NEW_SECRET');
    await page.getByRole('switch', { name: 'NEW_SECRET là secret' }).click();
    const secretInput = page.getByLabel('Giá trị của NEW_SECRET');
    await expect(secretInput).toHaveAttribute('type', 'password');
    await secretInput.fill('abc');
    await page.getByLabel('Giá trị của LOG_LEVEL').fill('trace');
    await expect(page.getByText('Có thay đổi chưa lưu.')).toBeVisible();
    await page.getByRole('button', { name: 'Lưu biến' }).click();
    await expect(page.getByText('Đã lưu biến.')).toBeVisible();

    const body = envCalls(api, 'PUT', /^\/env-profiles\/env-staging\/variables$/)[0]?.body as {
      variables: Array<Record<string, unknown>>;
    };
    const byKey = Object.fromEntries(body.variables.map((variable) => [variable.key, variable]));
    expect(byKey.LOG_LEVEL).toMatchObject({ value: 'trace', secret: false });
    expect('value' in (byKey.DB_PASSWORD as object)).toBe(false);
    expect('value' in (byKey.API_KEY as object)).toBe(false);
    expect(byKey.NEW_SECRET).toMatchObject({ value: 'abc', secret: true });

    // The server kept the stored secret.
    expect(
      api.profiles
        .find((p) => p.id === 'env-staging')
        ?.variables.find((v) => v.key === 'DB_PASSWORD')?.value,
    ).toBe(SECRET_PLAINTEXT);
    await expect(page.getByRole('img', { name: 'Giá trị của NEW_SECRET được che' })).toBeVisible();

    const history = page.getByRole('list', { name: 'Lịch sử thay đổi' });
    await expect(history.getByText('Sửa biến')).toBeVisible();
    await history.locator('summary').first().click();
    await expect(history).toContainText('DB_PASSWORD = •••• (secret)');
    await expect(history).not.toContainText(SECRET_PLAINTEXT);
  });

  test('a stored secret cannot be switched off without a new value; with one it is confirmed first', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/environments');
    await openProfile(page, 'staging');

    const toggle = page.getByRole('switch', { name: 'DB_PASSWORD là secret' });
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'Muốn chuyển thành biến thường, hãy nhập giá trị mới' }),
    ).toBeVisible();
    // Nothing changed, so nothing can be saved, and no plaintext was sent.
    await expect(page.getByRole('button', { name: 'Lưu biến' })).toBeDisabled();
    expect(envCalls(api, 'PUT', /\/variables$/)).toHaveLength(0);
    expect(await page.content()).not.toContain(SECRET_PLAINTEXT);

    await page.getByRole('button', { name: 'Đổi giá trị của DB_PASSWORD' }).click();
    // Emptying the new value keeps it a secret.
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.getByLabel('Giá trị của DB_PASSWORD').fill('plain-new');
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(page.getByText('không còn che và không ghi audit').first()).toBeVisible();

    await page.getByRole('button', { name: 'Lưu biến' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận lưu biến' });
    await expect(dialog).toContainText('1 secret sẽ thành biến thường');
    await expect(dialog).toContainText('hiển thị ở danh sách, giải biến, lịch sử và xuất tệp');
    await expect(dialog.getByRole('button', { name: 'Hủy, chưa lưu' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Hủy, chưa lưu' }).click();
    expect(envCalls(api, 'PUT', /\/variables$/)).toHaveLength(0);

    await page.getByRole('button', { name: 'Lưu biến' }).click();
    await page
      .getByRole('dialog', { name: 'Xác nhận lưu biến' })
      .getByRole('button', { name: 'Lưu thay đổi' })
      .click();
    await expect(page.getByText('Đã lưu biến.')).toBeVisible();
    const body = envCalls(api, 'PUT', /\/variables$/)[0]?.body as {
      variables: Array<Record<string, unknown>>;
    };
    expect(body.variables.find((variable) => variable.key === 'DB_PASSWORD')).toMatchObject({
      value: 'plain-new',
      secret: false,
    });
  });

  test('removing a saved secret asks first and names how many variables go', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/environments');
    await openProfile(page, 'staging');

    await page.getByRole('button', { name: 'Xóa dòng DB_PASSWORD' }).click();
    await page.getByRole('button', { name: 'Lưu biến' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận lưu biến' });
    await expect(dialog).toContainText('Lưu sẽ xóa vĩnh viễn 1 biến (1 secret).');
    await dialog.getByRole('button', { name: 'Hủy, chưa lưu' }).click();
    expect(envCalls(api, 'PUT', /\/variables$/)).toHaveLength(0);

    await page.getByRole('button', { name: 'Lưu biến' }).click();
    await page
      .getByRole('dialog', { name: 'Xác nhận lưu biến' })
      .getByRole('button', { name: 'Lưu thay đổi' })
      .click();
    await expect(page.getByText('Đã lưu biến.')).toBeVisible();
    const body = envCalls(api, 'PUT', /\/variables$/)[0]?.body as {
      variables: Array<{ key: string }>;
    };
    expect(body.variables.map((variable) => variable.key)).not.toContain('DB_PASSWORD');
  });

  test('secrets stay masked, reveal needs a confirmation that names the audit, and hides again', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const api = seeded();
    await installMock(page, api);
    await page.goto('/environments');
    await openProfile(page, 'staging');

    const mask = page.getByRole('img', { name: 'Giá trị của DB_PASSWORD được che' });
    await expect(mask).toContainText('••••');
    expect(await page.content()).not.toContain(SECRET_PLAINTEXT);

    await page.getByRole('button', { name: 'Hiện giá trị của DB_PASSWORD' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xem giá trị của DB_PASSWORD?' });
    await expect(dialog).toContainText('ghi vào nhật ký audit');
    await expect(dialog.getByRole('button', { name: 'Hủy' })).toBeFocused();
    expect(envCalls(api, 'POST', /\/reveal$/)).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    expect(envCalls(api, 'POST', /\/reveal$/)).toHaveLength(0);
    expect(await page.content()).not.toContain(SECRET_PLAINTEXT);

    await page.getByRole('button', { name: 'Hiện giá trị của DB_PASSWORD' }).click();
    await page.getByRole('button', { name: 'Xem và ghi audit' }).click();
    await expect(page.getByTestId('revealed-value')).toHaveText(SECRET_PLAINTEXT);
    const reveal = envCalls(
      api,
      'POST',
      /^\/env-profiles\/env-staging\/secrets\/DB_PASSWORD\/reveal$/,
    );
    expect(reveal).toHaveLength(1);
    expect(reveal[0]?.body).toEqual({ confirm: true });
    const announce = page
      .getByRole('status')
      .filter({ hasText: 'Đã hiện giá trị của DB_PASSWORD' });
    await expect(announce).toContainText('tự che sau 10 giây');
    await expect(announce).not.toContainText(SECRET_PLAINTEXT);

    await page.getByRole('button', { name: 'Che lại giá trị của DB_PASSWORD' }).click();
    await expect(page.getByTestId('revealed-value')).toHaveCount(0);
    await expect(
      page.getByRole('status').filter({ hasText: 'Đã che lại DB_PASSWORD' }),
    ).toBeAttached();
    expect(await page.content()).not.toContain(SECRET_PLAINTEXT);

    // It also hides itself, and nothing is kept in browser storage.
    await page.getByRole('button', { name: 'Hiện giá trị của DB_PASSWORD' }).click();
    await page.getByRole('button', { name: 'Xem và ghi audit' }).click();
    await expect(page.getByTestId('revealed-value')).toBeVisible();
    const stored = await page.evaluate(() =>
      JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
    );
    expect(stored).not.toContain(SECRET_PLAINTEXT);
    await expect(page.getByTestId('revealed-value')).toBeHidden({ timeout: 15_000 });
    expect(await page.content()).not.toContain(SECRET_PLAINTEXT);

    // Both reveals are in the audit; no value is.
    await page.getByRole('tab', { name: 'Nhật ký secret' }).click();
    const table = page.getByRole('table', { name: 'Nhật ký secret' });
    await expect(table.getByRole('row')).toHaveCount(3);
    await expect(table).toContainText('DB_PASSWORD');
    await expect(table).toContainText('Xem giá trị');
    await expect(table).not.toContainText(SECRET_PLAINTEXT);
  });

  test('preview shows the winning layer per key and highlights a missing required variable', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/environments');
    await page.getByRole('tab', { name: 'Giải biến' }).click();
    await expect(page.getByText('Chọn project và action')).toBeVisible();

    await chooseOption(page, '#env-preview-project', 'alpha-web');
    await chooseOption(page, '#env-preview-action', 'Run');
    const table = page.getByRole('table', { name: 'Biến đã giải' });
    await expect(
      page.getByRole('alert').filter({ hasText: 'Thiếu 1 biến bắt buộc' }),
    ).toContainText('API_KEY');
    await expect(table.getByRole('row').filter({ hasText: 'API_KEY' })).toContainText(
      'Thiếu giá trị',
    );
    await expect(table.getByRole('row').filter({ hasText: 'LOG_LEVEL' })).toContainText('debug');
    await expect(table.getByRole('row').filter({ hasText: 'LOG_LEVEL' })).toContainText(
      'Profile · staging',
    );
    await expect(table.getByRole('row').filter({ hasText: 'PATH' })).toContainText(
      'Máy chủ (host)',
    );
    await expect(table.getByRole('row').filter({ hasText: 'DB_PASSWORD' })).toContainText('••••');
    await expect(table.getByRole('row').filter({ hasText: 'DB_PASSWORD' })).toContainText('Secret');
    expect(await page.content()).not.toContain(SECRET_PLAINTEXT);

    await chooseOption(page, '#env-preview-action', 'Build');
    await expect(page.getByText('Không thiếu biến bắt buộc nào')).toBeVisible();
  });

  test('running an action with a missing required variable says so clearly', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Chạy Run', exact: true }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'thiếu biến môi trường bắt buộc' });
    await expect(alert).toContainText('API_KEY');
    await expect(alert).toContainText('Chưa có execution nào được tạo');
    expect(api.calls('POST', /^\/actions\/a-alpha-run\/run$/)).toHaveLength(1);

    // The same action's preview is one click away.
    await page.getByRole('button', { name: 'Xem biến môi trường của Run' }).click();
    const preview = page.getByRole('dialog', { name: 'Biến môi trường của Run' });
    await expect(preview).toContainText('Thiếu 1 biến bắt buộc');
    await expect(preview).toContainText('API_KEY');
  });

  test('an action can pick an env profile from its form', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Sửa Run' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sửa action Run' });
    await expect(dialog.locator('#action-env-profile')).toBeEnabled();
    await expect(dialog.getByText('staging', { exact: true })).toBeVisible();
    await chooseOption(page, '#action-env-profile', 'base');
    await dialog.getByRole('button', { name: 'Lưu action' }).click();
    await expect(dialog).toBeHidden();
    const put = api.calls('PUT', /^\/actions\/a-alpha-run\/env-profile$/);
    expect(put).toHaveLength(1);
    expect(put[0]?.body).toEqual({ profileId: 'env-base' });
    expect(api.actionProfiles.get('a-alpha-run')).toBe('env-base');
  });

  test('export leaves secrets out by default; including them needs an explicit acknowledgement', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/environments');
    await openProfile(page, 'staging');
    await page.getByRole('button', { name: 'Xuất', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Xuất profile staging' });
    await expect(dialog).toContainText('không có giá trị secret');
    await expect(dialog.getByRole('checkbox', { name: /Kèm giá trị secret/ })).not.toBeChecked();

    const [plain] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Tải tệp xuất' }).click(),
    ]);
    const plainText = await readFile((await plain.path()) as string, 'utf8');
    expect(plainText).not.toContain(SECRET_PLAINTEXT);
    expect(
      JSON.parse(plainText).variables.find((v: { key: string }) => v.key === 'DB_PASSWORD').value,
    ).toBeNull();
    const first = envCalls(api, 'GET', /\/export$/)[0];
    expect(first?.search).toBe('?includeSecrets=false');

    await dialog.getByRole('checkbox', { name: /Kèm giá trị secret/ }).check();
    await expect(dialog.getByText('Tệp sẽ chứa giá trị secret thật')).toBeVisible();
    const danger = dialog.getByRole('button', { name: 'Xuất kèm secret' });
    await expect(danger).toBeDisabled();
    await dialog.getByRole('checkbox', { name: /Tôi hiểu tệp xuất chứa secret thật/ }).check();
    await expect(danger).toBeEnabled();
    const [withSecrets] = await Promise.all([page.waitForEvent('download'), danger.click()]);
    const secretText = await readFile((await withSecrets.path()) as string, 'utf8');
    expect(JSON.parse(secretText).includesSecrets).toBe(true);
    const second = envCalls(api, 'GET', /\/export$/)[1];
    expect(second?.search).toBe('?includeSecrets=true&confirm=true');
    expect(api.audit.filter((entry) => entry.action === 'export')).toHaveLength(2);
  });

  test('imports a profile and handles a name conflict', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/environments');
    await page.getByRole('button', { name: 'Nhập', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Nhập profile từ tệp' });

    await dialog.getByLabel('Hoặc dán nội dung JSON').fill('{oops');
    await expect(dialog.getByRole('alert').filter({ hasText: 'JSON hợp lệ' })).toBeVisible();

    const file = {
      format: 'dwp-env-profile',
      version: 1,
      name: 'base',
      kind: 'dev',
      description: '',
      envFiles: [],
      parentName: null,
      includesSecrets: false,
      variables: [{ key: 'A', value: '1', secret: false, required: false }],
    };
    await dialog.getByLabel('Hoặc dán nội dung JSON').fill(JSON.stringify(file));
    await expect(dialog).toContainText('1 biến (0 secret)');
    await dialog.getByRole('button', { name: 'Nhập profile' }).click();
    await expect(
      dialog.getByRole('alert').filter({ hasText: 'Tên profile đã tồn tại' }),
    ).toBeVisible();

    await dialog.getByRole('radio', { name: 'Đổi tên tự động' }).check();
    await dialog.getByRole('button', { name: 'Nhập profile' }).click();
    await expect(dialog).toBeHidden();
    const body = envCalls(api, 'POST', /^\/env-profiles\/import$/).at(-1)?.body as {
      onConflict: string;
    };
    expect(body.onConflict).toBe('rename');
    await expect(
      page.getByRole('heading', { level: 2, name: 'base (2)', exact: true }),
    ).toBeVisible();
  });

  test('shows loading, empty and error states of the profile list', async ({ page }) => {
    const api = seeded();
    api.envLatencyMs = 600;
    api.profileListFailures = 1;
    await installMock(page, api);
    await page.goto('/environments');
    await expect(page.getByText('Đang tải danh sách profile')).toBeAttached();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Không tải được danh sách profile' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Profile (3)' })).toBeVisible();

    const empty = seeded();
    empty.profiles = [];
    const emptyPage = await page.context().newPage();
    await installMock(emptyPage, empty);
    await emptyPage.goto('/environments');
    await expect(emptyPage.getByText('Chưa có env profile nào')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Repositories
// ---------------------------------------------------------------------------

test.describe('repositories screen (mocked API)', () => {
  test('SC-006: open the project repository, stage all, type message, commit - four operations', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = seeded();
    await installMock(page, api);
    let operations = 0;
    // The older "?project=" link opens the repository of that project (one step).
    await page.goto('/repositories?project=p-alpha');
    await expectRepoLoaded(page);
    operations += 1;
    await page.getByRole('button', { name: /^Stage tất cả/ }).click();
    operations += 1;
    await page.getByLabel('Thông điệp commit').fill('feat: demo');
    operations += 1;
    await page.getByRole('button', { name: /^Commit \(4 file\)/ }).click();
    operations += 1;
    expect(operations).toBeLessThanOrEqual(4);

    await expect(toast(page, 'Đã commit')).toBeVisible();
    await expect(page.getByText('Working tree sạch: không có thay đổi nào.')).toBeVisible();
    expect(api.calls('POST', /^\/repos\/r-alpha\/git\/stage$/)[0]?.body).toEqual({
      paths: ['src/app.ts', 'src/old.ts', 'notes.txt'],
    });
    expect(api.calls('POST', /^\/repos\/r-alpha\/git\/commit$/)[0]?.body).toEqual({
      message: 'feat: demo',
      amend: false,
    });
    await page.getByRole('tab', { name: 'Lịch sử', exact: true }).click();
    await expect(
      page.getByRole('grid', { name: 'Đồ thị lịch sử commit' }).getByText('feat: demo'),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('the older ?project= link redirects to the repository of that project (no redirect loop on Back)', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/repositories');
    await page.goto('/repositories?project=p-beta');
    await expect(page.locator('.dwp-repobar-name').filter({ hasText: 'beta-api' })).toBeVisible();
    await expect(page).toHaveURL(/\/repositories\/r-beta$/);
    expect(api.calls('GET', /^\/projects\/p-beta\/repo$/)).toHaveLength(1);
    await page.goBack();
    await expect(page).toHaveURL(/\/repositories$/);
    await expect(page.locator('.dwp-repobar-name').filter({ hasText: 'beta-api' })).toHaveCount(0);
  });

  test('shows staged/unstaged/untracked files and a unified diff with +/- symbols', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);

    await expect(
      page.getByText('1 đã stage · 2 chưa stage · 1 chưa theo dõi · 0 xung đột'),
    ).toBeVisible();
    await expect(page.getByText('↑ 1').first()).toBeVisible();
    await fileRow(page, 'src/app.ts').click();
    const diff = page.getByRole('region', { name: 'Diff của src/app.ts' });
    await expect(diff.locator('.dwp-diff-line.is-add')).toHaveCount(2);
    await expect(diff.locator('.dwp-diff-line.is-del')).toHaveCount(1);
    await expect(diff.locator('.is-add .dwp-diff-sym').first()).toHaveText('+');
    await expect(diff.locator('.is-del .dwp-diff-sym').first()).toHaveText('-');
    await expect(diff.locator('.is-add').first()).toContainText('Thêm:');
    await expect(page.locator('.dwp-diff-counts')).toHaveText(/\+2.*−1/);

    await fileRow(page, 'README.md').click();
    await expect(page.getByText('Đã stage (so với HEAD)')).toBeVisible();

    // An untracked file shows its whole content as a new file (it has no `git diff`).
    await fileRow(page, 'notes.txt').click();
    const notes = page.getByRole('region', { name: 'Diff của notes.txt' });
    await expect(notes.locator('.dwp-diff-line.is-add')).toHaveCount(2);
    await expect(notes.locator('.dwp-diff-line.is-del')).toHaveCount(0);
    await expect(notes.locator('.is-add').first()).toContainText('# Ghi chú');
    await expect(page.getByText('File mới (chưa theo dõi)')).toBeVisible();
    await expect(page.locator('.dwp-diff-counts')).toHaveText(/\+2.*−0/);
    expect(
      api
        .calls('GET', /^\/repos\/r-alpha\/git\/diff$/)
        .some(
          (call) =>
            call.search.includes('untracked=true') && call.search.includes('path=notes.txt'),
        ),
    ).toBe(true);
  });

  test('an untracked file is readable in two columns and after it is staged', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await fileRow(page, 'notes.txt').click();
    await page.getByRole('button', { name: 'Diff 2 cột (cũ | mới)' }).click();
    const notes = page.getByRole('region', { name: 'Diff của notes.txt' });
    // Nothing on the old side of a new file: every row has an empty left half.
    await expect(notes.locator('.dwp-diff-half.is-add')).toHaveCount(2);
    await expect(notes.locator('.dwp-diff-half.is-empty')).toHaveCount(2);
    await expect(notes.locator('.dwp-diff-half.is-add').first()).toContainText('# Ghi chú');

    await page.getByRole('button', { name: 'Stage notes.txt', exact: true }).click();
    await expect(page.getByText('2 đã stage · 2 chưa stage · 0 chưa theo dõi')).toBeVisible();
    await fileRow(page, 'notes.txt').click();
    await expect(page.getByText('Đã stage (so với HEAD)')).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'Diff của notes.txt' })
        .locator('.dwp-diff-half.is-add')
        .first(),
    ).toContainText('# Ghi chú');
  });

  test('untracked files that are empty, binary or too large say so instead of showing nothing', async ({
    page,
  }) => {
    const api = seeded();
    const repo = api.repo('r-alpha');
    repo.untracked.push('empty.txt', 'photo.bin', 'huge.log');
    repo.contents['empty.txt'] = '';
    repo.contents['photo.bin'] = 'GIF\0\0\0';
    repo.contents['huge.log'] = 'dòng nhật ký\n'.repeat(40);
    api.diffTruncated.add('huge.log');
    await installMock(page, api);
    await openRepo(page);

    await fileRow(page, 'empty.txt').click();
    await expect(page.getByText('File mới rỗng')).toBeVisible();
    await fileRow(page, 'photo.bin').click();
    await expect(page.getByText('File nhị phân', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/File mới \(6 B\) là nhị phân/)).toBeVisible();
    await fileRow(page, 'huge.log').click();
    await expect(page.getByText('File mới quá lớn nên chỉ hiển thị phần đầu')).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'Diff của huge.log' })
        .locator('.dwp-diff-line.is-add')
        .first(),
    ).toContainText('dòng nhật ký');
  });

  test('big, truncated and binary diffs are windowed, flagged and scrollable by keyboard', async ({
    page,
  }) => {
    const api = seeded();
    const repo = api.repo('r-alpha');
    const many = Array.from({ length: 1600 }, (_, index) => `line ${index}`);
    repo.patches['u:src/app.ts'] = patchFor('src/app.ts', [], many);
    repo.unstaged.push({ path: 'logo.png', kind: 'modified' });
    repo.patches['u:logo.png'] =
      'diff --git a/logo.png b/logo.png\nindex 1..2 100644\nBinary files a/logo.png and b/logo.png differ\n';
    api.diffTruncated.add('src/app.ts');
    await installMock(page, api);
    await openRepo(page);

    await fileRow(page, 'src/app.ts').click();
    await expect(page.getByText('Diff quá lớn nên đã bị cắt')).toBeVisible();
    const diff = page.getByRole('region', { name: 'Diff của src/app.ts' });
    // 1,603 lines, a few dozen rows in the DOM (no "Hiển thị thêm" any more).
    const rendered = await diff.locator('.dwp-diff-line').count();
    expect(rendered).toBeGreaterThan(5);
    expect(rendered).toBeLessThanOrEqual(120);
    await expect(page.getByRole('button', { name: /^Hiển thị thêm/ })).toHaveCount(0);

    await diff.focus();
    await page.keyboard.press('PageDown');
    await expect.poll(() => diff.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await diff.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(diff.getByText(/line 1599$/)).toBeVisible();

    await fileRow(page, 'logo.png').click();
    await expect(page.getByText('File nhị phân', { exact: true }).first()).toBeVisible();
  });

  test('stage and unstage one file and all files', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await page.getByRole('button', { name: 'Stage src/app.ts', exact: true }).click();
    await expect(page.getByText('2 đã stage · 1 chưa stage · 1 chưa theo dõi')).toBeVisible();
    await page.getByRole('button', { name: 'Bỏ stage README.md', exact: true }).click();
    await expect(page.getByText('1 đã stage · 2 chưa stage · 1 chưa theo dõi')).toBeVisible();
    await page.getByRole('button', { name: /^Bỏ stage tất cả/ }).click();
    await expect(page.getByText('0 đã stage')).toBeVisible();
    // Nothing staged: commit is refused up front, with the reason next to the button.
    await page.getByLabel('Thông điệp commit').fill('x');
    await expect(page.getByRole('button', { name: /^Commit \(/ })).toBeDisabled();
    await expect(page.getByText('Chưa có file nào được stage.')).toBeVisible();
  });

  test('a destructive discard is described, listed exactly, and only runs after confirmation', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);

    await page.getByRole('button', { name: 'Bỏ thay đổi của src/app.ts', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Bỏ thay đổi' });
    await expect(
      dialog.getByRole('list', { name: 'File bị ảnh hưởng' }).getByRole('listitem'),
    ).toHaveText(['src/app.ts']);
    await expect(dialog).toContainText('Thay đổi chưa commit của các file này bị mất vĩnh viễn');
    await expect(dialog).toContainText('hết hạn sau');
    await expect(dialog.getByRole('button', { name: 'Hủy, giữ nguyên' })).toBeFocused();
    expect(describeCalls(api)).toHaveLength(1);
    expect(executeCalls(api)).toHaveLength(0);

    await dialog.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();
    expect(executeCalls(api)).toHaveLength(0);
    await expect(fileRow(page, 'src/app.ts')).toBeVisible();

    await page.getByRole('button', { name: 'Bỏ thay đổi của src/app.ts', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Xác nhận: Bỏ thay đổi' })
      .getByRole('button', { name: 'Bỏ thay đổi', exact: true })
      .click();
    await expect.poll(() => executeCalls(api).length).toBe(1);
    expect(executeCalls(api)[0]?.body).toEqual({
      operation: 'discardChanges',
      paths: ['src/app.ts'],
      confirmation: { token: 'tok-2' },
    });
    await expect(fileRow(page, 'src/app.ts')).toHaveCount(0);
  });

  test('a stale token shows the new description and needs a fresh confirmation (no auto retry)', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);

    await page.getByRole('button', { name: 'Bỏ thay đổi của src/app.ts', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Bỏ thay đổi' });
    await expect(dialog).toContainText('Bỏ thay đổi chưa commit của 1 file');
    api.touchRepo('r-alpha');
    const confirm = dialog.getByRole('button', { name: 'Bỏ thay đổi', exact: true });
    await confirm.click();

    await expect(dialog.getByRole('alert').filter({ hasText: 'Mô tả đã thay đổi' })).toContainText(
      'Trạng thái repository đã thay đổi',
    );
    await expect(dialog).toContainText('Chưa có gì bị thay đổi');
    expect(executeCalls(api)).toHaveLength(1);
    await page.waitForTimeout(600);
    expect(executeCalls(api)).toHaveLength(1);
    await expect(fileRow(page, 'src/app.ts')).toBeVisible();

    await confirm.click();
    await expect.poll(() => executeCalls(api).length).toBe(2);
    expect(
      (executeCalls(api)[1]?.body as { confirmation: { token: string } }).confirmation.token,
    ).toBe('tok-2');
    await expect(dialog).toBeHidden();
  });

  test('an expired token is refused with its reason and the user must confirm again', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await openSection(page, 'Nâng cao', 'Nguy hiểm');
    // A force push names its remote and branch: the button waits for both.
    await expect(page.getByRole('button', { name: 'Force push…' })).toBeDisabled();
    await chooseOption(page, '#git-force-remote', 'origin');
    await chooseOption(page, '#git-force-branch', 'main');
    await page.getByRole('button', { name: 'Force push…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Force push' });
    await expect(dialog).toContainText('Lịch sử trên origin bị ghi đè');
    api.expireNextToken = true;
    await dialog.getByRole('button', { name: 'Force push', exact: true }).click();
    await expect(dialog).toContainText('Mã xác nhận đã hết hạn');
    expect(executeCalls(api)).toHaveLength(1);
    await dialog.getByRole('button', { name: 'Force push', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(executeCalls(api)).toHaveLength(2);
    expect(executeCalls(api)[1]?.body).toMatchObject({
      operation: 'forcePush',
      remote: 'origin',
      branch: 'main',
    });
    expect(api.repo('r-alpha').branch.ahead).toBe(0);
  });

  test('no dangerous operation runs from one click: every starter only opens a description', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await openSection(page, 'Nâng cao', 'Nguy hiểm');

    await chooseOption(page, '#git-force-remote', 'origin');
    await chooseOption(page, '#git-force-branch', 'main');
    const starters: Array<[string, string]> = [
      ['Bỏ tất cả thay đổi…', 'Xác nhận: Bỏ thay đổi'],
      ['Xóa file chưa theo dõi…', 'Xác nhận: Xóa file chưa theo dõi'],
      ['Reset cứng…', 'Xác nhận: Reset cứng (reset --hard)'],
      ['Force push…', 'Xác nhận: Force push'],
    ];
    for (const [button, title] of starters) {
      await page.getByRole('button', { name: button }).click();
      const dialog = page.getByRole('dialog', { name: title });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();
      await expect(dialog).toBeHidden();
    }
    await chooseOption(page, '#git-rebase-onto', 'feature/login');
    await page.getByRole('button', { name: 'Rebase…' }).click();
    await expect(page.getByRole('dialog', { name: 'Xác nhận: Rebase' })).toContainText(
      'feature/login',
    );
    await page.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();

    // Amend rewrites history: same protocol.
    await page.getByRole('tab', { name: 'Thay đổi', exact: true }).click();
    await page.getByRole('button', { name: /^Tùy chọn commit/ }).click();
    await page.getByRole('checkbox', { name: /Sửa commit cuối thay vì tạo commit mới/ }).check();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Sửa commit cuối…' }).click();
    const amend = page.getByRole('dialog', { name: 'Xác nhận: Sửa commit cuối (amend)' });
    await expect(amend).toContainText('viết lại');
    await amend.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();

    expect(describeCalls(api)).toHaveLength(6);
    expect(executeCalls(api)).toHaveLength(0);
    expect(api.calls('POST', /^\/repos\/r-alpha\/git\/commit$/)).toHaveLength(0);
  });

  test('checkout of a dirty tree reports DirtyWorkingTree with the files, then force needs confirmation', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await page.getByRole('tab', { name: 'Nhánh' }).click();
    await page.getByRole('button', { name: 'Checkout feature/login', exact: true }).click();

    const alert = page
      .getByRole('alert')
      .filter({ hasText: 'Không thể chuyển sang feature/login' });
    await expect(alert).toContainText('Working tree có thay đổi chưa commit');
    await expect(alert.getByRole('list', { name: 'File có thay đổi chưa commit' })).toContainText(
      'src/app.ts',
    );
    await expect(alert.getByRole('list', { name: 'File có thay đổi chưa commit' })).toContainText(
      'src/old.ts',
    );
    expect(executeCalls(api)).toHaveLength(0);

    await alert.getByRole('button', { name: /^Checkout feature\/login và bỏ thay đổi/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Checkout và bỏ thay đổi' });
    await expect(
      dialog.getByRole('list', { name: 'File bị ảnh hưởng' }).getByRole('listitem'),
    ).toHaveCount(2);
    await dialog.getByRole('button', { name: 'Checkout và bỏ thay đổi', exact: true }).click();
    await expect.poll(() => executeCalls(api).length).toBe(1);
    expect((executeCalls(api)[0]?.body as { operation: string }).operation).toBe('checkoutForce');
    await expect(page.getByText('feature/login', { exact: true }).first()).toBeVisible();
  });

  test('branches: create and switch; remotes never show credentials; pull on a dirty tree names the files', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await openSection(page, 'Nhánh', 'Remote');
    await expect(page.getByText('https://***@github.com/acme/alpha.git').first()).toBeVisible();
    expect(await page.content()).not.toContain('ghp_secrettoken');

    await openSection(page, 'Nhánh', 'Nhánh');
    await page.getByLabel('Tạo nhánh mới', { exact: true }).fill('feat/x');
    await page.getByRole('button', { name: 'Tạo nhánh' }).click();
    expect(api.calls('POST', /\/git\/branch$/)[0]?.body).toEqual({
      name: 'feat/x',
      checkout: true,
    });
    await expect(page.getByText('feat/x', { exact: true }).first()).toBeVisible();

    api.pullDirty = true;
    await openSync(page);
    await chooseOption(page, '#sync-remote', 'origin');
    await chooseOption(page, '#sync-pull-branch', 'main');
    await page.getByRole('button', { name: 'Pull', exact: true }).click();
    const alert = page
      .getByRole('alert')
      .filter({ hasText: 'Working tree có thay đổi chưa commit' });
    await expect(alert).toContainText('src/app.ts');
  });

  test('history loads page by page and a commit shows the files it changed', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await page.getByRole('tab', { name: 'Lịch sử', exact: true }).click();
    const grid = page.getByRole('grid', { name: 'Đồ thị lịch sử commit' });
    await expect(page.getByText('Đã tải 60 commit.')).toBeVisible();
    // Windowed: a screenful of rows, not all 60.
    expect(await grid.getByRole('row').count()).toBeLessThan(60);
    await page.getByRole('button', { name: 'Tải thêm commit' }).click();
    await expect(page.getByText('Đã tải toàn bộ 120 commit.')).toBeVisible();
    await expect(grid).toHaveAttribute('aria-rowcount', '120');

    await grid.getByRole('row').first().click();
    const files = page.getByRole('grid', { name: 'File thay đổi của commit' });
    await expect(files.getByRole('row')).toHaveCount(1);
    await expect(files).toContainText('src/app.ts');
    await expect(page.getByRole('region', { name: 'Diff của src/app.ts' })).toBeVisible();
  });

  test('a folder that is not a repository, a clean repository, loading and error states', async ({
    page,
  }) => {
    const api = seeded();
    api.gitLatencyMs = 500;
    api.statusFailures = 1;
    await installMock(page, api);
    await page.goto('/repositories/r-alpha');
    await expect(page.getByText('Đang đọc trạng thái repository')).toBeAttached();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Không đọc được trạng thái repository' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expectRepoLoaded(page);

    api.gitLatencyMs = 0;
    await page.goto('/repositories/r-gamma');
    await expect(page.getByText('Thư mục này chưa phải repository Git').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^Khởi tạo git/ })).toBeVisible();

    await page.goto('/repositories/r-beta');
    await expect(page.getByText('Working tree sạch: không có thay đổi nào.')).toBeVisible();
    await expect(page.getByText('Working tree sạch: không có thay đổi nào.')).toBeVisible();
    await page.getByRole('tab', { name: 'Lịch sử', exact: true }).click();
    await expect(page.getByText('Chưa có commit nào')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Visual + a11y matrix
// ---------------------------------------------------------------------------

for (const colorScheme of ['dark', 'light'] as const) {
  test(`environments and repositories: ${colorScheme} across viewports (overflow + axe)`, async ({
    page,
  }, testInfo) => {
    // 8 screens x 4 viewports, each with a full-page screenshot and an axe scan.
    test.setTimeout(600_000);
    const errors = captureRuntimeErrors(page);
    const api = seeded();
    api.audit.push({
      id: 'audit-seed',
      profileId: 'env-staging',
      key: 'DB_PASSWORD',
      action: 'reveal',
      actor: 'local-user',
      occurredAt: 1_700_000_100_000,
    });
    await installMock(page, api);
    await page.emulateMedia({ colorScheme });

    const screens: Array<{ name: string; path: string; ready: () => Promise<void> }> = [
      {
        name: 'env-profile',
        path: '/environments',
        ready: async () => {
          await openProfile(page, 'staging');
          await expect(page.getByLabel('Giá trị của LOG_LEVEL')).toBeVisible();
        },
      },
      {
        name: 'env-reveal-dialog',
        path: '/environments',
        ready: async () => {
          await openProfile(page, 'staging');
          await page.getByRole('button', { name: 'Hiện giá trị của DB_PASSWORD' }).click();
          await expect(
            page.getByRole('dialog', { name: 'Xem giá trị của DB_PASSWORD?' }),
          ).toBeVisible();
        },
      },
      {
        name: 'env-preview',
        path: '/environments',
        ready: async () => {
          await page.getByRole('tab', { name: 'Giải biến' }).click();
          await chooseOption(page, '#env-preview-project', 'alpha-web');
          await chooseOption(page, '#env-preview-action', 'Run');
          await expect(page.getByText('Thiếu 1 biến bắt buộc')).toBeVisible();
        },
      },
      {
        name: 'env-audit',
        path: '/environments',
        ready: async () => {
          await page.getByRole('tab', { name: 'Nhật ký secret' }).click();
          await expect(page.getByText('Xem giá trị').first()).toBeVisible();
        },
      },
      {
        name: 'repo-changes',
        path: '/repositories/r-alpha',
        ready: async () => {
          await fileRow(page, 'src/app.ts').click();
          await expect(page.getByRole('region', { name: 'Diff của src/app.ts' })).toBeVisible();
        },
      },
      {
        name: 'repo-destructive-dialog',
        path: '/repositories/r-alpha',
        ready: async () => {
          await page
            .getByRole('button', { name: 'Bỏ thay đổi của src/app.ts', exact: true })
            .click();
          await expect(page.getByRole('dialog', { name: 'Xác nhận: Bỏ thay đổi' })).toContainText(
            'Hậu quả',
          );
        },
      },
      {
        name: 'repo-branches',
        path: '/repositories/r-alpha',
        ready: async () => {
          await expectRepoLoaded(page);
          await page.getByRole('tab', { name: 'Nhánh', exact: true }).click();
          await expect(page.getByRole('list', { name: /^Nhánh local/ })).toBeVisible();
        },
      },
      {
        name: 'repo-remotes',
        path: '/repositories/r-alpha',
        ready: async () => {
          await expectRepoLoaded(page);
          await openSection(page, 'Nhánh', 'Remote');
          await expect(
            page.getByText('https://***@github.com/acme/alpha.git').first(),
          ).toBeVisible();
        },
      },
      {
        name: 'repo-danger',
        path: '/repositories/r-alpha',
        ready: async () => {
          await expectRepoLoaded(page);
          await openSection(page, 'Nâng cao', 'Nguy hiểm');
          await expect(page.getByRole('button', { name: 'Force push…' })).toBeVisible();
        },
      },
    ];

    for (const screen of screens) {
      for (const viewport of viewports) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto(screen.path);
        await screen.ready();
        const label = `${screen.name}/${colorScheme}/${viewport.name}`;
        await expectNoHorizontalOverflow(page, label);
        const fileName = `${label.replaceAll('/', '-')}.png`;
        // UX_EVIDENCE_DIR stores review evidence in the repository; otherwise keep it in test output.
        const shot = process.env.UX_EVIDENCE_DIR
          ? join(process.env.UX_EVIDENCE_DIR, fileName)
          : testInfo.outputPath(`screenshots/${fileName}`);
        await mkdir(dirname(shot), { recursive: true });
        await page.screenshot({ path: shot, fullPage: true });
        await expectNoSeriousAxeViolations(page, label);
      }
    }
    expect(errors).toEqual([]);
  });
}
