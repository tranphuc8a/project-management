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
  ensureTools,
  filtersButton,
  openDisplay,
  openFilters,
  setSize,
  tableHeaders,
  fieldIdsOf,
  listRows,
} from './list-support';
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
      await setSize(page, label);
      await expect(frame(page)).toHaveAttribute('data-size', label);
      measured[label] = await padding();
    }
    // The chosen density is the pressed button of the "Hiển thị" dialog.
    const display = await openDisplay(page);
    await expect(
      display.getByRole('group', { name: 'Cỡ hiển thị' }).getByRole('button', { name: 'Rất lớn' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    expect(measured.small).toBeLessThan(measured.normal!);
    expect(measured.normal).toBeLessThan(measured.large!);
    expect(measured.large).toBeLessThan(measured.huge!);

    await mode(page, 'Danh sách').click();
    await expect(frame(page)).toHaveAttribute('data-mode', 'list');
    await expect(frame(page).locator('.dwp-lv-row')).toHaveCount(6);

    // A fresh visit without a query string restores the last choice from localStorage.
    await setSize(page, 'large');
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
    // The filter is one button with a count and a removable chip, not a row of selects.
    await expect(page.getByRole('button', { name: 'Bộ lọc (1)' })).toBeVisible();
    await expect(page.getByText('Ngôn ngữ: Go', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Bỏ lọc Ngôn ngữ: Go' }).click();
    await expect(page.getByRole('button', { name: /^Bộ lọc/ })).toHaveText('Bộ lọc');
    await expect(names(page)).toHaveCount(10);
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
    await openFilters(page);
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
    // Below 1280px the tools row starts closed: open it to reach the mode buttons.
    await ensureTools(page);
    await expect(frame(page)).toHaveAttribute('data-mode', 'list');
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(mode(page, 'Danh sách')).toHaveAttribute('aria-pressed', 'true');
    await expect(mode(page, 'Chi tiết')).toBeDisabled();
    // The fallback is explained in words and wired with aria-describedby, not only a tooltip.
    const note = page.getByText('Chi tiết chỉ khả dụng từ 769px; đang hiện Danh sách.');
    await expect(note).toBeVisible();
    await expect(mode(page, 'Chi tiết')).toHaveAttribute('aria-describedby', /.+/);
    // (The shell's Focus buttons are another group with the same name: pick the list's own.)
    await expect(
      page
        .getByRole('group', { name: 'Chế độ xem' })
        .filter({ has: page.getByRole('button', { name: 'Danh sách' }) }),
    ).toHaveAttribute('aria-describedby', /.+/);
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
    // The note is a tooltip on the grouping option (it used to be a line of the page).
    await openFilters(page);
    await page.getByRole('button', { name: 'Giải thích về nhóm' }).hover();
    await expect(
      page.getByRole('tooltip').filter({ hasText: /Nhóm chỉ áp dụng trong trang này/ }),
    ).toBeVisible();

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
    // The screen opens as a table (v2); the frame still draws rows on request.
    await page.goto('/executions?view=list');
    const history = listRows(page, 'Lịch sử execution');
    await expect(history).toHaveCount(12);

    await page.goto('/executions?view=list&pageSize=10');
    await expect(history).toHaveCount(10);
    const nav = page.getByRole('navigation', { name: 'Phân trang lịch sử' });
    await nav.getByRole('button', { name: 'Trang sau' }).click();
    await expect(history).toHaveCount(2);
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
    const rows = page.locator('table[aria-label="Danh sách process"] tbody tr.ant-table-row');
    await openFilters(page);
    await page.getByText('Tất cả process', { exact: true }).click();
    await page.keyboard.press('Escape');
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
    await expect(
      page.locator('table[aria-label="Cổng đang lắng nghe"] tbody tr.ant-table-row').first(),
    ).toBeVisible();
    await mode(page, 'Lưới').first().click();
    await expect(
      page.getByRole('list', { name: 'Cổng đang lắng nghe' }).getByRole('listitem'),
    ).toHaveCount(2);
    await expect(page.getByRole('toolbar', { name: 'Công cụ danh sách binding' })).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------
// ListView v2 (LR-4a/4b/4c): thin tools row, one scroll region with a fixed footer, virtual
// tables, the amount of information per density (AC-3, AC-4) and column management (AC-5).
// ---------------------------------------------------------------------------

test.describe('list frame v2 on Projects (mocked API)', () => {
  test('tools row: one thin row, every control the same height, closed below 1280px', async ({
    page,
  }) => {
    await installMock(page, new MockApi(manyProjects(12)));
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/projects');
    const toggle = page.locator('.dwp-tools-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const tray = page.locator('.dwp-tray-row');
    await expect(tray).toBeVisible();
    // One row: search, Filters, mode group (3 buttons), View. The 7 controls of the old toolbar
    // (4 selects, checkbox, size group, ...) live inside the two dialogs.
    expect((await tray.boundingBox())!.height).toBeLessThanOrEqual(48);
    const controls = tray.locator('input, .ant-btn');
    expect(await controls.count()).toBeLessThanOrEqual(7);
    // The mode buttons and the other controls share a height (the old toolbar drew 24px vs 28px).
    const heights = await controls.evaluateAll((nodes) =>
      nodes.map((node) => Math.round(node.getBoundingClientRect().height)),
    );
    const search = await page.getByLabel('Tìm project').evaluate((node) => {
      const wrap = node.closest('.ant-input-affix-wrapper') ?? node;
      return Math.round(wrap.getBoundingClientRect().height);
    });
    const buttonHeights = await tray
      .locator('.ant-btn')
      .evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height)));
    expect(new Set([...buttonHeights, search]).size, JSON.stringify(heights)).toBe(1);

    // Ctrl+Shift+L and the button close it; it takes no room and its controls leave the tab order.
    await page.keyboard.press('Control+Shift+L');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.dwp-tray')).toHaveAttribute('data-open', 'false');
    await expect(page.getByLabel('Tìm project')).toBeHidden();
    await toggle.click();
    await expect(page.getByLabel('Tìm project')).toBeVisible();

    // Below 1280px a visit starts with the row closed, and the choice is remembered per screen.
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.evaluate(() => localStorage.removeItem('dwp.layout.v1'));
    await page.goto('/projects');
    await expect(page.locator('.dwp-tools-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  test('filters and display options live in dialogs that work with the keyboard', async ({
    page,
  }) => {
    await installMock(page, new MockApi(manyProjects(12)));
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/projects');

    await filtersButton(page).focus();
    await page.keyboard.press('Enter');
    const dialog = await openFilters(page);
    // Focus moves into the dialog; Esc closes it and gives focus back to the button.
    await expect(dialog.getByLabel('Lọc theo ngôn ngữ')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(filtersButton(page)).toBeFocused();

    // Sort and "Bộ lọc (n)": the count and a chip appear, removing the chip clears the filter.
    await openFilters(page);
    await page.getByLabel('Lọc theo ngôn ngữ').click();
    await page.getByTitle('Rust').click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Bộ lọc (1)' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bỏ lọc Ngôn ngữ: Rust' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: '3/12 project' })).toBeVisible();
  });

  test('AC-3: 1000 projects, 100 per page, table is virtual; footer and header stay in view', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await installMock(page, new MockApi(manyProjects(1000)));
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/projects?pageSize=100');
    await expect(names(page).first()).toBeVisible();
    await expect(frame(page)).toHaveAttribute('data-virtual', 'true');

    // Only the visible rows exist.
    const rowCount = await page.locator('.dwp-lv tr, .dwp-lv .ant-table-row').count();
    console.log(`AC3 virtual rows in DOM: ${rowCount} (100 on the page)`);
    expect(rowCount).toBeLessThanOrEqual(70);
    expect(await names(page).count()).toBeLessThanOrEqual(40);

    // The page does not scroll; pagination is at the bottom of the list area, inside the window.
    const metrics = await page.evaluate(() => {
      const pager = document.querySelector('.dwp-region > .dwp-lv-pager')!.getBoundingClientRect();
      return {
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        pagerBottom: Math.round(pager.bottom),
        pagerHeight: Math.round(pager.height),
      };
    });
    console.log(`AC3 metrics ${JSON.stringify(metrics)}`);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.innerHeight);
    expect(metrics.pagerBottom).toBeLessThanOrEqual(metrics.innerHeight);
    expect(metrics.pagerHeight).toBeLessThanOrEqual(48);
    await expect(pager(page)).toContainText('1–100 / 1000');

    // Scrolling the list brings later rows into the DOM, drops earlier ones, header stays put.
    const headerTop = async () =>
      page
        .locator('.dwp-lv thead th')
        .first()
        .evaluate((node) => Math.round(node.getBoundingClientRect().top));
    const before = await headerTop();
    const firstName = (await names(page).first().textContent())!;
    await page.locator('.dwp-lv .ant-table-tbody-virtual-holder').evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(page.getByRole('button', { name: firstName, exact: true })).toHaveCount(0);
    // Rows near the end are mounted and visible (the buffer beyond them is not).
    await expect
      .poll(() =>
        names(page).evaluateAll(
          (nodes) =>
            nodes.filter((node) => {
              const rect = node.getBoundingClientRect();
              return rect.top >= 0 && rect.bottom <= window.innerHeight;
            }).length,
        ),
      )
      .toBeGreaterThan(5);
    expect(await headerTop()).toBe(before);
    expect(await page.locator('.dwp-lv .ant-table-row').count()).toBeLessThanOrEqual(70);
    await expectNoSeriousAxeViolations(page, 'virtual table');
  });

  test('AC-3: a 50-row page is a normal table with a sticky header in the one scroll area', async ({
    page,
  }) => {
    await installMock(page, new MockApi(manyProjects(200)));
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/projects?pageSize=50');
    await expect(names(page).first()).toBeVisible();
    await expect(frame(page)).not.toHaveAttribute('data-virtual', 'true');
    expect(await page.locator('.dwp-lv tbody tr.ant-table-row').count()).toBe(50);
    expect(await page.locator('.dwp-lv tr').count()).toBeLessThanOrEqual(110);

    // One vertical scroll area: the region. Header sticks to its top while rows pass under it.
    const region = page.locator('.dwp-region-scroll');
    const regionTop = (await region.boundingBox())!.y;
    const headerTop = async () =>
      page
        .locator('.dwp-lv thead th')
        .first()
        .evaluate((node) => Math.round(node.getBoundingClientRect().top));
    await region.evaluate((node) => {
      node.scrollTop = 400;
    });
    await expect.poll(() => region.evaluate((node) => node.scrollTop)).toBeGreaterThan(300);
    expect(Math.abs((await headerTop()) - Math.round(regionTop))).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(
      720,
    );
    // Nothing else scrolls: the page body of a workbench page does not.
    expect(
      await page
        .locator('.dwp-page-body')
        .evaluate((node) => node.scrollHeight <= node.clientHeight + 1),
    ).toBe(true);
    await expect(pager(page)).toBeInViewport();
  });

  test('closing the tools row gives the list the room of the old toolbar block back', async ({
    page,
  }) => {
    await installMock(page, new MockApi(manyProjects(60)));
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/projects');
    const region = page.locator('.dwp-region-scroll');
    await expect(names(page).first()).toBeVisible();
    const open = (await region.boundingBox())!.height;
    const bodyHeight = (await page.locator('.dwp-page-body').boundingBox())!.height;
    await page.locator('.dwp-tools-toggle').click();
    await expect(page.locator('.dwp-tray')).toHaveAttribute('data-open', 'false');
    await expect.poll(async () => (await region.boundingBox())!.height).toBeGreaterThan(open + 30);
    console.log(
      `AC3 list region: tray open ${Math.round(open)}px, closed ${Math.round((await region.boundingBox())!.height)}px, body ${Math.round(bodyHeight)}px`,
    );
    // The list starts right under the page bar (36px) when the row is closed.
    const bodyTop = (await page.locator('.dwp-page-body').boundingBox())!.y;
    expect(Math.abs((await region.boundingBox())!.y - bodyTop)).toBeLessThanOrEqual(1);
  });

  // --- AC-4: the density changes WHICH information is shown ----------------------------------
  const expectedFields: Record<'small' | 'normal' | 'large' | 'huge', string[]> = {
    small: ['name', 'actions'],
    normal: ['name', 'flags', 'stack', 'tags', 'actions'],
    large: [
      'name',
      'flags',
      'stack',
      'tags',
      'path',
      'description',
      'port',
      'updatedAt',
      'actionList',
      'actions',
    ],
    huge: [
      'name',
      'flags',
      'stack',
      'tags',
      'path',
      'description',
      'port',
      'updatedAt',
      'actionList',
      'actions',
    ],
  };

  for (const viewMode of ['grid', 'list'] as const) {
    test(`AC-4: ${viewMode} shows only the fields of the density (and more of them as it grows)`, async ({
      page,
    }) => {
      await installMock(page, new MockApi(manyProjects(6)));
      await page.setViewportSize({ width: 1280, height: 900 });
      const item = viewMode === 'grid' ? '.dwp-lv-card' : '.dwp-lv-row';
      const counts: number[] = [];
      for (const size of ['small', 'normal', 'large', 'huge'] as const) {
        await page.goto(`/projects?view=${viewMode}&size=${size}`);
        await expect(names(page).first()).toBeVisible();
        const ids = await fieldIdsOf(page, item);
        expect(ids.slice().sort(), `${viewMode}/${size}`).toEqual(
          expectedFields[size].slice().sort(),
        );
        counts.push(ids.length);
        if (size === 'small') expect(ids.length).toBeLessThanOrEqual(4);
        // Primary actions never disappear; at small they are icons with the same accessible names.
        await expect(page.getByRole('button', { name: 'Run proj-01' })).toBeVisible();
        const runText = (await page
          .getByRole('button', { name: 'Run proj-01' })
          .textContent())!.trim();
        expect(runText === 'Run', `${size}: ${runText}`).toBe(size !== 'small');
      }
      expect(counts).toEqual([...counts].sort((left, right) => left - right));
      expect(counts[0]).toBeLessThan(counts[1]!);
      expect(counts[1]).toBeLessThan(counts[2]!);
    });
  }

  test('AC-4: the content of a field also grows with the density (tags, path, dates, description, actions)', async ({
    page,
  }) => {
    const projects = manyProjects(3).map((project) => ({
      ...project,
      tags: ['web', 'frontend', 'ui', 'extra'],
      path: `/home/someone/a-very/long/workspace/folder/with/many/segments/${project.name}`,
      description: 'Mô tả '.repeat(60),
    }));
    await installMock(page, new MockApi(projects));
    await page.setViewportSize({ width: 1280, height: 900 });
    const read = async (size: string) => {
      await page.goto(`/projects?view=grid&size=${size}`);
      await expect(names(page).first()).toBeVisible();
      const card = page.locator('.dwp-lv-card').first();
      const field = (id: string) => card.locator(`[data-field="${id}"]`);
      const text = async (id: string) =>
        (await field(id).count()) ? ((await field(id).textContent()) ?? '') : '';
      return {
        tags: await card.locator('.dwp-project-tags .ant-tag').count(),
        more: await card.getByText(/^\+\d+$/).count(),
        path: await text('path'),
        updated: await text('updatedAt'),
        lines: (await field('description').count())
          ? await field('description')
              .locator('p')
              .evaluate((node) => getComputedStyle(node).webkitLineClamp)
          : '',
        chips: await field('actionList').locator('.ant-tag').count(),
      };
    };
    const normal = await read('normal');
    expect(normal.tags).toBe(2);
    expect(normal.more).toBe(1);
    expect(normal.path).toBe('');
    const large = await read('large');
    expect(large.tags).toBe(4);
    expect(large.path).toContain('…');
    expect(large.updated).toMatch(/trước|nay|qua/);
    expect(large.lines).toBe('1');
    expect(large.chips).toBe(0);
    const huge = await read('huge');
    expect(huge.path).not.toContain('…');
    expect(huge.path).toContain('/segments/proj-01');
    expect(huge.updated).toContain('Tạo');
    expect(huge.lines).toBe('3');
    expect(huge.chips).toBe(2);
  });

  test('AC-4: the table follows the density too, and never overflows the page', async ({
    page,
  }) => {
    await installMock(page, new MockApi(manyProjects(12)));
    await page.setViewportSize({ width: 1280, height: 900 });
    const seen: Record<string, string[]> = {};
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      await page.goto(`/projects?view=detail&size=${size}`);
      await expect(names(page).first()).toBeVisible();
      seen[size] = await tableHeaders(page);
      await expectNoHorizontalOverflow(page, `table/${size}`);
    }
    expect(seen.small).toEqual(['Project', 'Đánh dấu', 'Thao tác']);
    expect(seen.normal).toEqual(['Project', 'Đánh dấu', 'Stack', 'Tag', 'Thao tác']);
    // Larger densities add columns (the narrowest ones are dropped by priority only if they do
    // not fit): never fewer than the size below, and always a subset of the registry.
    for (const header of seen.normal!) expect(seen.large).toContain(header);
    for (const header of seen.large!) expect(seen.huge).toContain(header);
    expect(seen.large!.length).toBeGreaterThan(seen.normal!.length);
    expect(seen.huge!.length).toBeGreaterThanOrEqual(seen.large!.length);
    const cells = await fieldIdsOf(page, '.dwp-lv tbody tr.ant-table-row');
    expect(cells).toEqual(expect.arrayContaining(['name', 'actions']));
  });

  // --- AC-5: choose columns, reorder with the keyboard, remember, reset -----------------------
  test('AC-5: hide and reorder columns with the keyboard, keep them after a reload, reset', async ({
    page,
  }) => {
    await installMock(page, new MockApi(manyProjects(12)));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/projects?view=detail&size=normal');
    await expect(names(page).first()).toBeVisible();
    expect(await tableHeaders(page)).toEqual(['Project', 'Đánh dấu', 'Stack', 'Tag', 'Thao tác']);

    const dialog = await openDisplay(page);
    const columns = dialog.getByRole('region', { name: 'Chọn và sắp xếp cột' });
    // Required columns cannot be hidden.
    await expect(columns.getByRole('checkbox', { name: /Project/ })).toBeDisabled();
    await expect(columns.getByRole('checkbox', { name: /Thao tác/ })).toBeDisabled();

    // Hide "Đánh dấu" with Space on its checkbox.
    const flags = columns.getByRole('checkbox', { name: 'Đánh dấu' });
    await flags.focus();
    await page.keyboard.press('Space');
    await expect(flags).not.toBeChecked();
    // Move "Tag" two places up with the keyboard only (focus the button, press Enter twice).
    const up = columns.getByRole('button', { name: /^Chuyển cột Tag lên vị trí/ });
    await up.focus();
    await page.keyboard.press('Enter');
    await expect(up).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(up).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(columns.getByRole('status')).toContainText('Cột Tag ở vị trí 1 trên 10');
    // Alt+ArrowDown on the checkbox of a row moves that row.
    await columns.getByRole('checkbox', { name: 'Stack' }).focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(columns.getByRole('status')).toContainText('Cột Stack ở vị trí');
    await page.keyboard.press('Escape');
    const expected = await tableHeaders(page);
    expect(expected).not.toContain('Đánh dấu');
    expect(expected[0]).toBe('Tag');
    expect(expected).toContain('Stack');

    const stored = JSON.parse(
      (await page.evaluate(() => localStorage.getItem('dwp.list.projects.cols.v1'))) ?? '{}',
    );
    expect(stored.custom).toBe(true);
    expect(stored.hidden).toContain('flags');

    // A customised table wins over the density, and survives a reload.
    await setSize(page, 'huge');
    expect(await tableHeaders(page)).toEqual(expected);
    await page.reload();
    await expect(names(page).first()).toBeVisible();
    expect(await tableHeaders(page)).toEqual(expected);
    await expectNoHorizontalOverflow(page, 'custom columns');

    // Reset brings the columns of the size back and forgets the choice.
    const again = await openDisplay(page);
    await again.getByRole('button', { name: 'Đặt lại theo cỡ' }).click();
    expect(await tableHeaders(page)).not.toEqual(expected);
    expect(await tableHeaders(page)).toContain('Đánh dấu');
    expect(await page.evaluate(() => localStorage.getItem('dwp.list.projects.cols.v1'))).toBeNull();
    await page.keyboard.press('Escape');
    await page.reload();
    expect(await tableHeaders(page)).toContain('Đánh dấu');
  });

  test('table header click sorts and agrees with the filter dialog', async ({ page }) => {
    await installMock(page, new MockApi(manyProjects(12)));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/projects?view=detail&size=large&pageSize=10');
    await expect(names(page).first()).toHaveText('proj-01');
    await page.getByRole('columnheader', { name: /Cập nhật/ }).click();
    await expect(page).toHaveURL(/f_sortKey=updatedAt/);
    // Ascending is the default, so it is not in the URL.
    await expect(page).not.toHaveURL(/f_sortDirection/);
    await page.getByRole('columnheader', { name: /Cập nhật/ }).click();
    await expect(page).toHaveURL(/f_sortDirection=desc/);
    await expect(names(page).first()).toHaveText('proj-12');
    const dialog = await openFilters(page);
    await expect(dialog.getByText('Cập nhật gần đây')).toBeVisible();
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
        // All four densities at the two extreme widths (1280 and 390); the middle widths run the
        // normal density only. This keeps the matrix at 30 scans per scheme instead of 48
        // goto + axe passes on a slow machine; the tier DOM itself is asserted by the AC-4 tests.
        const widthSizes =
          viewport.name === '1280' || viewport.name === '390' ? sizes : (['normal'] as const);
        for (const size of widthSizes) {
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
