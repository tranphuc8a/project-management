import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  alpha,
  beta,
  captureRuntimeErrors,
  entry,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  installMock,
  makeExecution,
  mockProject,
  MockApi,
  viewports,
  type MockProject,
} from './support';
import {
  allProcesses,
  makeListener,
  processFixtures,
  ProcessPortsApi,
} from './processes-ports-support';

// ---------------------------------------------------------------------------
// Shared list frame (design-system/ListView) and the Projects management screens.
// Mocked API only: the real-server journeys live in the *-real specs.
// ---------------------------------------------------------------------------

const languages = ['TypeScript', 'Python', 'Go', 'Rust'];

function manyProjects(count: number): MockProject[] {
  return Array.from({ length: count }, (_, index) => {
    const number = String(index + 1).padStart(2, '0');
    return mockProject({
      id: `p-${number}`,
      name: `proj-${number}`,
      language: languages[index % languages.length] ?? null,
      framework: index % 2 === 0 ? 'Express' : null,
      tags: index % 3 === 0 ? ['web', 'frontend'] : ['api'],
      description: `Dịch vụ số ${number}: mô tả đủ dài để thẻ cỡ lớn phải cắt dòng thay vì tràn ra ngoài khung.`,
      defaultPort: 3000 + index,
      updatedAt: 1_700_000_000_000 + index * 60_000,
      actions: [
        { id: `a-${number}-build`, category: 'build', name: 'Build' },
        { id: `a-${number}-run`, category: 'run', name: 'Run' },
      ],
    });
  });
}

const names = (page: Page) => page.getByRole('button', { name: /^proj-\d+$/ });
const frame = (page: Page) => page.locator('.dwp-lv').first();
const pager = (page: Page, label = 'project') =>
  page.getByRole('navigation', { name: `Phân trang ${label}` });
const mode = (page: Page, label: 'Lưới' | 'Danh sách' | 'Chi tiết') =>
  page.getByRole('group', { name: 'Chế độ xem' }).getByRole('button', { name: label });
const sizeLabels = { small: 'Nhỏ', normal: 'Vừa', large: 'Lớn', huge: 'Rất lớn' } as const;
const sizeButton = (page: Page, size: keyof typeof sizeLabels) =>
  page
    .getByRole('group', { name: 'Cỡ hiển thị' })
    .getByRole('button', { name: sizeLabels[size], exact: true });

test.describe('list frame on Projects (mocked API)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test('switches view mode and density, and remembers the choice after a reload', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    await installMock(page, new MockApi(manyProjects(6)));
    await page.goto('/projects');

    // Existing default: the multi-column table.
    await expect(frame(page)).toHaveAttribute('data-mode', 'detail');
    await expect(page.getByRole('table')).toBeVisible();
    await expect(mode(page, 'Chi tiết')).toHaveAttribute('aria-pressed', 'true');

    await mode(page, 'Lưới').click();
    await expect(frame(page)).toHaveAttribute('data-mode', 'grid');
    await expect(page.getByRole('list', { name: 'Danh sách project' })).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(page).toHaveURL(/view=grid/);

    // Density scales the card padding through the --dwp-lv-pad token.
    const padding = async () =>
      frame(page)
        .locator('.dwp-lv-card')
        .first()
        .evaluate((element) => parseFloat(getComputedStyle(element).paddingLeft));
    const measured: Record<string, number> = {};
    for (const label of ['small', 'normal', 'large', 'huge'] as const) {
      await sizeButton(page, label).click();
      await expect(frame(page)).toHaveAttribute('data-size', label);
      await expect(sizeButton(page, label)).toHaveAttribute('aria-pressed', 'true');
      measured[label] = await padding();
    }
    expect(measured.small).toBeLessThan(measured.normal!);
    expect(measured.normal).toBeLessThan(measured.large!);
    expect(measured.large).toBeLessThan(measured.huge!);

    await mode(page, 'Danh sách').click();
    await expect(frame(page)).toHaveAttribute('data-mode', 'list');
    await expect(frame(page).locator('.dwp-lv-row')).toHaveCount(6);

    // A fresh visit without a query string restores the last choice from localStorage.
    await sizeButton(page, 'large').click();
    await page.goto('/projects');
    await expect(frame(page)).toHaveAttribute('data-mode', 'list');
    await expect(frame(page)).toHaveAttribute('data-size', 'large');
    const stored = await page.evaluate(() => localStorage.getItem('dwp.list.projects'));
    expect(JSON.parse(stored ?? '{}')).toMatchObject({ mode: 'list', size: 'large' });
    expect(errors).toEqual([]);
  });

  test('a shared link restores mode, size, page size and filters', async ({ page }) => {
    await installMock(page, new MockApi(manyProjects(30)));
    await page.goto('/projects?view=grid&size=small&pageSize=10&page=2&f_language=Go');
    await expect(frame(page)).toHaveAttribute('data-mode', 'grid');
    await expect(frame(page)).toHaveAttribute('data-size', 'small');
    // 30 projects, every 4th is Go -> 7 matches, so page 2 does not exist and falls back to 1.
    await expect(names(page)).toHaveCount(7);
    await expect(page.getByRole('status').filter({ hasText: '7/30 project' })).toBeVisible();
    await expect(page.getByLabel('Lọc theo ngôn ngữ')).toBeVisible();
  });

  test('pagination: page size, jump to page, URL and Back', async ({ page }) => {
    await installMock(page, new MockApi(manyProjects(30)));
    await page.goto('/projects?pageSize=10');
    await expect(names(page)).toHaveCount(10);
    await expect(names(page).first()).toHaveText('proj-01');
    await expect(pager(page)).toBeVisible();
    await expect(pager(page)).toContainText('1–10 / 30');

    await pager(page).getByTitle('2', { exact: true }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(names(page).first()).toHaveText('proj-11');

    // Back steps to the previous page of the list.
    await page.goBack();
    await expect(names(page).first()).toHaveText('proj-01');
    await expect(page).not.toHaveURL(/page=/);

    const jumper = pager(page).locator('.ant-pagination-options-quick-jumper input');
    await jumper.fill('3');
    await jumper.press('Enter');
    await expect(names(page).first()).toHaveText('proj-21');
    await expect(page).toHaveURL(/page=3/);

    // A page-size change returns to page 1; 25 is the default so it leaves the URL.
    await pager(page).locator('.ant-select').click();
    await page.getByTitle('25 / trang').click();
    await expect(names(page)).toHaveCount(25);
    await expect(names(page).first()).toHaveText('proj-01');
    await expect(page).not.toHaveURL(/pageSize=|page=/);
  });

  test('search and filters narrow the list, reset the page and live in the URL', async ({
    page,
  }) => {
    await installMock(page, new MockApi(manyProjects(30)));
    await page.goto('/projects?pageSize=10&page=3');
    await expect(names(page).first()).toHaveText('proj-21');

    // New search goes back to page 1; the URL carries it.
    await page.getByLabel('Tìm project').fill('proj-1');
    await expect(names(page)).toHaveCount(10);
    await expect(page).toHaveURL(/search=proj-1/);
    await expect(page).not.toHaveURL(/page=/);
    await expect(page.getByRole('status').filter({ hasText: '10/30 project' })).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('Tìm project')).toHaveValue('proj-1');
    await expect(names(page)).toHaveCount(10);

    await page.getByRole('button', { name: /Bỏ lọc/ }).click();
    await expect(names(page)).toHaveCount(10);
    await expect(page.getByLabel('Tìm project')).toHaveValue('');
    await expect(page.getByRole('status').filter({ hasText: '30 project' })).toBeVisible();

    // The last filters are remembered for the next visit without a query string.
    await page.getByLabel('Lọc theo ngôn ngữ').click();
    await page.getByTitle('Python').click();
    await expect(page).toHaveURL(/f_language=Python/);
    await page.goto('/projects');
    await expect(page.getByRole('status').filter({ hasText: /\/30 project/ })).toBeVisible();
    await expect(page.getByLabel('Tìm project')).toHaveValue('');
  });

  test('narrow viewports show rows instead of the wide table', async ({ page }) => {
    await installMock(page, new MockApi(manyProjects(6)));
    await page.setViewportSize({ width: 700, height: 900 });
    await page.goto('/projects?view=detail');
    await expect(frame(page)).toHaveAttribute('data-mode', 'list');
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(mode(page, 'Danh sách')).toHaveAttribute('aria-pressed', 'true');
    await expect(mode(page, 'Chi tiết')).toBeDisabled();
    // The fallback is explained in words and wired with aria-describedby, not only a tooltip.
    const note = page.getByText('Chi tiết chỉ khả dụng từ 769px; đang hiện Danh sách.');
    await expect(note).toBeVisible();
    await expect(mode(page, 'Chi tiết')).toHaveAttribute('aria-describedby', /.+/);
    await expect(page.getByRole('group', { name: 'Chế độ xem' })).toHaveAttribute(
      'aria-describedby',
      /.+/,
    );
    await expectNoHorizontalOverflow(page, 'narrow detail fallback');
    // Back on a wide screen the table returns.
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(frame(page)).toHaveAttribute('data-mode', 'detail');
  });
});

test.describe('project edit, modules and duplicate (mocked API)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test('edit panel validates, saves only the changed fields and shows server errors', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new MockApi(structuredClone([alpha, beta]));
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Chỉnh sửa' }).click();
    const drawer = page.getByRole('dialog', { name: 'Chỉnh sửa project' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByLabel('Tên project')).toHaveValue('alpha-web');
    // Nothing changed yet: nothing to save.
    await expect(drawer.getByRole('button', { name: 'Lưu thay đổi' })).toBeDisabled();

    // Client-side validation: empty name and a working directory outside the project.
    await drawer.getByLabel('Tên project').fill('   ');
    await drawer.getByLabel('Thư mục làm việc').fill('../outside');
    await drawer.getByRole('button', { name: 'Lưu thay đổi' }).click();
    await expect(drawer.getByText('Nhập tên project.')).toBeVisible();
    await expect(
      drawer.getByText('Thư mục làm việc phải nằm trong thư mục project.'),
    ).toBeVisible();
    expect(api.calls('PATCH', /^\/projects\/p-alpha$/)).toHaveLength(0);

    // A directory the server rejects is shown on the field, not swallowed.
    await drawer.getByLabel('Tên project').fill('alpha-renamed');
    await drawer.getByLabel('Thư mục làm việc').fill('src');
    api.patchError = {
      status: 403,
      code: 'PATH_NOT_ALLOWED',
      message: 'The selected project path is not allowed.',
    };
    await drawer.getByRole('button', { name: 'Lưu thay đổi' }).click();
    await expect(drawer.getByText(/Thư mục không được phép/)).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Chỉnh sửa project' })).toBeVisible();

    // Fix it and save: the PATCH body holds exactly what changed.
    await drawer.getByLabel('Thư mục làm việc').fill('/work/alpha-web');
    await drawer.getByLabel('Mô tả').fill('Giao diện chính');
    await drawer.getByLabel('Ngôn ngữ').fill('TypeScript 5');
    await drawer.getByLabel('Cổng mặc định').fill('8080');
    const tags = drawer.getByRole('combobox', { name: 'Tags' });
    await tags.fill('frontend');
    await tags.press('Enter');
    await drawer.getByRole('button', { name: 'Lưu thay đổi' }).click();
    await expect(page.getByRole('dialog', { name: 'Chỉnh sửa project' })).toHaveCount(0);
    const patches = api.calls('PATCH', /^\/projects\/p-alpha$/);
    expect(patches).toHaveLength(2);
    // The rejected attempt carried the directory the server refused.
    expect(patches[0]?.body).toMatchObject({ name: 'alpha-renamed', workingDirectory: 'src' });
    // The corrected directory equals the saved one, so it is not part of the body.
    expect(patches[1]?.body).toEqual({
      name: 'alpha-renamed',
      description: 'Giao diện chính',
      language: 'TypeScript 5',
      defaultPort: 8080,
      tags: ['web', 'frontend'],
    });
    await expect(page.getByRole('heading', { name: 'alpha-renamed', level: 2 })).toBeVisible();
    await expect(page.getByText('Giao diện chính')).toBeVisible();
    expect(errors.filter((error) => !error.includes('403'))).toEqual([]);
  });

  test('leaving the edit panel with unsaved changes asks first', async ({ page }) => {
    await installMock(page, new MockApi(structuredClone([alpha])));
    await page.goto('/projects');
    await page.getByRole('button', { name: 'alpha-web', exact: true }).click();
    await expect(page).toHaveURL(/\/projects\/p-alpha$/);
    await page.getByRole('button', { name: 'Chỉnh sửa' }).click();
    const drawer = page.getByRole('dialog', { name: 'Chỉnh sửa project' });
    await drawer.getByLabel('Tên project').fill('alpha-draft');

    // Browser Back goes through the shell's navigation guard.
    await page.goBack();
    const confirm = page.getByRole('dialog', { name: 'Bỏ thay đổi chưa lưu?' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Tiếp tục chỉnh sửa' }).click();
    await expect(confirm).toBeHidden();
    await expect(page).toHaveURL(/\/projects\/p-alpha$/);
    await expect(drawer.getByLabel('Tên project')).toHaveValue('alpha-draft');

    // Closing the panel is guarded as well; discarding really closes it.
    await drawer.getByRole('button', { name: 'Hủy' }).click();
    await page
      .getByRole('dialog', { name: 'Bỏ thay đổi chưa lưu?' })
      .getByRole('button', { name: 'Bỏ thay đổi' })
      .click();
    await expect(page.getByRole('dialog', { name: 'Chỉnh sửa project' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'alpha-web', level: 2 })).toBeVisible();
  });

  test('the list menu opens the edit panel directly', async ({ page }) => {
    await installMock(page, new MockApi(structuredClone([alpha])));
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Thêm thao tác cho alpha-web' }).click();
    await page.getByRole('menuitem', { name: 'Chỉnh sửa' }).click();
    await expect(page).toHaveURL(/\/projects\/p-alpha\?edit=1$/);
    await expect(page.getByRole('dialog', { name: 'Chỉnh sửa project' })).toBeVisible();
  });

  test('modules: add, edit and delete with confirmation', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    const list = page.getByRole('list', { name: 'Danh sách module' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Modules (1)' })).toBeVisible();

    await page.getByRole('button', { name: 'Thêm module' }).click();
    const dialog = page.getByRole('dialog', { name: 'Thêm module' });
    await dialog.getByRole('button', { name: 'Thêm module' }).click();
    await expect(dialog.getByText('Nhập tên module.')).toBeVisible();
    await dialog.getByLabel('Tên module').fill('api-module');
    await dialog.getByLabel('Thư mục module').fill('../escape');
    await dialog.getByLabel('Loại').fill('service');
    await dialog.getByRole('button', { name: 'Thêm module' }).click();
    await expect(dialog.getByText('Thư mục module phải nằm trong project.')).toBeVisible();
    await dialog.getByLabel('Thư mục module').fill('apps/api');
    await dialog.getByLabel('Cổng mặc định').fill('4000');
    await dialog.getByRole('button', { name: 'Thêm module' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(2);
    expect(api.calls('POST', /\/projects\/p-alpha\/modules$/)[0]?.body).toEqual({
      name: 'api-module',
      path: 'apps/api',
      kind: 'service',
      defaultPort: 4000,
    });

    await page.getByRole('button', { name: 'Sửa module api-module' }).click();
    const edit = page.getByRole('dialog', { name: 'Sửa module api-module' });
    await edit.getByLabel('Tên module').fill('api-v2');
    await edit.getByRole('button', { name: 'Lưu module' }).click();
    await expect(list).toContainText('api-v2');
    expect(api.calls('PATCH', /\/modules\/m-new-\d+$/)).toHaveLength(1);

    await page.getByRole('button', { name: 'Xóa module api-v2' }).click();
    const remove = page.getByRole('dialog', { name: 'Xóa module api-v2?' });
    await expect(remove).toContainText('không bị xóa');
    expect(api.calls('DELETE', /\/modules\//)).toHaveLength(0);
    await remove.getByRole('button', { name: 'Xóa module' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Modules (1)' })).toBeVisible();
    expect(api.calls('DELETE', /\/projects\/p-alpha\/modules\/m-new-\d+$/)).toHaveLength(1);
  });

  test('duplicate and clone are ready but never call a server that lacks the API', async ({
    page,
  }) => {
    const api = new MockApi(structuredClone([alpha]));
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Nhân bản record' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nhân bản record alpha-web' });
    await expect(dialog.getByLabel('Tên bản sao')).toHaveValue('alpha-web (bản sao)');
    await expect(dialog.getByText('Máy chủ chưa hỗ trợ nhân bản record')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Nhân bản record' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Hủy' }).click();

    await page.goto('/projects');
    await page.getByRole('button', { name: 'Clone từ remote' }).click();
    const clone = page.getByRole('dialog', { name: 'Clone từ remote' });
    await expect(clone.getByText('Máy chủ chưa hỗ trợ clone')).toBeVisible();
    await expect(clone.getByRole('button', { name: 'Clone', exact: true })).toBeDisabled();
    expect(api.calls('POST', /\/duplicate$|\/repos\/clone$/)).toHaveLength(0);
  });

  const supported = ['projects.duplicate', 'repos', 'repos.clone', 'git.advanced', 'terminals'];

  test('duplicate with server support copies the record and opens the copy', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.features = supported;
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Nhân bản record' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nhân bản record alpha-web' });
    await dialog.getByRole('button', { name: 'Nhân bản record' }).click();
    await expect(
      dialog.getByText('Nhập đường dẫn tuyệt đối tới thư mục của bản sao.'),
    ).toBeVisible();
    await dialog.getByLabel('Thư mục của bản sao').fill('/work/alpha-web-copy');
    await dialog.getByLabel('Sao chép cả action').uncheck();
    await dialog.getByLabel('Giữ liên kết profile môi trường của action').check();
    await dialog.getByRole('button', { name: 'Nhân bản record' }).click();
    await expect(page).toHaveURL(/\/projects\/p-copy-\d+$/);
    expect(api.calls('POST', /\/projects\/p-alpha\/duplicate$/)[0]?.body).toEqual({
      name: 'alpha-web (bản sao)',
      path: '/work/alpha-web-copy',
      includeModules: true,
      includeActions: false,
      includeTags: true,
      includeEnvProfileLink: true,
    });
  });

  test('duplicate explains server refusals and lists what was skipped', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha, beta]));
    api.features = supported;
    api.duplicateSkipped = [
      { kind: 'action', name: 'Run', reason: 'Thư mục làm việc không có trong bản sao.' },
    ];
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Nhân bản record' }).click();
    const dialog = page.getByRole('dialog', { name: 'Nhân bản record alpha-web' });

    // Same directory as the source: refused by the client and by the server (422).
    await dialog.getByLabel('Thư mục của bản sao').fill('/work/alpha-web');
    await dialog.getByRole('button', { name: 'Nhân bản record' }).click();
    await expect(dialog.getByText(/chọn thư mục khác thư mục nguồn/)).toBeVisible();
    expect(api.calls('POST', /\/duplicate$/)).toHaveLength(0);

    // A directory that already has a project: 409.
    await dialog.getByLabel('Thư mục của bản sao').fill('/work/beta-api');
    await dialog.getByRole('button', { name: 'Nhân bản record' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Đã có project khác dùng thư mục này');

    // Success with skipped items: the reasons are shown before opening the copy.
    await dialog.getByLabel('Thư mục của bản sao').fill('/work/alpha-web-copy');
    await dialog.getByRole('button', { name: 'Nhân bản record' }).click();
    const done = page.getByRole('dialog', { name: 'Đã nhân bản record' });
    await expect(done.getByRole('list', { name: 'Mục bị bỏ qua' })).toContainText(
      'Thư mục làm việc không có trong bản sao.',
    );
    await expect(page).toHaveURL(/\/projects\/p-alpha$/);
    await done.getByRole('button', { name: 'Mở project mới' }).click();
    await expect(page).toHaveURL(/\/projects\/p-copy-\d+$/);
  });

  test('clone runs as a job, shows progress and opens the new project', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.features = supported;
    await installMock(page, api);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Clone từ remote' }).click();
    const clone = page.getByRole('dialog', { name: 'Clone từ remote' });
    // antd leaves its "loading" icon in the accessible name for a moment after a request ends.
    await clone.getByRole('button', { name: /^(loading )?Clone$/ }).click();
    // An empty form is refused before any request.
    await expect(clone.getByLabel('Địa chỉ remote')).toHaveClass(/ant-input-status-error/);
    expect(api.calls('POST', /\/repos\/clone$/)).toHaveLength(0);
    await clone.getByLabel('Địa chỉ remote').fill('git@example.com:org/tool.git');
    await clone.getByLabel('Thư mục cha').fill('/work');
    await expect(clone.getByText('Sẽ clone vào /work/tool')).toBeVisible();
    await clone.getByLabel('Tên project').fill('Công cụ');
    // antd leaves its "loading" icon in the accessible name for a moment after a request ends.
    await clone.getByRole('button', { name: /^(loading )?Clone$/ }).click();
    await expect(clone.getByRole('status').first()).toContainText(/Receiving objects|khởi động/);
    await expect(page).toHaveURL(/\/projects\/p-cloned$/, { timeout: 20_000 });
    expect(api.calls('POST', /\/repos\/clone$/)[0]?.body).toEqual({
      url: 'git@example.com:org/tool.git',
      parentDir: '/work',
      asProject: { name: 'Công cụ' },
    });
    expect(api.calls('GET', /\/repos\/clone\/clone-1$/).length).toBeGreaterThanOrEqual(2);
  });

  test('clone failures and a failed project creation are explained, not hidden', async ({
    page,
  }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.features = supported;
    await installMock(page, api);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Clone từ remote' }).click();
    const clone = page.getByRole('dialog', { name: 'Clone từ remote' });
    await clone.getByLabel('Địa chỉ remote').fill('https://example.com/org/private.git');
    await clone.getByLabel('Thư mục cha').fill('/work');

    // Rejected before a job exists.
    api.cloneStartError = { status: 409, code: 'CONFLICT', message: 'Target exists' };
    // antd leaves its "loading" icon in the accessible name for a moment after a request ends.
    await clone.getByRole('button', { name: /^(loading )?Clone$/ }).click();
    await expect(clone.getByRole('alert')).toBeVisible();
    api.cloneStartError = null;

    // The job fails with an authentication error: Vietnamese text plus the ssh/credential hint.
    api.cloneFailure = { code: 'AUTH_FAILED', message: 'Authentication failed' };
    // antd leaves its "loading" icon in the accessible name for a moment after a request ends.
    await clone.getByRole('button', { name: /^(loading )?Clone$/ }).click();
    const alert = clone.getByRole('alert');
    await expect(alert).toContainText('Remote từ chối xác thực', { timeout: 20_000 });
    await expect(alert).toContainText(/ssh|credential/i);
    await expect(page).toHaveURL(/\/projects$/);
  });

  test('a clone that worked but could not create the project stays on screen', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.features = supported;
    api.cloneProjectError = 'Đường dẫn đã có project khác.';
    await installMock(page, api);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Clone từ remote' }).click();
    const clone = page.getByRole('dialog', { name: 'Clone từ remote' });
    await clone.getByLabel('Địa chỉ remote').fill('git@example.com:org/tool.git');
    await clone.getByLabel('Thư mục cha').fill('/work');
    // antd leaves its "loading" icon in the accessible name for a moment after a request ends.
    await clone.getByRole('button', { name: /^(loading )?Clone$/ }).click();
    await expect(clone.getByText('Clone xong nhưng chưa tạo được project')).toBeVisible({
      timeout: 20_000,
    });
    await expect(clone.getByText('Đường dẫn đã có project khác.')).toBeVisible();
    await expect(page).toHaveURL(/\/projects$/);
  });
});

test.describe('close while cloning, grouping note, shell and gallery (mocked API)', () => {
  const supported = ['projects.duplicate', 'repos', 'repos.clone', 'git.advanced', 'terminals'];

  test('closing the clone dialog while it runs keeps the job going and says so', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const api = new MockApi(structuredClone([alpha]));
    api.features = supported;
    await installMock(page, api);
    await page.goto('/projects');
    for (const how of ['button', 'escape'] as const) {
      await page.getByRole('button', { name: 'Clone từ remote' }).click();
      const clone = page.getByRole('dialog', { name: 'Clone từ remote' });
      await clone.getByLabel('Địa chỉ remote').fill('git@example.com:org/tool.git');
      await clone.getByLabel('Thư mục cha').fill('/work');
      // antd leaves its "loading" icon in the accessible name for a moment after a request ends.
      await clone.getByRole('button', { name: /^(loading )?Clone$/ }).click();

      // Two different "cancel" meanings are told apart: the footer only closes, the card stops.
      const closeButton = clone.getByRole('button', { name: 'Đóng (clone vẫn chạy nền)' });
      await expect(closeButton).toBeVisible();
      await expect(clone.getByRole('button', { name: 'Hủy clone' })).toBeVisible();
      await expect(clone.getByText(/clone tiếp tục ở nền/)).toBeVisible();

      const before = api.calls('GET', /^\/projects$/).length;
      if (how === 'button') await closeButton.click();
      else await page.keyboard.press('Escape');
      await expect(clone).toBeHidden();
      await expect.poll(() => api.calls('GET', /^\/projects$/).length).toBeGreaterThan(before);
      expect(api.calls('POST', /\/repos\/clone\/clone-1\/cancel$/)).toHaveLength(0);
      await expect(page).toHaveURL(/\/projects$/);
    }
  });

  test('grouping says it only applies to the current page and "Bỏ lọc" also clears archived', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const projects = manyProjects(14);
    projects[0]!.archived = true;
    await installMock(page, new MockApi(structuredClone(projects)));
    await page.goto('/projects?pageSize=10&f_groupBy=language');
    await expect(page.getByText(/Nhóm chỉ áp dụng trong trang này/)).toBeVisible();

    await page.getByRole('checkbox', { name: 'Hiện đã lưu trữ' }).check();
    await expect(page).toHaveURL(/f_archived=1/);
    await page.getByRole('button', { name: /Bỏ lọc \(1\)/ }).click();
    await expect(page.getByRole('checkbox', { name: 'Hiện đã lưu trữ' })).not.toBeChecked();
    await expect(page).not.toHaveURL(/f_archived/);
  });

  test('narrow shell: the tool-panel button is reachable and the status bar is live', async ({
    page,
  }) => {
    const api = new MockApi(structuredClone([alpha]));
    await installMock(page, api);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/projects');
    const toggle = page.getByRole('button', { name: 'Bảng công cụ', exact: true });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog', { name: 'Bảng công cụ' })).toBeVisible();

    // The status bar reports the real backend (health answered) instead of a fixed "offline".
    const status = page.getByRole('status', { name: 'Trạng thái hệ thống' });
    await expect(status.getByLabel('Backend: Đã kết nối', { exact: true })).toBeVisible();
    await expect(status).not.toContainText('Chế độ nền tảng');
  });

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`design system gallery: list and panel demos, ${colorScheme} (axe)`, async ({ page }) => {
      test.setTimeout(180_000);
      const errors = captureRuntimeErrors(page);
      await installMock(page, new MockApi([]));
      await page.emulateMedia({ colorScheme });
      for (const viewport of viewports) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto('/_ds');
        await expect(page.getByRole('list', { name: 'Danh sách mẫu' })).toBeVisible();
        await expect(
          page.getByRole('separator', { name: 'Đổi chiều cao bảng công cụ' }),
        ).toBeVisible();
        for (const label of ['Danh sách', 'Chi tiết', 'Lưới'] as const) {
          const button = page
            .getByRole('group', { name: 'Chế độ xem' })
            .getByRole('button', { name: label });
          if (await button.isEnabled()) await button.click();
        }
        await expectNoHorizontalOverflow(page, `gallery/${colorScheme}/${viewport.name}`);
        await expectNoSeriousAxeViolations(page, `gallery/${colorScheme}/${viewport.name}`);
      }
      expect(errors).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------
// The frame on the other screens: mode and size switch without breaking their lists.
// ---------------------------------------------------------------------------

test.describe('list frame on the other screens (mocked API)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test('executions: grid, detail table and server pagination with a page size', async ({
    page,
  }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.seed(
      ...Array.from({ length: 12 }, (_, index) =>
        makeExecution({
          id: `exec-l-${index + 1}`,
          actionName: `Job ${index + 1}`,
          state: 'succeeded',
          exitCode: 0,
          output: [entry(1)],
        }),
      ),
    );
    await installMock(page, api);
    await page.goto('/executions');
    const history = page.getByRole('list', { name: 'Lịch sử execution' });
    await expect(history.getByRole('listitem')).toHaveCount(12);

    await page.goto('/executions?pageSize=10');
    await expect(history.getByRole('listitem')).toHaveCount(10);
    const nav = page.getByRole('navigation', { name: 'Phân trang lịch sử' });
    await nav.getByRole('button', { name: 'Trang sau' }).click();
    await expect(history.getByRole('listitem')).toHaveCount(2);
    expect(api.calls('GET', /^\/executions$/).some((r) => r.search.includes('offset=10'))).toBe(
      true,
    );

    await mode(page, 'Chi tiết').click();
    await expect(page.getByRole('table', { name: 'Lịch sử execution' })).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Lịch sử execution' }).locator('tbody tr'),
    ).toHaveCount(2);
    await mode(page, 'Lưới').click();
    await expect(frame(page).locator('.dwp-lv-grid, .dwp-lv-card').first()).toBeVisible();
    await sizeButton(page, 'huge').click();
    await expect(page.locator('.dwp-lv[data-size="huge"]').first()).toBeVisible();
  });

  test('processes and ports: default table kept, grid and list available, search still works', async ({
    page,
  }) => {
    const api = new ProcessPortsApi(structuredClone([alpha]));
    api.seedProcesses(...allProcesses);
    api.seedListeners(
      makeListener(4173, processFixtures.vite),
      makeListener(5432, processFixtures.postgres),
    );
    await installMock(page, api);

    await page.goto('/processes');
    const rows = page.locator('.dwp-pp-table-wrap tbody tr.ant-table-row');
    await page.getByText('Tất cả process', { exact: true }).click();
    await expect(rows).toHaveCount(allProcesses.length);
    await mode(page, 'Lưới').click();
    await expect(
      page.getByRole('list', { name: 'Danh sách process' }).getByRole('listitem'),
    ).toHaveCount(allProcesses.length);
    await mode(page, 'Danh sách').click();
    await expect(page.locator('.dwp-lv[data-mode="list"] .dwp-lv-row')).toHaveCount(
      allProcesses.length,
    );
    await page.getByLabel('Tìm process').fill('zzz-no-match');
    await expect(page.getByText('Không có process khớp bộ lọc')).toBeVisible();

    await page.goto('/ports');
    await expect(page.locator('.dwp-pp-table-wrap tbody tr.ant-table-row').first()).toBeVisible();
    await mode(page, 'Lưới').first().click();
    await expect(
      page.getByRole('list', { name: 'Cổng đang lắng nghe' }).getByRole('listitem'),
    ).toHaveCount(2);
    await expect(page.getByRole('toolbar', { name: 'Công cụ danh sách binding' })).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------
// Overflow + axe matrix for Projects: 3 modes x 4 sizes x 4 viewports x dark/light.
// Every combination is scanned; screenshots are kept for the representative ones (normal size at
// every viewport, small and huge at 1280) to keep the evidence folder small.
// ---------------------------------------------------------------------------

const modes = ['grid', 'list', 'detail'] as const;
const sizes = ['small', 'normal', 'large', 'huge'] as const;

for (const colorScheme of ['dark', 'light'] as const) {
  test(`projects list: ${colorScheme} across modes, sizes and viewports (overflow + axe)`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(900_000);
    const errors = captureRuntimeErrors(page);
    await installMock(page, new MockApi(manyProjects(12)));
    await page.emulateMedia({ colorScheme });

    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      for (const viewMode of modes) {
        for (const size of sizes) {
          // pageSize=10 keeps the pager visible so it is scanned as well.
          await page.goto(`/projects?view=${viewMode}&size=${size}&pageSize=10`);
          await expect(names(page).first()).toBeVisible();
          const label = `projects/${colorScheme}/${viewMode}/${size}/${viewport.name}`;
          await expectNoHorizontalOverflow(page, label);
          await expectNoSeriousAxeViolations(page, label);
          const keep = size === 'normal' || (viewport.name === '1280' && size !== 'large');
          if (keep) {
            const fileName = `${label.replaceAll('/', '-')}.png`;
            const shot = process.env.UX_EVIDENCE_DIR
              ? join(process.env.UX_EVIDENCE_DIR, fileName)
              : testInfo.outputPath(`screenshots/${fileName}`);
            await mkdir(dirname(shot), { recursive: true });
            await page.screenshot({ path: shot, fullPage: true });
          }
        }
      }
    }
    expect(errors).toEqual([]);
  });
}

test('edit drawer and module dialog pass the accessibility scan (dark, light, 390)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await installMock(page, new MockApi(structuredClone([alpha])));
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    for (const viewport of [viewports[0], viewports[3]]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto('/projects/p-alpha?edit=1');
      await expect(page.getByRole('dialog', { name: 'Chỉnh sửa project' })).toBeVisible();
      await expectNoSeriousAxeViolations(page, `edit/${colorScheme}/${viewport.name}`);
      await page.goto('/projects/p-alpha');
      await page.getByRole('button', { name: 'Thêm module' }).click();
      await expect(page.getByRole('dialog', { name: 'Thêm module' })).toBeVisible();
      await expectNoSeriousAxeViolations(page, `module/${colorScheme}/${viewport.name}`);
    }
  }
});
