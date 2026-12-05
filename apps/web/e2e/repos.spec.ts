import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { makeGitFixture } from './environments-git-support';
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
// Repositories that are independent of projects (docs/20-repos-git-contract.md): the list, adding
// a folder (also a non-git one + git init), clone from a remote, and the Git tabs of one
// repository. Mocked API only.
// ---------------------------------------------------------------------------

function seeded(extra = 0) {
  const api = new ReposApi([structuredClone(alpha), structuredClone(beta), structuredClone(gamma)]);
  api.addRepo({
    id: 'r-alpha',
    name: 'alpha-web',
    path: alpha.path,
    tags: ['web', 'frontend'],
    description: 'Giao diện web',
  });
  api.addRepo({ id: 'r-beta', name: 'beta-api', path: beta.path, tags: ['api'] });
  api.addRepo({ id: 'r-notes', name: 'notes-plain', path: '/work/notes-plain' });
  api.addRepo({ id: 'r-gone', name: 'old-service', path: '/work/old-service', exists: false });
  for (let index = 1; index <= extra; index += 1) {
    const number = String(index).padStart(2, '0');
    api.addRepo({ id: `r-${number}`, name: `repo-${number}`, path: `/work/repo-${number}` });
  }
  return api;
}

async function chooseOption(page: Page, selectId: string, option: string | RegExp) {
  await page.locator(selectId).click();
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

const pager = (page: Page) => page.getByRole('navigation', { name: 'Phân trang repository' });
const repoNames = (page: Page) => page.getByRole('button', { name: /^(repo-\d+)$/ });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

const repoName = (page: Page) => page.locator('.dwp-repobar-name');

async function openRepo(page: Page, id = 'r-alpha', name = 'alpha-web') {
  await page.goto(`/repositories/${id}`);
  // The first visit compiles the lazy route on the dev server.
  await expect(repoName(page)).toHaveText(name, { timeout: 30_000 });
  await expect(page.getByRole('tablist', { name: /^Git của / })).toBeVisible();
}

/** The sync drawer replaces the old "Đồng bộ" tab (docs/design/10 §D1). */
async function openSync(page: Page) {
  await page.getByRole('button', { name: /^Đồng bộ/ }).click();
  await expect(page.getByRole('dialog', { name: 'Đồng bộ' })).toBeVisible();
}

/** Tabs that group sections (Nhánh: Nhánh | Remote | Tag; Nâng cao: Thao tác | Reflog | Nguy hiểm). */
async function openSection(page: Page, tabName: string, section: string) {
  await tab(page, tabName).click();
  await page
    .locator('.dwp-repo-sections label.ant-radio-button-wrapper')
    .filter({ hasText: new RegExp(`^${section}$`) })
    .click();
}

const toast = (page: Page, text: string | RegExp) =>
  page.locator('.ant-message').getByText(text).first();

/** Opens the repository menu (⋯) and picks an item. */
async function repoMenu(page: Page, item: string | RegExp) {
  await page.getByRole('button', { name: 'Thao tác với repository' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

const infoPopover = (page: Page) => page.locator('.ant-popover:not(.ant-popover-hidden)');
async function openInfo(page: Page) {
  await page.getByRole('button', { name: 'Thông tin repository' }).click();
  await expect(infoPopover(page)).toBeVisible();
}

test.describe('repository list (mocked API)', () => {
  test('lists repositories with their kind, filters on the server and pages through the total', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = seeded(30);
    await installMock(page, api);
    await page.goto('/repositories?pageSize=10');

    await expect(page.getByRole('button', { name: 'alpha-web', exact: true })).toBeVisible();
    await expect(page.getByText('34 repository', { exact: true })).toBeVisible();
    // Git, not a git folder and a folder that no longer exists, never by colour alone.
    await expect(page.getByText('Không phải git').first()).toBeVisible();
    await expect(page.getByText('Thiếu thư mục').first()).toBeVisible();
    const first = api.calls('GET', /^\/repos$/)[0];
    expect(first?.search).toContain('limit=10');
    expect(first?.search).toContain('offset=0');

    // Page 2 asks for the next window of the server list.
    await expect(pager(page)).toBeVisible();
    await pager(page).getByRole('listitem', { name: '2' }).click();
    await expect
      .poll(() => api.calls('GET', /^\/repos$/).at(-1)?.search ?? '')
      .toContain('offset=10');
    await expect(repoNames(page).first()).toHaveText('repo-07');

    // Search and filters are applied by the server, the list shrinks to the answer.
    await page.getByRole('searchbox', { name: 'Tìm repository' }).fill('beta');
    await expect(page.getByRole('button', { name: 'beta-api', exact: true })).toBeVisible();
    await expect(page.getByText('1 repository khớp bộ lọc')).toBeVisible();
    expect(api.calls('GET', /^\/repos$/).at(-1)?.search).toContain('query=beta');
    expect(api.calls('GET', /^\/repos$/).at(-1)?.search).toContain('offset=0');

    await page.getByRole('button', { name: /^Bỏ lọc/ }).click();
    await chooseOption(page, '[aria-label="Lọc theo loại thư mục"]', 'Không phải git');
    await expect(page.getByText('1 repository khớp bộ lọc')).toBeVisible();
    expect(api.calls('GET', /^\/repos$/).at(-1)?.search).toContain('isGit=false');
    await expect(page.getByRole('button', { name: 'notes-plain', exact: true })).toBeVisible();

    await page.getByRole('button', { name: /^Bỏ lọc/ }).click();
    await page.getByRole('textbox', { name: 'Lọc theo tag' }).fill('web');
    await expect(page.getByRole('button', { name: 'alpha-web', exact: true })).toBeVisible();
    await expect
      .poll(() => api.calls('GET', /^\/repos$/).at(-1)?.search ?? '')
      .toContain('tag=web');
    expect(errors).toEqual([]);
  });

  test('grid, list and detail views show the same repositories; a non-git folder offers git init', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/repositories');
    for (const view of ['Lưới', 'Danh sách', 'Chi tiết']) {
      await page
        .getByRole('group', { name: 'Chế độ xem' })
        .getByRole('button', { name: view })
        .click();
      for (const name of ['alpha-web', 'beta-api', 'notes-plain', 'old-service']) {
        await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
      }
      await expect(page.getByRole('button', { name: /^Khởi tạo git/ })).toHaveCount(1);
    }
  });

  test('loading, empty, filtered-empty and error states', async ({ page }) => {
    const api = seeded();
    api.reposLatencyMs = 400;
    api.repoListFailures = 1;
    await installMock(page, api);
    await page.goto('/repositories');
    await expect(page.getByText('Đang tải danh sách repository')).toBeAttached();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Không tải được danh sách repository' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('button', { name: 'alpha-web', exact: true })).toBeVisible();

    await page.getByRole('searchbox', { name: 'Tìm repository' }).fill('khong-co-gi');
    await expect(page.getByText('Không có repository khớp bộ lọc')).toBeVisible();
    await page.getByRole('button', { name: 'Xóa bộ lọc' }).last().click();
    await expect(page.getByRole('button', { name: 'alpha-web', exact: true })).toBeVisible();

    const empty = new ReposApi([]);
    const emptyPage = await page.context().newPage();
    await installMock(emptyPage, empty);
    await emptyPage.goto('/repositories');
    await expect(emptyPage.getByText('Chưa có repository nào')).toBeVisible();
    await expect(emptyPage.getByRole('button', { name: 'Thêm repository' }).first()).toBeVisible();
    await expect(emptyPage.getByRole('button', { name: 'Clone từ remote' }).first()).toBeVisible();
  });

  test('the command palette opens the add and clone dialogs, also while the list is showing', async ({
    page,
  }) => {
    await installMock(page, seeded());
    await page.goto('/repositories');
    await expect(page.getByRole('button', { name: 'alpha-web', exact: true })).toBeVisible();
    await page.keyboard.press('Control+k');
    await page.getByLabel('Tìm màn hình hoặc lệnh').fill('Thêm repository');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Thêm repository' })).toBeVisible();
    await expect(page).toHaveURL(/\/repositories$/);
    await page.getByRole('button', { name: 'Hủy', exact: true }).click();

    await page.keyboard.press('Control+k');
    await page.getByLabel('Tìm màn hình hoặc lệnh').fill('Clone repository');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Clone từ remote' })).toBeVisible();
  });
});

test.describe('add a repository and git init (mocked API)', () => {
  test('rejects a relative path before any request, then registers a folder that is not a git repository', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/repositories');
    await page.getByRole('button', { name: 'Thêm repository' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Thêm repository' });

    await dialog.getByLabel(/^Đường dẫn thư mục/).fill('relative/dir');
    await dialog.getByRole('button', { name: 'Thêm vào danh sách' }).click();
    await expect(dialog).toContainText('Dùng đường dẫn tuyệt đối');
    expect(api.calls('POST', /^\/repos$/)).toHaveLength(0);

    await dialog.getByLabel(/^Đường dẫn thư mục/).fill('/work/docs-plain');
    await dialog.getByLabel(/^Tag/).fill('docs, wiki');
    await dialog.getByRole('button', { name: 'Thêm vào danh sách' }).click();
    await expect(page.getByRole('dialog', { name: 'Đã thêm repository' })).toContainText(
      'Thư mục này chưa phải repository Git',
    );
    expect(api.calls('POST', /^\/repos$/)[0]?.body).toEqual({
      path: '/work/docs-plain',
      tags: ['docs', 'wiki'],
    });

    // git init says what it does and runs only after its own confirmation.
    const done = page.getByRole('dialog', { name: 'Đã thêm repository' });
    await done.getByRole('button', { name: /^Khởi tạo git/ }).click();
    const init = page.getByRole('dialog', { name: 'Khởi tạo git cho docs-plain' });
    await expect(init.getByRole('list', { name: 'Tác dụng của git init' })).toContainText('.git');
    await expect(init.getByRole('list', { name: 'Tác dụng của git init' })).toContainText(
      'Không sửa, không xóa, không commit',
    );
    await expect(init.getByRole('button', { name: 'Quay lại' })).toBeFocused();
    expect(api.calls('POST', /\/init$/)).toHaveLength(0);
    await init.getByLabel(/^Tên nhánh khởi tạo/).fill('bad name');
    await expect(init).toContainText('không được chứa khoảng trắng');
    await expect(init.getByRole('button', { name: 'Khởi tạo git (git init)' })).toBeDisabled();
    await init.getByLabel(/^Tên nhánh khởi tạo/).fill('trunk');
    await init.getByRole('button', { name: 'Khởi tạo git (git init)' }).click();
    await expect(page.getByRole('dialog', { name: 'Đã thêm repository' })).toContainText(
      'Đây là repository Git',
    );
    expect(api.calls('POST', /^\/repos\/r-new-1\/init$/)[0]?.body).toEqual({
      initialBranch: 'trunk',
    });

    await page.getByRole('button', { name: 'Mở repository' }).click();
    await expect(page).toHaveURL(/\/repositories\/r-new-1$/);
    await expect(page.locator('.dwp-repobar-name')).toHaveText('docs-plain');
    await expect(page.getByText('Working tree sạch: không có thay đổi nào.')).toBeVisible();
  });

  test('explains a duplicate folder and a folder the portal refuses', async ({ page }) => {
    await installMock(page, seeded());
    await page.goto('/repositories');
    await page.getByRole('button', { name: 'Thêm repository' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Thêm repository' });
    await dialog.getByLabel(/^Đường dẫn thư mục/).fill(alpha.path);
    await dialog.getByRole('button', { name: 'Thêm vào danh sách' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Thư mục này đã được đăng ký');
    await dialog.getByLabel(/^Đường dẫn thư mục/).fill('/etc');
    await dialog.getByRole('button', { name: 'Thêm vào danh sách' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Đường dẫn không được phép');
    await dialog.getByLabel(/^Đường dẫn thư mục/).fill('/work/missing-dir');
    await dialog.getByRole('button', { name: 'Thêm vào danh sách' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Đường dẫn không hợp lệ');
  });

  test('git init from the list row is confirmed first and refreshes the row', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/repositories');
    await page.getByRole('button', { name: /^Khởi tạo git/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Khởi tạo git cho notes-plain' });
    await expect(dialog).toContainText('/work/notes-plain');
    await dialog.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();
    expect(api.calls('POST', /\/init$/)).toHaveLength(0);

    await page.getByRole('button', { name: /^Khởi tạo git/ }).click();
    await page
      .getByRole('dialog', { name: 'Khởi tạo git cho notes-plain' })
      .getByRole('button', { name: 'Khởi tạo git (git init)' })
      .click();
    await expect.poll(() => api.calls('POST', /^\/repos\/r-notes\/init$/).length).toBe(1);
    expect(api.calls('POST', /^\/repos\/r-notes\/init$/)[0]?.body).toEqual({});
    await expect(page.getByRole('button', { name: /^Khởi tạo git/ })).toHaveCount(0);
  });
});

test.describe('clone from a remote (mocked API)', () => {
  async function openClone(page: Page) {
    await page.goto('/repositories');
    await page.getByRole('button', { name: 'Clone từ remote' }).first().click();
    return page.getByRole('dialog', { name: 'Clone từ remote' });
  }

  async function fillClone(
    dialog: ReturnType<Page['getByRole']>,
    url = 'git@github.com:acme/app.git',
  ) {
    await dialog.getByLabel(/^URL repository/).fill(url);
    await dialog.getByLabel(/^Thư mục cha/).fill('/work');
  }

  test('validates the URL and folder before any request', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    const dialog = await openClone(page);

    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();
    await expect(dialog).toContainText('Nhập URL của repository.');
    await expect(dialog).toContainText('Nhập đường dẫn thư mục.');

    await fillClone(dialog, 'https://user:secret@github.com/acme/app.git');
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();
    await expect(dialog).toContainText('URL không được chứa mật khẩu');
    await dialog.getByLabel(/^URL repository/).fill('https://token@github.com/acme/app.git');
    await expect(dialog).toContainText('không được chứa token/tên đăng nhập');
    await dialog.getByLabel(/^URL repository/).fill('http://github.com/acme/app.git');
    await expect(dialog).toContainText('Chỉ hỗ trợ https://, ssh:// và file://.');
    await dialog.getByLabel(/^URL repository/).fill('ext::sh -c evil');
    await expect(dialog).toContainText('transport helper');
    await dialog.getByLabel(/^Độ sâu/).fill('0');
    await expect(dialog).toContainText('từ 1 đến 1.000.000');
    expect(api.calls('POST', /^\/repos\/clone$/)).toHaveLength(0);

    await dialog.getByLabel(/^URL repository/).fill('git@github.com:acme/app.git');
    await dialog.getByLabel(/^Độ sâu/).fill('');
    await expect(dialog).toContainText('Sẽ clone vào: /work/app');
    await expect(dialog).toContainText('Portal không hỏi và không lưu mật khẩu');
  });

  test('shows progress by phase, cancels, and cleans up', async ({ page }) => {
    const api = seeded();
    api.cloneFrozenStep = 2;
    await installMock(page, api);
    const dialog = await openClone(page);
    await fillClone(dialog);
    await dialog.getByLabel(/^Nhánh/).fill('develop');
    await dialog.getByLabel(/^Độ sâu/).fill('1');
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();

    expect(api.calls('POST', /^\/repos\/clone$/)[0]?.body).toEqual({
      url: 'git@github.com:acme/app.git',
      parentDir: '/work',
      branch: 'develop',
      depth: 1,
    });
    await expect(dialog.getByText('Receiving objects: 70%')).toBeVisible();
    await expect(dialog.getByRole('progressbar')).toBeVisible();
    await expect(dialog).toContainText('→ /work/app · nhánh develop · depth 1');
    // The dialog polls the job while it runs.
    await expect
      .poll(() => api.calls('GET', /^\/repos\/clone\/job-1$/).length)
      .toBeGreaterThanOrEqual(2);

    await dialog.getByRole('button', { name: 'Hủy clone', exact: true }).click();
    // Cancelling deletes the half-cloned directory, so it asks first and names it.
    await expect(page.getByText(/Thư mục đích .* do clone tạo ra sẽ bị xóa/)).toBeVisible();
    await page.getByRole('button', { name: 'Hủy clone và xóa thư mục' }).click();
    await expect(dialog.getByText('Clone đã bị hủy')).toBeVisible();
    expect(api.calls('POST', /^\/repos\/clone\/job-1\/cancel$/)).toHaveLength(1);
    await expect(dialog.getByRole('button', { name: 'Hủy clone' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Quay lại biểu mẫu' }).click();
    await expect(dialog.getByLabel(/^URL repository/)).toHaveValue('git@github.com:acme/app.git');
  });

  test('a finished clone is registered (also as a project) and opens', async ({ page }) => {
    const api = seeded();
    api.cloneStepMs = 120;
    await installMock(page, api);
    const dialog = await openClone(page);
    await fillClone(dialog);
    await dialog.getByLabel(/^Tên hiển thị/).fill('Ứng dụng');
    await dialog.getByRole('checkbox', { name: 'Đăng ký thành project sau khi clone' }).check();
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();
    expect(api.calls('POST', /^\/repos\/clone$/)[0]?.body).toMatchObject({
      name: 'Ứng dụng',
      asProject: {},
    });
    await expect(dialog.getByText('Đã clone xong')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Mở project' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Mở repository' }).click();
    await expect(page).toHaveURL(/\/repositories\/r-clone-job-1$/);
    await expect(page.locator('.dwp-repobar-name')).toHaveText('Ứng dụng');
  });

  test('closing the dialog keeps the clone running on the list, which follows it to the end', async ({
    page,
  }) => {
    const api = seeded();
    api.cloneFrozenStep = 1;
    await installMock(page, api);
    const dialog = await openClone(page);
    await fillClone(dialog);
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();
    await expect(dialog.getByText('Receiving objects: 20%')).toBeVisible();
    await dialog.getByRole('button', { name: 'Đóng (clone chạy nền)' }).click();

    const banner = page
      .getByRole('region')
      .or(page.locator('section'))
      .filter({
        has: page.getByRole('heading', { level: 2, name: 'Clone từ remote' }),
      });
    await expect(banner.getByText('Receiving objects: 20%')).toBeVisible();
    api.cloneFrozenStep = null;
    api.cloneStepMs = 100;
    await expect(banner.getByText('Đã clone xong')).toBeVisible({ timeout: 20_000 });
    // The new repository joins the list without a reload.
    await expect(page.getByRole('button', { name: 'app', exact: true })).toBeVisible();
    await banner.getByRole('button', { name: 'Ẩn' }).click();
    await expect(banner).toHaveCount(0);
  });

  test('authentication, network and start errors come in Vietnamese with what to do', async ({
    page,
  }) => {
    const api = seeded();
    api.cloneStepMs = 100;
    api.cloneOutcome = {
      fail: {
        code: 'AUTH_FAILED',
        message: 'denied',
        stderr: 'git@github.com: Permission denied (publickey).',
      },
    };
    await installMock(page, api);
    const dialog = await openClone(page);
    await fillClone(dialog);
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();
    const alert = dialog.getByRole('alert').filter({ hasText: 'Remote từ chối xác thực' });
    await expect(alert).toContainText('ssh key');
    await expect(alert).toContainText('credential helper');
    await expect(alert).toContainText('không lưu');
    await expect(alert).toContainText('Permission denied (publickey)');
    await expect(dialog.getByText('Clone thất bại')).toBeVisible();

    api.cloneOutcome = { fail: { code: 'REMOTE_UNREACHABLE', message: 'x' } };
    await dialog.getByRole('button', { name: 'Quay lại biểu mẫu' }).click();
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();
    await expect(
      dialog.getByRole('alert').filter({ hasText: 'Không kết nối được remote' }),
    ).toBeVisible();

    await dialog.getByRole('button', { name: 'Quay lại biểu mẫu' }).click();
    api.cloneStartError = {
      status: 409,
      code: 'CONFLICT',
      errorCode: 'TARGET_EXISTS',
      message: 'exists',
    };
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();
    await expect(
      dialog.getByRole('alert').filter({ hasText: 'Thư mục đích đã tồn tại' }),
    ).toBeVisible();
    api.cloneStartError = {
      status: 422,
      code: 'VALIDATION_FAILED',
      errorCode: 'INVALID_URL',
      message: 'bad',
    };
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();
    await expect(
      dialog.getByRole('alert').filter({ hasText: 'URL không hợp lệ hoặc không an toàn' }),
    ).toBeVisible();
  });
});

test.describe('repository detail (mocked API)', () => {
  test('shows the record, refreshes it, edits it and removes it from the list without touching files', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await openInfo(page);
    await expect(infoPopover(page).getByText(alpha.path, { exact: true })).toBeVisible();
    await expect(infoPopover(page).getByText('Giao diện web')).toBeVisible();
    await page.keyboard.press('Escape');

    await repoMenu(page, 'Làm mới trạng thái');
    await expect.poll(() => api.calls('POST', /^\/repos\/r-alpha\/refresh$/).length).toBe(1);

    await repoMenu(page, 'Sửa thông tin');
    const edit = page.getByRole('dialog', { name: 'Sửa thông tin alpha-web' });
    await edit.getByLabel(/^Tên hiển thị/).fill('alpha-frontend');
    await edit.getByLabel('Tag', { exact: true }).fill('web, ui');
    await edit.getByRole('button', { name: 'Lưu' }).click();
    await expect(repoName(page)).toHaveText('alpha-frontend');
    expect(api.calls('PATCH', /^\/repos\/r-alpha$/)[0]?.body).toEqual({
      name: 'alpha-frontend',
      description: 'Giao diện web',
      tags: ['web', 'ui'],
    });

    await repoMenu(page, /^Xóa khỏi danh sách/);
    const remove = page.getByRole('dialog', { name: 'Xóa alpha-frontend khỏi danh sách?' });
    await expect(remove).toContainText('Chỉ xóa bản ghi trong portal');
    await expect(remove).toContainText('được giữ nguyên');
    await expect(remove.getByRole('button', { name: 'Giữ lại' })).toBeFocused();
    await remove.getByRole('button', { name: 'Giữ lại' }).click();
    expect(api.calls('DELETE', /^\/repos\//)).toHaveLength(0);

    await repoMenu(page, /^Xóa khỏi danh sách/);
    await page
      .getByRole('dialog', { name: 'Xóa alpha-frontend khỏi danh sách?' })
      .getByRole('button', { name: 'Xóa khỏi danh sách' })
      .click();
    await expect(page).toHaveURL(/\/repositories$/);
    expect(api.calls('DELETE', /^\/repos\/r-alpha$/)).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'alpha-frontend', exact: true })).toHaveCount(0);
  });

  test('a missing folder, an unknown repository and a project link', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/repositories/r-gone');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Thư mục không còn tồn tại' }),
    ).toBeVisible();
    await page.goto('/repositories/r-unknown');
    await expect(page.getByText('Không tìm thấy repository')).toBeVisible();
    await page.getByRole('button', { name: 'Danh sách repository' }).click();
    await expect(page).toHaveURL(/\/repositories$/);

    await page.goto('/repositories/r-alpha');
    await openInfo(page);
    await expect(infoPopover(page).getByText('Project dùng thư mục này')).toBeVisible();
    await infoPopover(page).getByRole('button', { name: 'alpha-web' }).click();
    await expect(page).toHaveURL(/\/projects\/p-alpha$/);
  });

  test('the selected tab is kept in the URL and tabs move with the arrow keys', async ({
    page,
  }) => {
    await installMock(page, seeded());
    await openRepo(page);
    await tab(page, 'Thay đổi').focus();
    await page.keyboard.press('ArrowRight');
    await expect(tab(page, 'Lịch sử')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'Lịch sử')).toBeFocused();
    await page.keyboard.press('End');
    await expect(tab(page, 'Nâng cao')).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/tab=advanced/);
    await page.reload();
    await expect(tab(page, 'Nâng cao')).toHaveAttribute('aria-selected', 'true');
    // A section of a tab is in the URL too.
    await page
      .locator('.dwp-repo-sections label.ant-radio-button-wrapper')
      .filter({ hasText: /^Nguy hiểm$/ })
      .click();
    await expect(page).toHaveURL(/tab=advanced&section=danger/);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Force push…' })).toBeVisible();
  });

  test('old ?tab= links open the tab and section that now hold them', async ({ page }) => {
    // Four full page loads of the workbench: more than the default 30s on a loaded machine.
    test.setTimeout(120_000);
    await installMock(page, seeded());
    const cases: Array<{ old: string; tab: string; visible: () => Promise<void> }> = [
      {
        old: 'danger',
        tab: 'Nâng cao',
        visible: () => expect(page.getByRole('button', { name: 'Force push…' })).toBeVisible(),
      },
      {
        old: 'remotes',
        tab: 'Nhánh',
        visible: () =>
          expect(page.getByText('fetch: https://***@github.com/acme/alpha.git')).toBeVisible(),
      },
      {
        old: 'tags',
        tab: 'Nhánh',
        visible: () => expect(page.getByRole('form', { name: 'Tạo tag' })).toBeVisible(),
      },
      {
        old: 'graph',
        tab: 'Lịch sử',
        visible: () =>
          expect(page.getByRole('grid', { name: 'Đồ thị lịch sử commit' })).toBeVisible(),
      },
    ];
    for (const item of cases) {
      await page.goto(`/repositories/r-alpha?tab=${item.old}`);
      await expect(tab(page, item.tab)).toHaveAttribute('aria-selected', 'true');
      await item.visible();
    }
    // The old sync tab opens the drawer over the first tab.
    await page.goto('/repositories/r-alpha?tab=sync');
    await expect(page.getByRole('dialog', { name: 'Đồng bộ' })).toBeVisible();
    await expect(tab(page, 'Thay đổi')).toHaveAttribute('aria-selected', 'true');
    // The tab strip has six tabs at most; Conflicts only when there is something to resolve.
    await page.goto('/repositories/r-alpha');
    await expect(page.getByRole('tab')).toHaveCount(5);
    await expect(tab(page, 'Xung đột')).toHaveCount(0);
  });

  test('commit options: empty commit and Signed-off-by; a repository in the middle of a rebase is flagged', async ({
    page,
  }) => {
    const api = seeded();
    api.repoStates.set('r-alpha', {
      state: 'rebasing',
      conflicted: true,
      canContinue: false,
      canSkip: true,
      canAbort: true,
      interactive: true,
      step: 2,
      total: 5,
      head: 'abc1234',
      branch: 'main',
      onto: 'def5678',
      oursLabel: 'nhánh đích',
      theirsLabel: 'commit đang áp dụng',
    });
    await installMock(page, api);
    await openRepo(page);
    const banner = page
      .getByRole('alert')
      .filter({ hasText: 'Repository đang rebase dở (bước 2/5)' });
    await expect(banner).toContainText('Giải quyết xung đột');
    // The rebase left open also makes the Conflicts tab appear.
    await expect(tab(page, 'Xung đột')).toBeVisible();

    await page.getByRole('button', { name: /^Bỏ stage tất cả/ }).click();
    await expect(page.getByText(/^0 đã stage/)).toBeVisible();
    await page.getByLabel('Thông điệp commit').fill('chore: trống');
    await expect(page.getByRole('button', { name: /^Commit \(/ })).toBeDisabled();
    await page.getByRole('button', { name: /^Tùy chọn commit/ }).click();
    await page.getByRole('checkbox', { name: /Cho phép commit rỗng/ }).check();
    await page.getByRole('checkbox', { name: 'Thêm dòng Signed-off-by' }).check();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Commit \(/ }).click();
    await expect(toast(page, 'Đã commit')).toBeVisible();
    expect(api.calls('POST', /^\/repos\/r-alpha\/git\/commit$/)[0]?.body).toEqual({
      message: 'chore: trống',
      amend: false,
      allowEmpty: true,
      signoff: true,
    });
  });
});

test.describe('fetch, pull and push never guess (mocked API)', () => {
  const syncCalls = (api: ReposApi, route: string) =>
    api.calls('POST', new RegExp(`^/repos/r-alpha/git/${route}$`));

  test('every network button waits for an explicit remote (and branch); there is no "fetch all"', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await openSync(page);

    await expect(
      page
        .getByRole('dialog', { name: 'Đồng bộ' })
        .getByRole('button', { name: /tất cả|--all|fetch all/i }),
    ).toHaveCount(0);
    for (const name of ['Fetch', 'Pull', 'Push']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
    }
    await expect(page.getByRole('button', { name: 'Force push…' })).toBeDisabled();
    await expect(page.getByText('Chọn remote.').first()).toBeVisible();
    await expect(page.getByText('đi trước 1 commit so với origin/main').first()).toBeVisible();

    await chooseOption(page, '#sync-remote', 'origin');
    await expect(page.getByRole('button', { name: 'Fetch', exact: true })).toBeEnabled();
    // Pull and push also need a branch.
    await expect(page.getByRole('button', { name: 'Pull', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Push', exact: true })).toBeDisabled();
    await expect(page.getByText('Chọn nhánh.').first()).toBeVisible();
    expect(syncCalls(api, 'fetch')).toHaveLength(0);
    expect(syncCalls(api, 'pull')).toHaveLength(0);
    expect(syncCalls(api, 'push')).toHaveLength(0);
  });

  test('fetch, pull (ff-only and merge) and push send exactly what was chosen', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await openSync(page);
    await chooseOption(page, '#sync-remote', 'origin');

    await page.getByRole('button', { name: 'Fetch', exact: true }).click();
    await expect(toast(page, 'Đã fetch origin')).toBeVisible();
    expect(syncCalls(api, 'fetch')[0]?.body).toEqual({
      remote: 'origin',
      tags: false,
      prune: false,
    });

    await chooseOption(page, '#sync-fetch-branch', 'develop');
    await page.getByRole('checkbox', { name: 'Kèm tag' }).first().check();
    await page.getByRole('button', { name: 'Fetch', exact: true }).click();
    await expect.poll(() => syncCalls(api, 'fetch').length).toBe(2);
    expect(syncCalls(api, 'fetch')[1]?.body).toEqual({
      remote: 'origin',
      branch: 'develop',
      tags: true,
      prune: false,
    });

    await chooseOption(page, '#sync-pull-branch', 'main');
    await page.getByRole('button', { name: 'Pull', exact: true }).click();
    await expect(toast(page, 'Đã pull origin/main (ff-only)')).toBeVisible();
    expect(syncCalls(api, 'pull')[0]?.body).toEqual({
      remote: 'origin',
      branch: 'main',
      mode: 'ff-only',
    });
    await page.getByRole('radio', { name: /^Merge/ }).check();
    await page.getByRole('button', { name: 'Pull', exact: true }).click();
    await expect.poll(() => syncCalls(api, 'pull').length).toBe(2);
    expect(syncCalls(api, 'pull')[1]?.body).toMatchObject({ mode: 'merge' });

    await chooseOption(page, '#sync-push-branch', 'main');
    await page.getByRole('checkbox', { name: 'Đặt upstream' }).check();
    await page.getByRole('button', { name: 'Push', exact: true }).click();
    await expect(toast(page, 'Đã push main lên origin')).toBeVisible();
    expect(syncCalls(api, 'push')[0]?.body).toEqual({
      remote: 'origin',
      branch: 'main',
      setUpstream: true,
      tags: false,
    });
    await expect(page.getByText('Đồng bộ với origin/main').first()).toBeVisible();
  });

  test('a branch that is not listed can be typed; the server rejects an unknown one in words', async ({
    page,
  }) => {
    await installMock(page, seeded());
    await openRepo(page);
    await openSync(page);
    await chooseOption(page, '#sync-remote', 'origin');
    await page.locator('#sync-pull-branch').fill('khong-co');
    await page
      .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')
      .filter({ hasText: 'khong-co' })
      .first()
      .click();
    await page.getByRole('button', { name: 'Pull', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Không tìm thấy nhánh' })).toContainText(
      'không có trên remote',
    );
  });

  test('pull by rebase and force push only start the confirmation; nothing runs without the token', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await openSync(page);
    await chooseOption(page, '#sync-remote', 'origin');
    await chooseOption(page, '#sync-pull-branch', 'main');
    await page.getByRole('radio', { name: /^Rebase/ }).check();
    await page.getByRole('button', { name: 'Pull (rebase)…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Pull bằng rebase' });
    await expect(dialog).toContainText('Pull origin/main bằng rebase');
    expect(syncCalls(api, 'pull')).toHaveLength(0);
    expect(api.calls('POST', /operations\/describe$/)[0]?.body).toEqual({
      operation: 'pull',
      remote: 'origin',
      branch: 'main',
      mode: 'rebase',
    });
    await dialog.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();
    expect(api.calls('POST', /operations\/execute$/)).toHaveLength(0);

    await page.getByRole('button', { name: 'Pull (rebase)…' }).click();
    await page
      .getByRole('dialog', { name: 'Xác nhận: Pull bằng rebase' })
      .getByRole('button', { name: 'Pull bằng rebase', exact: true })
      .click();
    await expect.poll(() => api.calls('POST', /operations\/execute$/).length).toBe(1);
    expect(api.calls('POST', /operations\/execute$/)[0]?.body).toMatchObject({
      operation: 'pull',
      mode: 'rebase',
      confirmation: { token: expect.any(String) },
    });
    expect(syncCalls(api, 'pull')).toHaveLength(0);

    await chooseOption(page, '#sync-push-branch', 'main');
    await page.getByRole('button', { name: 'Force push…' }).click();
    await expect(page.getByRole('dialog', { name: 'Xác nhận: Force push' })).toContainText(
      'Force push main lên origin',
    );
    await page.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();
    expect(api.calls('POST', /operations\/execute$/)).toHaveLength(1);
  });

  test('authentication, connection and rejected pushes explain themselves', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await openSync(page);
    await chooseOption(page, '#sync-remote', 'origin');

    api.networkFailure = 'AUTH_FAILED';
    await page.getByRole('button', { name: /^(loading )?Fetch$/ }).click();
    const auth = page.getByRole('alert').filter({ hasText: 'Remote từ chối xác thực' });
    await expect(auth).toContainText('ssh key');
    await expect(auth).toContainText('credential helper');
    await expect(auth).toContainText('không lưu và không hỏi mật khẩu');
    await expect(auth).toContainText('Permission denied (publickey)');

    api.networkFailure = 'REMOTE_UNREACHABLE';
    await page.getByRole('button', { name: /^(loading )?Fetch$/ }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Không kết nối được remote' }),
    ).toBeVisible();

    await chooseOption(page, '#sync-push-branch', 'main');
    api.pushRejected = true;
    await page.getByRole('button', { name: 'Push', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Git báo lỗi' })).toContainText(
      'non-fast-forward',
    );
  });

  test('a repository without remotes says how to get one', async ({ page }) => {
    const api = seeded();
    api.repo('r-alpha').remotes = [];
    await installMock(page, api);
    await openRepo(page);
    await openSync(page);
    await expect(page.getByText('Chưa có remote để đồng bộ')).toBeVisible();
  });
});

test.describe('remotes, branches and tags (mocked API)', () => {
  test('remotes: validated add, rename, change URL, and a confirmed removal; URLs stay masked', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await openSection(page, 'Nhánh', 'Remote');
    await expect(page.getByText('fetch: https://***@github.com/acme/alpha.git')).toBeVisible();
    expect(await page.content()).not.toContain('ghp_secrettoken');

    const form = page.getByRole('form', { name: 'Thêm remote' });
    await form.getByLabel(/^Tên remote/).fill('origin');
    await form.getByLabel(/^URL(\s*\*)?$/).fill('https://tok:pw@host/a.git');
    await form.getByRole('button', { name: 'Thêm remote' }).click();
    await expect(form).toContainText('Đã có remote tên này.');
    await expect(form).toContainText('URL không được chứa mật khẩu');
    expect(api.calls('POST', /\/git\/remotes$/)).toHaveLength(0);

    await form.getByLabel(/^Tên remote/).fill('upstream');
    await form.getByLabel(/^URL(\s*\*)?$/).fill('git@github.com:org/alpha.git');
    await form.getByRole('button', { name: 'Thêm remote' }).click();
    await expect(page.getByText('fetch: git@github.com:org/alpha.git')).toBeVisible();
    expect(api.calls('POST', /^\/repos\/r-alpha\/git\/remotes$/)[0]?.body).toEqual({
      name: 'upstream',
      url: 'git@github.com:org/alpha.git',
    });

    await page.getByRole('button', { name: 'Đổi tên remote upstream' }).click();
    const rename = page.getByRole('group', { name: 'Tên mới của upstream' });
    await rename.getByLabel('Tên mới').fill('org');
    await rename.getByRole('button', { name: 'Lưu' }).click();
    await expect(page.getByRole('button', { name: 'Đổi tên remote org' })).toBeVisible();
    expect(api.calls('POST', /remotes\/upstream\/rename$/)[0]?.body).toEqual({ newName: 'org' });

    await page.getByRole('button', { name: 'Đổi URL fetch của org' }).click();
    const url = page.getByRole('group', { name: 'URL fetch mới của org' });
    await url.getByLabel('URL fetch mới').fill('ext::sh -c evil');
    await expect(url).toContainText('transport helper');
    await expect(url.getByRole('button', { name: 'Lưu' })).toBeDisabled();
    await url.getByLabel('URL fetch mới').fill('https://github.com/org/alpha.git');
    await url.getByRole('button', { name: 'Lưu' }).click();
    await expect(page.getByText('fetch: https://github.com/org/alpha.git')).toBeVisible();
    expect(api.calls('POST', /remotes\/org\/url$/)[0]?.body).toEqual({
      url: 'https://github.com/org/alpha.git',
      push: false,
    });

    // Removal rewrites the remote's tracking branches: described, then confirmed with a token.
    await page.getByRole('button', { name: 'Xóa remote org' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Xóa remote' });
    await expect(dialog).toContainText('Xóa remote org');
    await expect(dialog).toContainText('tracking branch');
    expect(api.calls('POST', /operations\/execute$/)).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Xóa remote', exact: true }).click();
    await expect.poll(() => api.calls('POST', /operations\/execute$/).length).toBe(1);
    expect(api.calls('POST', /operations\/execute$/)[0]?.body).toMatchObject({
      operation: 'remoteRemove',
      name: 'org',
      confirmation: { token: expect.any(String) },
    });
    await expect(page.getByRole('button', { name: 'Đổi tên remote org' })).toHaveCount(0);
  });

  test('branches: rename, upstream, safe delete asks first, force delete needs the token', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await tab(page, 'Nhánh').click();

    await page.getByRole('button', { name: 'Đổi tên nhánh feature/login' }).click();
    const rename = page.getByRole('group', { name: 'Đổi tên nhánh feature/login' });
    // While the button's loading icon fades out its accessible name still starts with "loading".
    await rename.getByLabel('Tên mới').fill('main');
    await expect(rename.getByRole('button', { name: /Đổi tên$/ })).toBeEnabled();
    await rename.getByRole('button', { name: /Đổi tên$/ }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Tên đã được dùng' })).toBeVisible();
    await rename.getByLabel('Tên mới').fill('feature/signin');
    await rename.getByRole('button', { name: /Đổi tên$/ }).click();
    await expect(page.getByText('feature/signin', { exact: true }).first()).toBeVisible();
    expect(api.calls('POST', /branches\/rename$/).at(-1)?.body).toEqual({
      from: 'feature/login',
      to: 'feature/signin',
    });

    await page.getByRole('button', { name: 'Đặt upstream cho feature/signin' }).click();
    const upstream = page.getByRole('group', { name: 'Upstream của feature/signin' });
    await expect(upstream.getByRole('button', { name: 'Đặt upstream' })).toBeDisabled();
    await chooseOption(page, '[aria-label="Remote của upstream"]', 'origin');
    await chooseOption(page, '[aria-label="Nhánh remote của upstream"]', 'develop');
    await upstream.getByRole('button', { name: 'Đặt upstream' }).click();
    expect(api.calls('POST', /branches\/upstream$/)[0]?.body).toEqual({
      branch: 'feature/signin',
      remote: 'origin',
      remoteBranch: 'develop',
    });

    // The safe delete is guarded by a popconfirm; nothing is sent before it is confirmed.
    await page.getByRole('button', { name: 'Xóa nhánh feature/signin', exact: true }).click();
    await expect(page.getByText('Chỉ xóa được nhánh đã merge')).toBeVisible();
    expect(api.calls('POST', /operations\/execute$/)).toHaveLength(0);
    await page.getByRole('button', { name: 'Giữ lại' }).click();
    await page.getByRole('button', { name: 'Xóa nhánh feature/signin (force)' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Xóa nhánh (force)' });
    await expect(dialog).toContainText('feature/signin');
    await dialog.getByRole('button', { name: 'Xóa nhánh (force)', exact: true }).click();
    await expect.poll(() => api.calls('POST', /operations\/execute$/).length).toBe(1);
    await expect(page.getByText('feature/signin', { exact: true })).toHaveCount(0);
  });

  test('tags: lightweight and annotated, duplicates, local delete, and push to a chosen remote', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await openSection(page, 'Nhánh', 'Tag');
    await expect(page.getByText('Annotated').first()).toBeVisible();
    await expect(page.getByText('Nhẹ (lightweight)').first()).toBeVisible();

    const form = page.getByRole('form', { name: 'Tạo tag' });
    await form.getByLabel(/^Tên tag/).fill('v1.0.0');
    await form.getByRole('button', { name: 'Tạo tag' }).click();
    await expect(form).toContainText('Đã có tag tên này.');
    await form.getByLabel(/^Tên tag/).fill('bad name');
    await form.getByRole('button', { name: 'Tạo tag' }).click();
    await expect(form).toContainText('không được chứa khoảng trắng');
    expect(api.calls('POST', /git\/tags$/)).toHaveLength(0);

    await form.getByLabel(/^Tên tag/).fill('v2.0.0');
    await form.getByRole('button', { name: 'Tạo tag' }).click();
    await expect(page.getByRole('list', { name: /^Tag/ }).getByText('v2.0.0')).toBeVisible();
    expect(api.calls('POST', /git\/tags$/)[0]?.body).toEqual({ name: 'v2.0.0' });

    await form.getByLabel(/^Tên tag/).fill('v2.1.0');
    await form.getByLabel(/^Tại/).fill('main');
    await form.getByRole('checkbox', { name: /^Tag annotated/ }).check();
    await form.getByRole('button', { name: 'Tạo tag' }).click();
    await expect(form).toContainText('Tag annotated cần thông điệp.');
    await form.getByLabel(/^Thông điệp/).fill('Bản 2.1');
    await form.getByRole('button', { name: 'Tạo tag' }).click();
    await expect.poll(() => api.calls('POST', /git\/tags$/).length).toBe(2);
    expect(api.calls('POST', /git\/tags$/)[1]?.body).toEqual({
      name: 'v2.1.0',
      ref: 'main',
      message: 'Bản 2.1',
    });

    // Push needs a remote picked first.
    await expect(page.getByRole('button', { name: 'Push tag v2.1.0' })).toBeDisabled();
    await chooseOption(page, '#tag-push-remote', 'origin');
    await page.getByRole('button', { name: 'Push tag v2.1.0' }).click();
    expect(api.calls('POST', /tags\/push$/)[0]?.body).toEqual({ remote: 'origin', name: 'v2.1.0' });
    await expect(toast(page, 'Đã push tag v2.1.0 lên origin')).toBeVisible();

    await page.getByRole('button', { name: 'Xóa tag v2.1.0' }).click();
    await expect(page.getByText('Chỉ xóa tag trong repository này')).toBeVisible();
    expect(api.calls('POST', /tags\/delete$/)).toHaveLength(0);
    await page.getByRole('button', { name: 'Xóa tag', exact: true }).click();
    await expect.poll(() => api.calls('POST', /tags\/delete$/).length).toBe(1);
    await expect(page.getByRole('list', { name: /^Tag/ }).getByText('v2.1.0')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------
// Visual + a11y matrix
// ---------------------------------------------------------------------------

for (const colorScheme of ['dark', 'light'] as const) {
  test(`repositories: ${colorScheme} across viewports (overflow + axe)`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(900_000);
    const errors = captureRuntimeErrors(page);
    const api = seeded(12);
    api.cloneFrozenStep = 2;
    api.repo('r-alpha').remotes.push({ name: 'upstream', url: 'git@github.com:org/alpha.git' });
    await installMock(page, api);
    await page.emulateMedia({ colorScheme });

    const screens: Array<{ name: string; path: string; ready: () => Promise<void> }> = [
      {
        name: 'list',
        path: '/repositories?pageSize=10',
        ready: async () => {
          await expect(page.getByRole('button', { name: 'alpha-web', exact: true })).toBeVisible();
          await expect(pager(page)).toBeVisible();
        },
      },
      {
        name: 'list-grid',
        path: '/repositories?view=grid',
        ready: async () => {
          await expect(page.getByRole('button', { name: 'alpha-web', exact: true })).toBeVisible();
        },
      },
      {
        name: 'add-dialog',
        path: '/repositories',
        ready: async () => {
          await page.getByRole('button', { name: 'Thêm repository' }).first().click();
          await expect(page.getByRole('dialog', { name: 'Thêm repository' })).toBeVisible();
        },
      },
      {
        name: 'init-dialog',
        path: '/repositories',
        ready: async () => {
          await page.getByRole('button', { name: /^Khởi tạo git/ }).click();
          await expect(
            page.getByRole('dialog', { name: 'Khởi tạo git cho notes-plain' }),
          ).toBeVisible();
        },
      },
      {
        name: 'clone-progress',
        path: '/repositories',
        ready: async () => {
          await page.getByRole('button', { name: 'Clone từ remote' }).first().click();
          const dialog = page.getByRole('dialog', { name: 'Clone từ remote' });
          await dialog.getByLabel(/^URL repository/).fill('git@github.com:acme/app.git');
          await dialog.getByLabel(/^Thư mục cha/).fill('/work');
          await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();
          await expect(dialog.getByText('Receiving objects: 70%')).toBeVisible();
        },
      },
      {
        name: 'detail-changes',
        path: '/repositories/r-alpha',
        ready: async () => {
          await expect(page.getByRole('tablist', { name: /^Git của / })).toBeVisible();
          await page.locator('.dwp-cfile-select').filter({ hasText: 'app.ts' }).click();
          await expect(page.getByRole('region', { name: 'Diff của src/app.ts' })).toBeVisible();
        },
      },
      {
        name: 'detail-sync',
        path: '/repositories/r-alpha?tab=sync',
        ready: async () => {
          await expect(page.getByRole('dialog', { name: 'Đồng bộ' })).toBeVisible();
          await chooseOption(page, '#sync-remote', 'origin');
          await expect(page.getByRole('button', { name: 'Fetch', exact: true })).toBeEnabled();
        },
      },
      {
        name: 'detail-remotes',
        path: '/repositories/r-alpha?tab=remotes',
        ready: async () => {
          await page.getByRole('button', { name: 'Đổi URL fetch của origin' }).click();
          await expect(page.getByRole('group', { name: 'URL fetch mới của origin' })).toBeVisible();
        },
      },
      {
        name: 'detail-branches',
        path: '/repositories/r-alpha?tab=branches',
        ready: async () => {
          await page.getByRole('button', { name: 'Đặt upstream cho feature/login' }).click();
          await expect(
            page.getByRole('group', { name: 'Upstream của feature/login' }),
          ).toBeVisible();
        },
      },
      {
        name: 'detail-tags',
        path: '/repositories/r-alpha?tab=tags',
        ready: async () => {
          await expect(page.getByText('v1.0.0').first()).toBeVisible();
        },
      },
      {
        name: 'detail-not-git',
        path: '/repositories/r-notes',
        ready: async () => {
          await expect(page.getByRole('button', { name: /^Khởi tạo git/ })).toBeVisible();
        },
      },
      {
        name: 'unregister-dialog',
        path: '/repositories/r-alpha',
        ready: async () => {
          await repoMenu(page, /^Xóa khỏi danh sách/);
          await expect(
            page.getByRole('dialog', { name: 'Xóa alpha-web khỏi danh sách?' }),
          ).toBeVisible();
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

// Keep the Git fixture import used for documentation of the default repository.
void makeGitFixture;
