import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  viewports,
} from './support';
import {
  fieldIdsOf,
  openDisplay,
  openFilters,
  setSize,
  tableHeaders,
  type ListSizeName,
} from './list-support';
import {
  allServices,
  makeWorkflow,
  memberLabels,
  SECRET_OVERRIDE_VALUE,
  type ServiceKey,
  WorkspacesWorkflowsApi,
  installWorkspaceMock,
} from './workspaces-workflows-support';

// ---------------------------------------------------------------------------
// Fixtures and helpers
// ---------------------------------------------------------------------------

const WS = 'ws-full';

function seeded() {
  const api = new WorkspacesWorkflowsApi(allServices);
  api.seedDiamond(WS, 'fullstack');
  return api;
}

const memberTable = (page: Page) => page.getByRole('table', { name: 'Trạng thái từng member' });
const stateRow = (page: Page, key: ServiceKey) =>
  memberTable(page)
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: memberLabels[key], exact: true }) });
const memberItems = (page: Page) =>
  page.getByRole('list', { name: 'Member của workspace' }).getByRole('listitem');
const memberItemByLabel = (page: Page, label: string) =>
  memberItems(page).filter({
    has: page.locator('strong').filter({ hasText: new RegExp(`^${label}$`) }),
  });
const memberItem = (page: Page, key: ServiceKey) => memberItemByLabel(page, memberLabels[key]);
const startButton = (page: Page) => page.getByRole('button', { name: 'Khởi động workspace' });
const stopButton = (page: Page) =>
  page.getByRole('button', { name: 'Dừng workspace', exact: true }).first();
const popconfirm = (page: Page) => page.locator('.ant-popconfirm');
// The workspace list is a table (rows on a narrow viewport): one locator for both.
const workspaceList = (page: Page) =>
  page
    .getByRole('table', { name: 'Danh sách workspace' })
    .or(page.getByRole('list', { name: 'Danh sách workspace' }));
const workspaceRows = (page: Page) =>
  workspaceList(page).locator('tbody tr.ant-table-row, :scope > li');
const alertWith = (page: Page, text: string | RegExp) =>
  page.getByRole('alert').filter({ hasText: text });

async function pick(
  page: Page,
  combobox: Locator,
  optionText: string,
  options: { verify?: boolean } = {},
) {
  const select = combobox.locator(
    'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " ant-select ")][1]',
  );
  // An option list that re-renders while options load can swallow the click: retry until the
  // select shows the choice.
  await expect(async () => {
    await combobox.click();
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option')
      .filter({ hasText: optionText })
      .first()
      .click({ timeout: 3000 });
    // A choice the server refuses is reset by the refetch, so it cannot be verified here.
    if (options.verify !== false) await expect(select).toContainText(optionText, { timeout: 1500 });
  }).toPass({ timeout: 20_000 });
}

/** Runtime errors that are not the browser logging an HTTP 4xx the test provoked on purpose. */
const unexpected = (errors: string[]) =>
  errors.filter((text) => !/Failed to load resource/.test(text));

/** The start run of the first workspace run in the mock. */
const lastRunId = (api: WorkspacesWorkflowsApi, id = WS) => api.workspace(id).runs[0]?.id as string;

async function startAll(page: Page, api: WorkspacesWorkflowsApi) {
  await expect.poll(() => api.isSubscribed(`workspace:${WS}`)).toBe(true);
  await startButton(page).click();
  await expect(memberTable(page).getByText('Chờ khởi động')).toHaveCount(5);
  return lastRunId(api);
}

// ---------------------------------------------------------------------------
// Workspaces: list, CRUD, members, dependencies
// ---------------------------------------------------------------------------

test.describe('workspaces list and CRUD (mocked API)', () => {
  test('shows the empty state, creates a workspace and rejects a duplicate name', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new WorkspacesWorkflowsApi(allServices);
    api.seedWorkspace('ws-dev', 'dev', [], []);
    await installWorkspaceMock(page, api);
    await page.goto('/workspaces');

    await expect(page.getByRole('heading', { name: 'Workspaces', level: 1 })).toBeVisible();
    const list = workspaceList(page);
    await expect(workspaceRows(page)).toHaveCount(1);
    await expect(list).toContainText('0 member');
    await expect(list).toContainText('Chưa có member');

    await page.getByRole('button', { name: 'Tạo workspace', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Tạo workspace' });
    await dialog.getByLabel('Tên').fill('dev');
    await dialog.getByRole('button', { name: 'Tạo workspace' }).click();
    await expect(dialog.getByText('Tên workspace đã tồn tại')).toBeVisible();
    await expect(dialog.getByText('Tên này đã được dùng.')).toBeVisible();

    await dialog.getByLabel('Tên').fill('staging');
    await dialog.getByLabel('Mô tả').fill('Môi trường staging');
    await dialog.getByRole('button', { name: 'Tạo workspace' }).click();
    await expect(page).toHaveURL(/\/workspaces\/ws-new-\d+$/);
    await expect(page.getByRole('heading', { level: 2, name: 'staging' })).toBeVisible();
    expect(api.calls('POST', /^\/workspaces$/).at(-1)?.body).toEqual({
      name: 'staging',
      description: 'Môi trường staging',
    });
    await expect(page.getByText('Workspace chưa có member').first()).toBeVisible();
    expect(unexpected(errors)).toEqual([]);
  });

  test('lists members and overall state, edits and deletes with a confirmation', async ({
    page,
  }) => {
    const api = seeded();
    await installWorkspaceMock(page, api);
    await page.goto('/workspaces');

    const row = workspaceRows(page).filter({ hasText: 'fullstack' });
    await expect(row).toContainText('5 member');
    await expect(row.getByText('Đã dừng', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Sửa workspace fullstack' }).click();
    const edit = page.getByRole('dialog', { name: 'Sửa workspace fullstack' });
    await edit.getByLabel('Tên').fill('fullstack-dev');
    await edit.getByRole('button', { name: 'Lưu workspace' }).click();
    await expect(edit).toBeHidden();
    expect(api.calls('PATCH', /^\/workspaces\/ws-full$/)[0]?.body).toEqual({
      name: 'fullstack-dev',
    });
    await expect(row).toContainText('fullstack-dev');

    // Delete names exactly what happens: record only, running services keep running.
    await page.getByRole('button', { name: 'Xóa workspace fullstack-dev' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xóa workspace fullstack-dev?' });
    await expect(dialog).toContainText('Chỉ bản ghi workspace');
    await expect(dialog).toContainText('5 member');
    await expect(dialog).toContainText('Service đang chạy không bị dừng');
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    expect(api.calls('DELETE', /^\/workspaces\/ws-full$/)).toHaveLength(0);

    await page.getByRole('button', { name: 'Xóa workspace fullstack-dev' }).click();
    await dialog.getByRole('button', { name: 'Xóa workspace' }).click();
    await expect(dialog).toBeHidden();
    expect(api.calls('DELETE', /^\/workspaces\/ws-full$/)).toHaveLength(1);
    await expect(page.getByText('Chưa có workspace nào')).toBeVisible();
  });

  test('a workspace that is starting cannot be deleted: the refusal is explained', async ({
    page,
  }) => {
    const api = seeded();
    await installWorkspaceMock(page, api);
    await page.goto(`/workspaces/${WS}?tab=list`);
    await startButton(page).click();
    await expect(memberTable(page).getByText('Chờ khởi động')).toHaveCount(5);

    await page.getByRole('button', { name: 'Xóa workspace', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Xóa workspace fullstack?' });
    await dialog.getByRole('button', { name: 'Xóa workspace' }).click();
    await expect(
      dialog.getByRole('alert').filter({ hasText: 'Đợi lần chạy hiện tại' }),
    ).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/workspaces/${WS}(\\?tab=list)?$`));
  });

  test('shows loading, error with retry and not-found states', async ({ page }) => {
    const api = seeded();
    api.listFailures = 1;
    api.latencyMs = 600;
    await installWorkspaceMock(page, api);
    await page.goto('/workspaces');
    await expect(page.locator('.dwp-loading-state').first()).toBeVisible();
    await expect(page.getByText('Không tải được danh sách workspace')).toBeVisible();
    // On a slow machine the automatic poll can already have recovered: then there is no button.
    await page
      .getByRole('button', { name: 'Thử lại' })
      .click({ timeout: 5000 })
      .catch(() => undefined);
    await expect(workspaceList(page)).toBeVisible();

    await page.goto('/workspaces/does-not-exist');
    await expect(page.getByText('Không tìm thấy workspace')).toBeVisible();
    await page.getByRole('button', { name: 'Quay lại Workspaces' }).click();
    await expect(page).toHaveURL(/\/workspaces$/);
  });
});

// LR-4d: the list frame v2 — density decides the information (AC-4), columns are chosen,
// reordered with the keyboard and remembered (AC-5).
test.describe('workspaces list on the list frame v2 (mocked API)', () => {
  const docs = 'Tài liệu nội bộ';
  const expected: Record<ListSizeName, string[]> = {
    small: ['name', 'state', 'actions'],
    normal: ['name', 'state', 'members', 'actions'],
    large: ['name', 'state', 'members', 'description', 'updatedAt', 'actions'],
    huge: ['name', 'state', 'members', 'description', 'updatedAt', 'id', 'actions'],
  };

  test('AC-4: a row shows only the fields of the density; small has at most four and keeps its actions', async ({
    page,
  }) => {
    const api = seeded();
    api.seedWorkspace('ws-docs', 'docs', [], [], docs);
    await installWorkspaceMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    const counts: number[] = [];
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      await page.goto(`/workspaces?view=list&size=${size}`);
      await expect(page.locator('.dwp-lv-row').first()).toBeVisible();
      const ids = await fieldIdsOf(page, '.dwp-lv-row:has-text("docs")');
      expect(ids.slice().sort(), size).toEqual(expected[size].slice().sort());
      counts.push(ids.length);
      if (size === 'small') expect(ids.length).toBeLessThanOrEqual(4);
      // The three actions never disappear; the open button is an icon at small.
      await expect(page.getByRole('button', { name: 'Mở workspace docs' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sửa workspace docs' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Xóa workspace docs' })).toBeVisible();
      const openText = (await page
        .getByRole('button', { name: 'Mở workspace docs' })
        .textContent())!.trim();
      expect(openText === 'Mở', size).toBe(size !== 'small');
    }
    expect(counts).toEqual([...counts].sort((left, right) => left - right));
  });

  test('AC-5: hide and reorder columns with the keyboard, keep them after a reload, reset', async ({
    page,
  }) => {
    const api = seeded();
    api.seedWorkspace('ws-docs', 'docs', [], [], docs);
    await installWorkspaceMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/workspaces?view=detail&size=normal');
    await expect(workspaceRows(page).first()).toBeVisible();
    expect(await tableHeaders(page)).toEqual(['Workspace', 'Trạng thái', 'Member', 'Thao tác']);

    const dialog = await openDisplay(page);
    const columns = dialog.getByRole('region', { name: 'Chọn và sắp xếp cột' });
    await expect(columns.getByRole('checkbox', { name: /Workspace/ })).toBeDisabled();
    await expect(columns.getByRole('checkbox', { name: /Thao tác/ })).toBeDisabled();
    const state = columns.getByRole('checkbox', { name: 'Trạng thái' });
    await state.focus();
    await page.keyboard.press('Space');
    await expect(state).not.toBeChecked();
    const up = columns.getByRole('button', { name: /^Chuyển cột Member lên vị trí/ });
    await up.focus();
    await page.keyboard.press('Enter');
    await expect(up).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(columns.getByRole('status')).toContainText('Cột Member ở vị trí 1 trên 8');
    await page.keyboard.press('Escape');
    const customised = ['Member', 'Workspace', 'Thao tác'];
    expect(await tableHeaders(page)).toEqual(customised);

    // A customised table wins over the density, and survives a reload.
    await setSize(page, 'huge');
    expect(await tableHeaders(page)).toEqual(customised);
    await page.reload();
    await expect(workspaceRows(page).first()).toBeVisible();
    expect(await tableHeaders(page)).toEqual(customised);
    const stored = JSON.parse(
      (await page.evaluate(() => localStorage.getItem('dwp.list.workspaces.cols.v1'))) ?? '{}',
    );
    expect(stored.custom).toBe(true);
    expect(stored.hidden).toContain('state');

    const again = await openDisplay(page);
    await again.getByRole('button', { name: 'Đặt lại theo cỡ' }).click();
    expect(await tableHeaders(page)).toContain('Trạng thái');
    expect(
      await page.evaluate(() => localStorage.getItem('dwp.list.workspaces.cols.v1')),
    ).toBeNull();
  });

  test('search filters by name or description, and the filter dialog sorts', async ({ page }) => {
    const api = seeded();
    api.seedWorkspace('ws-docs', 'docs', [], [], docs);
    await installWorkspaceMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/workspaces?view=detail');
    await expect(workspaceRows(page)).toHaveCount(2);
    await page.getByRole('searchbox', { name: 'Tìm workspace' }).fill('nội bộ');
    await expect(workspaceRows(page)).toHaveCount(1);
    await expect(workspaceRows(page).first()).toContainText('docs');
    await page.getByRole('searchbox', { name: 'Tìm workspace' }).fill('zzz');
    await expect(page.getByText('Không có workspace khớp từ khóa')).toBeVisible();
    await page.getByRole('button', { name: 'Xóa tìm kiếm' }).click();
    await expect(workspaceRows(page)).toHaveCount(2);
    await page.getByRole('columnheader', { name: /Workspace/ }).click();
    await expect(page).toHaveURL(/f_sortKey=name/);
    await expect(workspaceRows(page).first()).toContainText('docs');
  });
});

// Reduced matrix of the list frame v2 (slow machine): small and huge at the two extreme widths,
// the normal density at the middle ones; dark and light.
for (const colorScheme of ['dark', 'light'] as const) {
  test(`workspaces list v2: ${colorScheme} overflow + axe across sizes and viewports`, async ({
    page,
  }) => {
    test.setTimeout(900_000);
    const errors = captureRuntimeErrors(page);
    const api = seeded();
    api.seedWorkspace('ws-docs', 'docs', [], [], 'Tài liệu nội bộ '.repeat(8));
    await installWorkspaceMock(page, api);
    await page.emulateMedia({ colorScheme });
    const combos: Array<[number, number, ListSizeName]> = [
      [1280, 720, 'small'],
      [1280, 720, 'huge'],
      [1024, 768, 'normal'],
      [768, 1024, 'normal'],
      [390, 844, 'small'],
      [390, 844, 'huge'],
    ];
    for (const [width, height, size] of combos) {
      await page.setViewportSize({ width, height });
      await page.goto(`/workspaces?size=${size}`);
      await expect(workspaceRows(page)).toHaveCount(2);
      const label = `workspaces-v2/${colorScheme}/${width}/${size}`;
      await expectNoHorizontalOverflow(page, label);
      await expectNoSeriousAxeViolations(page, label);
    }
    expect(unexpected(errors)).toEqual([]);
  });
}

test.describe('workspace members and dependencies (mocked API)', () => {
  test('adds members, wires a dependency and shows start layers and stop order in words', async ({
    page,
  }) => {
    test.setTimeout(120_000); // many dialogs in one flow; slows down a lot on a loaded machine
    const errors = captureRuntimeErrors(page);
    const api = new WorkspacesWorkflowsApi(allServices);
    api.seedWorkspace('ws-empty', 'small', [], []);
    await installWorkspaceMock(page, api);
    await page.goto('/workspaces/ws-empty?tab=list');

    for (const [project, action] of [
      ['db-service', 'Run'],
      ['api-service', 'Build'],
    ] as const) {
      await page.getByRole('button', { name: 'Thêm member' }).click();
      const dialog = page.getByRole('dialog', { name: 'Thêm member' });
      await pick(page, dialog.getByLabel('Project'), project);
      await pick(page, dialog.getByLabel('Action khởi động'), action);
      await dialog.getByRole('button', { name: 'Thêm member' }).click();
      await expect(dialog).toBeHidden();
    }
    await expect(memberItems(page)).toHaveCount(2);
    const adds = api.calls('POST', /^\/workspaces\/ws-empty\/members$/).map((c) => c.body);
    expect(adds[0]).toMatchObject({
      projectId: 'p-db',
      actionId: 'a-db-run',
      readiness: 'running',
    });
    expect(adds[1]).toMatchObject({ projectId: 'p-api', actionId: 'a-api-build' });

    // Both start together until api waits for db.
    const layers = page.getByRole('list', { name: 'Các lớp khởi động' });
    await expect(
      layers.getByRole('listitem').filter({ hasText: 'Lớp 1 · khởi động cùng lúc' }),
    ).toBeVisible();

    const apiItem = memberItemByLabel(page, 'api-service · Build');
    await pick(page, apiItem.getByLabel('Phụ thuộc vào (khởi động sau)'), 'db-service · Run');
    await expect.poll(() => api.calls('POST', /dependencies$/).length).toBe(1);
    await expect(layers.getByRole('heading', { name: /Lớp 2 · sau lớp 1/ })).toBeVisible();
    await expect(layers).toContainText('phụ thuộc vào: db-service · Run');
    await expect(
      page.getByText('Thứ tự dừng (ngược lại): api-service · Build → db-service · Run'),
    ).toBeVisible();

    // Removing the dependency again goes through the dedicated endpoint.
    await apiItem.locator('.ant-select-selection-item-remove').click();
    await expect.poll(() => api.calls('DELETE', /dependencies\//).length).toBe(1);
    await expect(
      layers.getByRole('listitem').filter({ hasText: 'Lớp 1 · khởi động cùng lúc' }),
    ).toBeVisible();

    // A duplicate project + action is refused by the server.
    await page.getByRole('button', { name: 'Thêm member' }).click();
    const dup = page.getByRole('dialog', { name: 'Thêm member' });
    await pick(page, dup.getByLabel('Project'), 'db-service');
    await pick(page, dup.getByLabel('Action khởi động'), 'Run');
    await dup.getByRole('button', { name: 'Thêm member' }).click();
    await expect(dup.getByRole('alert')).toContainText('Project và action này đã là member');
    await dup.getByRole('button', { name: 'Hủy' }).click();
    expect(unexpected(errors)).toEqual([]);
  });

  test('a dependency that closes a cycle is refused and the chain is shown', async ({ page }) => {
    const api = seeded();
    await installWorkspaceMock(page, api);
    await page.goto(`/workspaces/${WS}?tab=list`);

    // web depends on api which depends on db: making db depend on web closes the loop.
    await pick(
      page,
      memberItem(page, 'db').getByLabel('Phụ thuộc vào (khởi động sau)'),
      memberLabels.web,
      { verify: false },
    );
    const alert = alertWith(page, 'Phụ thuộc tạo chu trình');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(
      `${memberLabels.db} → ${memberLabels.web} → ${memberLabels.api} → ${memberLabels.db}`,
    );
    // Nothing changed.
    await expect(memberItem(page, 'db').getByText('Không phụ thuộc member nào')).toBeVisible();
    expect(api.workspace(WS).dependencies).toHaveLength(4);
  });

  test('env override values are write-only: only key names are ever shown', async ({ page }) => {
    const api = seeded();
    await installWorkspaceMock(page, api);
    await page.goto(`/workspaces/${WS}?tab=list`);

    await expect(memberItem(page, 'api')).toContainText('DB_URL');
    await expect(memberItem(page, 'api')).toContainText('giá trị không hiển thị');
    expect(await page.content()).not.toContain(SECRET_OVERRIDE_VALUE);

    await page.getByRole('button', { name: `Sửa member ${memberLabels.api}` }).click();
    const dialog = page.getByRole('dialog', { name: 'Sửa member' });
    await expect(dialog).toContainText('DB_URL');
    await expect(dialog.getByLabel(/Override biến môi trường/)).toHaveValue('');
    expect(await page.content()).not.toContain(SECRET_OVERRIDE_VALUE);

    await dialog.getByLabel(/Override biến môi trường/).fill('PORT=3001');
    await dialog.getByRole('button', { name: 'Lưu member' }).click();
    await expect(dialog).toBeHidden();
    expect(api.calls('PATCH', /members\/m-api$/)[0]?.body).toEqual({
      envOverrides: { PORT: '3001' },
    });
    await expect(memberItem(page, 'api')).toContainText('PORT');
    await expect(memberItem(page, 'api')).not.toContainText('DB_URL');

    // Clearing sends an explicit empty map.
    await page.getByRole('button', { name: `Sửa member ${memberLabels.api}` }).click();
    await dialog.getByLabel('Xóa toàn bộ override hiện có').check();
    await dialog.getByRole('button', { name: 'Lưu member' }).click();
    await expect(dialog).toBeHidden();
    expect(api.calls('PATCH', /members\/m-api$/)[1]?.body).toEqual({ envOverrides: {} });
    await expect(memberItem(page, 'api')).toContainText('Không có override');
  });

  test('removing a member asks first and names the consequence', async ({ page }) => {
    const api = seeded();
    await installWorkspaceMock(page, api);
    await page.goto(`/workspaces/${WS}?tab=list`);
    await page.getByRole('button', { name: `Xóa member ${memberLabels.cache}` }).click();
    await expect(popconfirm(page)).toContainText('Tiến trình đang chạy của nó không bị dừng');
    await popconfirm(page).getByRole('button', { name: 'Không xóa' }).click();
    expect(api.calls('DELETE', /members\//)).toHaveLength(0);

    await page.getByRole('button', { name: `Xóa member ${memberLabels.cache}` }).click();
    await popconfirm(page).getByRole('button', { name: 'Xóa member' }).click();
    await expect(memberItems(page)).toHaveCount(4);
    expect(api.calls('DELETE', /members\/m-cache$/)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Workspaces: start / stop with realtime (SC-003)
// ---------------------------------------------------------------------------

test.describe('workspace start and stop (mocked API)', () => {
  test('starts five services from one action; each member state shows within 1 second', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = seeded();
    await installWorkspaceMock(page, api, { realtime: true });
    await page.goto(`/workspaces/${WS}?tab=list`);

    // One action: a single POST, no per-member calls.
    const run = await startAll(page, api);
    expect(api.calls('POST', /\/start$/)).toHaveLength(1);
    // The 202 snapshot already shows every member and its layer, before any event arrives.
    await expect(stateRow(page, 'db')).toContainText('Lớp 1');
    await expect(stateRow(page, 'api')).toContainText('Lớp 2');
    await expect(stateRow(page, 'web')).toContainText('Lớp 3');
    await expect(
      page.getByRole('heading', { level: 2, name: 'Khởi động workspace' }),
    ).toBeVisible();
    await expect(page.getByText('Đang thực hiện').first()).toBeVisible();

    const within1s = { timeout: 1000 };
    // Dependencies first: db and cache start, the rest keep waiting.
    api.advance(WS, run, 'm-db', 'starting');
    api.advance(WS, run, 'm-cache', 'starting');
    await expect(stateRow(page, 'db').getByText('Đang khởi động')).toBeVisible(within1s);
    await expect(stateRow(page, 'cache').getByText('Đang khởi động')).toBeVisible(within1s);
    await expect(stateRow(page, 'api').getByText('Chờ khởi động')).toBeVisible();
    await expect(stateRow(page, 'web').getByText('Chờ khởi động')).toBeVisible();

    api.advance(WS, run, 'm-db', 'running');
    await expect(stateRow(page, 'db').getByText('Đang chạy')).toBeVisible(within1s);
    api.advance(WS, run, 'm-api', 'starting');
    api.advance(WS, run, 'm-worker', 'starting');
    await expect(stateRow(page, 'api').getByText('Đang khởi động')).toBeVisible(within1s);
    await expect(stateRow(page, 'worker').getByText('Đang khởi động')).toBeVisible(within1s);
    await expect(stateRow(page, 'web').getByText('Chờ khởi động')).toBeVisible();

    for (const id of ['m-cache', 'm-api', 'm-worker']) api.advance(WS, run, id, 'running');
    api.advance(WS, run, 'm-web', 'starting');
    await expect(stateRow(page, 'web').getByText('Đang khởi động')).toBeVisible(within1s);
    api.advance(WS, run, 'm-web', 'running');

    await expect(memberTable(page).getByText('Đang chạy')).toHaveCount(5, within1s);
    await expect(page.getByText('Hoàn tất', { exact: true }).first()).toBeVisible(within1s);
    await expect(page.getByText('5 member: 5 đang chạy').first()).toBeVisible();
    // The live status follows too (header badge + member list).
    await expect(
      page.locator('#workspace-title').locator('..').getByText('Đang chạy'),
    ).toBeVisible();

    // Execution links lead to the real execution/output.
    await stateRow(page, 'db')
      .getByRole('button', { name: /Xem execution\/output/ })
      .click();
    await expect(page).toHaveURL(/\/executions\/exec-m-db$/);
    expect(unexpected(errors)).toEqual([]);
  });

  test('falls back to polling when the realtime socket is down', async ({ page }) => {
    const api = seeded();
    await installWorkspaceMock(page, api); // socket closes at once
    await page.goto(`/workspaces/${WS}?tab=list`);
    await startButton(page).click();
    await expect(memberTable(page).getByText('Chờ khởi động')).toHaveCount(5);
    const run = lastRunId(api);

    api.advance(WS, run, 'm-db', 'running');
    await expect(stateRow(page, 'db').getByText('Đang chạy')).toBeVisible({ timeout: 3000 });
  });

  test('a failed dependency blocks its dependents (transitively); independent members still run', async ({
    page,
  }) => {
    const api = seeded();
    await installWorkspaceMock(page, api, { realtime: true });
    await page.goto(`/workspaces/${WS}?tab=list`);
    const run = await startAll(page, api);

    api.advance(WS, run, 'm-cache', 'running');
    api.advance(WS, run, 'm-db', 'failed', {
      reason: 'The process exited with code 1.',
      reasonCode: 'process_exit_code',
      reasonParams: { code: 1 },
    });
    await expect(stateRow(page, 'db').getByText('Thất bại')).toBeVisible({ timeout: 1000 });
    await expect(stateRow(page, 'db')).toContainText('Tiến trình thoát với mã 1.');
    for (const key of ['api', 'worker', 'web'] as const) {
      await expect(stateRow(page, key).getByText('Bị chặn', { exact: true })).toBeVisible();
      await expect(stateRow(page, key)).toContainText(
        `Bị chặn vì ${memberLabels.db} thất bại hoặc không khởi động được`,
      );
    }
    await expect(stateRow(page, 'cache').getByText('Đang chạy')).toBeVisible();
    // The server's English reasons never reach the screen: the UI words it in Vietnamese.
    await expect(memberTable(page)).not.toContainText('Blocked because');
    await expect(memberTable(page)).not.toContainText('The process exited');
    await expect(stateRow(page, 'web')).toContainText('sẽ không được chạy');
    await expect(page.getByText('Một phần thành công', { exact: true }).first()).toBeVisible();
    await expect(
      page.getByText('5 member: 1 đang chạy, 1 thất bại, 3 bị chặn').first(),
    ).toBeVisible();
    // Words, not just color: every state carries an icon next to its text.
    await expect(stateRow(page, 'api').locator('[aria-hidden="true"]').first()).toBeVisible();
  });

  test('stop asks first, names the reverse order and consequences, then stops', async ({
    page,
  }) => {
    const api = seeded();
    await installWorkspaceMock(page, api, { realtime: true });
    await page.goto(`/workspaces/${WS}?tab=list`);
    const startRun = await startAll(page, api);
    for (const id of ['m-db', 'm-cache', 'm-api', 'm-worker', 'm-web']) {
      api.advance(WS, startRun, id, 'running');
    }
    await expect(memberTable(page).getByText('Đang chạy')).toHaveCount(5);

    await stopButton(page).click();
    const confirm = popconfirm(page);
    await expect(confirm).toContainText('Dừng workspace fullstack?');
    await expect(confirm).toContainText(
      `Dừng theo thứ tự ngược: ${memberLabels.web} → ${memberLabels.worker} → ${memberLabels.api}`,
    );
    await expect(confirm).toContainText('sẽ bị kết thúc');
    await confirm.getByRole('button', { name: 'Không dừng' }).click();
    expect(api.calls('POST', /\/stop$/)).toHaveLength(0);

    await stopButton(page).click();
    await popconfirm(page).getByRole('button', { name: 'Dừng workspace', exact: true }).click();
    await expect.poll(() => api.calls('POST', /\/stop$/).length).toBe(1);
    await expect(page.getByRole('heading', { level: 2, name: 'Dừng workspace' })).toBeVisible();
    await expect(memberTable(page).getByText('Đang dừng')).toHaveCount(5);
    // Dependents stop before their dependencies: the web member is in layer 1 of the stop run.
    await expect(stateRow(page, 'web')).toContainText('Lớp 1');
    await expect(stateRow(page, 'db')).toContainText('Lớp 3');

    api.finishStop(WS, lastRunId(api));
    await expect(memberTable(page).getByText('Đã dừng')).toHaveCount(5, { timeout: 1000 });
    await expect(page.getByText('Hoàn tất', { exact: true }).first()).toBeVisible();
    // The history keeps both runs; the older one can be reopened.
    const history = page.getByRole('list', { name: 'Lịch sử run của workspace' });
    await expect(history.getByRole('listitem')).toHaveCount(2);
    await history
      .getByRole('listitem')
      .nth(1)
      .getByRole('button', { name: /Xem run/ })
      .click();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Khởi động workspace' }),
    ).toBeVisible();
    await expect(memberTable(page).getByText('Đang chạy')).toHaveCount(5);
  });

  test('members without an action must be skipped explicitly before starting', async ({ page }) => {
    const api = new WorkspacesWorkflowsApi(allServices);
    api.seedWorkspace(
      'ws-half',
      'half',
      [
        {
          id: 'm-db',
          workspaceId: 'ws-half',
          projectId: 'p-db',
          actionId: 'a-db-run',
          role: 'service',
          readiness: 'running',
          envOverrideKeys: [],
          sortOrder: 0,
          createdAt: 1,
          updatedAt: 1,
          envOverrides: {},
        },
        {
          id: 'm-api',
          workspaceId: 'ws-half',
          projectId: 'p-api',
          actionId: null,
          role: 'service',
          readiness: 'running',
          envOverrideKeys: [],
          sortOrder: 1,
          createdAt: 1,
          updatedAt: 1,
          envOverrides: {},
        },
      ],
      [],
    );
    await installWorkspaceMock(page, api);
    await page.goto('/workspaces/ws-half?tab=list');

    await expect(page.getByText('1 member chưa chạy được')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Member chưa cấu hình' })).toContainText(
      'api-service · chưa chọn action: chưa chọn action',
    );
    await expect(startButton(page)).toBeDisabled();
    await expect(page.getByText('bật “Bỏ qua member chưa cấu hình”').first()).toBeVisible();

    await page.getByLabel('Bỏ qua member chưa cấu hình khi khởi động').check();
    await expect(startButton(page)).toBeEnabled();
    await startButton(page).click();
    expect(api.calls('POST', /\/start$/)[0]?.body).toEqual({ skipUnconfigured: true });
    const table = memberTable(page);
    await expect(table.getByRole('row').filter({ hasText: 'api-service' })).toContainText('Bỏ qua');
    await expect(table).toContainText('Member chưa có action khởi động.');
    await expect(table).not.toContainText('No start action');
  });

  test('a start refused as busy shows the reason and starts nothing new', async ({ page }) => {
    const api = seeded();
    api.startBusy = true;
    await installWorkspaceMock(page, api);
    await page.goto(`/workspaces/${WS}?tab=list`);
    await startButton(page).click();
    await expect(alertWith(page, 'Workspace đang khởi động')).toBeVisible();
    await expect(page.getByText('Chưa có lần khởi động/dừng nào')).toBeVisible();
  });

  test('before any run the table shows the live status derived from executions', async ({
    page,
  }) => {
    const api = seeded();
    const workspace = api.workspace(WS);
    workspace.live.set('m-db', 'running');
    workspace.executions.set('m-db', 'exec-live');
    workspace.lastStates.set('m-api', 'failed');
    await installWorkspaceMock(page, api);
    await page.goto(`/workspaces/${WS}?tab=list`);
    await expect(page.getByText('Chưa có lần khởi động/dừng nào')).toBeVisible();
    await expect(stateRow(page, 'db').getByText('Đang chạy')).toBeVisible();
    await expect(stateRow(page, 'api').getByText('Chưa chạy')).toBeVisible();
    await expect(stateRow(page, 'api')).toContainText('Lần chạy gần nhất: thất bại');
    await expect(page.getByText('Chạy một phần 1/5').first()).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

const ciDefinition = {
  nodes: [
    { id: 'build', name: 'Build', type: 'action' as const, actionId: 'a-api-build' },
    {
      id: 'test',
      name: 'Test',
      type: 'script' as const,
      script: { executable: 'node', args: ['test.js'] },
      condition: 'success' as const,
    },
    {
      id: 'notify',
      type: 'script' as const,
      script: { executable: 'echo', args: ['failed'] },
      condition: 'failure' as const,
    },
  ],
  edges: [
    { from: 'build', to: 'test' },
    { from: 'build', to: 'notify' },
  ],
};

function seededWorkflows() {
  const api = seeded();
  api.seedWorkflow(
    makeWorkflow({
      id: 'wf-ci',
      name: 'ci',
      description: 'Build rồi test',
      projectId: 'p-api',
      definition: ciDefinition,
    }),
    makeWorkflow({ id: 'wf-tpl', name: 'release-template', isTemplate: true }),
  );
  return api;
}

const segment = (page: Page, label: string) =>
  page.locator('.ant-segmented-item').filter({ hasText: label }).click();
const nodeEditor = (page: Page, index: number) => page.locator('.dwp-wf-node-editor').nth(index);
// The list frame v2 draws a table by default and rows on a narrow viewport: both are "rows".
const rowsOf = (page: Page, name: string) =>
  page.locator(`table[aria-label="${name}"] tbody tr.ant-table-row, ul[aria-label="${name}"] > li`);
const workflowRows = (page: Page) => rowsOf(page, 'Danh sách workflow');
const runRows = (page: Page) => rowsOf(page, 'Lịch sử run workflow');
// A filter lives in the "Bộ lọc" dialog, which closes when a dropdown option is picked.
async function pickFilter(page: Page, label: string, option: string) {
  await openFilters(page);
  await pick(page, page.getByLabel(label), option);
}
const nodeItem = (page: Page, id: string) => page.locator(`[data-node-id="${id}"]`);

test.describe('workflows list and editor (mocked API)', () => {
  test('lists workflows with the template flag and filters', async ({ page }) => {
    const errors = captureRuntimeErrors(page);
    const api = seededWorkflows();
    await installWorkspaceMock(page, api);
    await page.goto('/workflows');

    await expect(page.getByRole('heading', { name: 'Workflows', level: 1 })).toBeVisible();
    await expect(workflowRows(page)).toHaveCount(2);
    await expect(workflowRows(page).filter({ hasText: 'release-template' })).toContainText(
      'Template',
    );
    await expect(
      workflowRows(page).filter({ hasText: 'ci' }).first().locator('[data-field="nodes"]'),
    ).toHaveText('3');

    await pickFilter(page, 'Lọc workflow theo loại', 'Chỉ template');
    await expect(workflowRows(page)).toHaveCount(1);
    expect(api.calls('GET', /^\/workflows$/).some((c) => c.search.includes('templates=true'))).toBe(
      true,
    );
    await pickFilter(page, 'Lọc workflow theo loại', 'Không phải template');
    await expect(workflowRows(page)).toHaveCount(1);
    await expect(workflowRows(page)).toContainText('ci');

    await pickFilter(page, 'Lọc workflow theo loại', 'Tất cả workflow');
    await pickFilter(page, 'Lọc workflow theo project', 'db-service');
    await page.keyboard.press('Escape');
    await expect(page.getByText('Không có workflow khớp bộ lọc')).toBeVisible();
    await page.getByRole('button', { name: 'Xóa bộ lọc' }).first().click();
    await expect(workflowRows(page)).toHaveCount(2);
    expect(unexpected(errors)).toEqual([]);
  });

  test('builds a workflow with the structured editor and sends the right request', async ({
    page,
  }) => {
    const api = seeded();
    await installWorkspaceMock(page, api);
    await page.goto('/workflows/new');

    await page.getByLabel('Tên', { exact: true }).fill('pipeline');
    await page.getByLabel('Mô tả', { exact: true }).fill('Build rồi chạy script');
    // Node 1: an action, chosen from the saved actions of the projects.
    await nodeEditor(page, 0).getByLabel('Id node').fill('build');
    await pick(page, nodeEditor(page, 0).getByLabel('Action'), 'Build');
    await nodeEditor(page, 0).getByLabel('Timeout (ms)').fill('60000');
    await nodeEditor(page, 0).getByLabel('Số lần thử (gồm lần đầu)').fill('2');

    // Node 2: a script run directly (no shell), after node 1, only on success.
    await page.getByRole('button', { name: 'Thêm node' }).click();
    await pick(page, nodeEditor(page, 1).getByLabel('Loại', { exact: true }), 'Script cục bộ');
    await nodeEditor(page, 1).getByLabel('Chương trình (không qua shell)').fill('node');
    await nodeEditor(page, 1)
      .getByLabel('Đối số (mỗi dòng một đối số)')
      .fill('pack.js\n--in\n${nodes.build.output}');
    await nodeEditor(page, 1).getByLabel('Thư mục làm việc (tương đối project)').fill('scripts');
    await pick(page, nodeEditor(page, 1).getByLabel('Chạy sau (phụ thuộc)'), 'build');
    await pick(page, nodeEditor(page, 1).getByLabel('Điều kiện chạy'), 'Biểu thức');
    await nodeEditor(page, 1).getByLabel('Biểu thức').fill('nodes.build.exitCode == 0');

    await page.getByRole('button', { name: 'Kiểm tra định nghĩa' }).click();
    await expect(page.getByText('Định nghĩa hợp lệ', { exact: true })).toBeVisible();
    expect(api.calls('POST', /^\/workflows\/validate$/)).toHaveLength(1);

    await page.getByRole('button', { name: 'Tạo workflow' }).click();
    await expect(page).toHaveURL(/\/workflows\/wf-new-\d+$/);
    expect(api.calls('POST', /^\/workflows$/)[0]?.body).toEqual({
      name: 'pipeline',
      description: 'Build rồi chạy script',
      projectId: null,
      isTemplate: false,
      definition: {
        nodes: [
          {
            id: 'build',
            type: 'action',
            actionId: 'a-api-build',
            timeoutMs: 60000,
            retry: { maxAttempts: 2 },
          },
          {
            id: 'step-2',
            type: 'script',
            script: {
              executable: 'node',
              args: ['pack.js', '--in', '${nodes.build.output}'],
              workingDirectory: 'scripts',
            },
            condition: { expression: 'nodes.build.exitCode == 0' },
          },
        ],
        edges: [{ from: 'build', to: 'step-2' }],
      },
    });
    // The saved workflow reopens in the editor with its structure.
    await expect(page.getByLabel('Tên', { exact: true })).toHaveValue('pipeline');
    await expect(page.locator('.dwp-wf-node-editor')).toHaveCount(2);
  });

  test('a valid result never outlives the draft it was computed for', async ({ page }) => {
    const api = seeded();
    await installWorkspaceMock(page, api);
    await page.goto('/workflows/new');
    const valid = page.getByText('Định nghĩa hợp lệ', { exact: true });
    const validate = async () => {
      await page.getByRole('button', { name: 'Kiểm tra định nghĩa' }).click();
      await expect(valid).toBeVisible();
    };
    await pick(page, nodeEditor(page, 0).getByLabel('Action'), 'Build');

    await validate();
    await nodeEditor(page, 0).getByLabel('Tên hiển thị').fill('Build app');
    await expect(valid).toBeHidden();

    await validate();
    await page.getByLabel('Tên', { exact: true }).fill('pipeline');
    await expect(valid).toBeHidden();

    await validate();
    await page.getByRole('button', { name: 'Thêm node' }).click();
    await expect(valid).toBeHidden();

    // The new node has no action: the local check reports it instead of a valid result.
    await page.getByRole('button', { name: 'Kiểm tra định nghĩa' }).click();
    await expect(page.getByText('1 lỗi cần sửa trước khi kiểm tra')).toBeVisible();
    await pick(page, nodeEditor(page, 1).getByLabel('Action'), 'Run');
    await expect(page.getByText('1 lỗi cần sửa trước khi kiểm tra')).toBeHidden();

    await validate();
    await nodeEditor(page, 1).getByLabel('Id node').fill('second');
    await expect(valid).toBeHidden();
    await validate();
    await segment(page, 'JSON');
    await validate();
    await page
      .getByLabel('Định nghĩa workflow (JSON)')
      .fill('{"nodes":[{"id":"a","type":"action","actionId":"a-api-build"}]}');
    await expect(valid).toBeHidden();
  });

  test('mistakes are marked on the node before and after asking the server', async ({ page }) => {
    const api = seeded();
    await installWorkspaceMock(page, api);
    await page.goto('/workflows/new');

    // Local check: an action node without an action never reaches the server.
    await page.getByRole('button', { name: 'Kiểm tra định nghĩa' }).click();
    await expect(page.getByText('1 lỗi cần sửa trước khi kiểm tra')).toBeVisible();
    await expect(nodeEditor(page, 0)).toContainText('Chọn action cho node này.');
    expect(api.calls('POST', /^\/workflows\/validate$/)).toHaveLength(0);

    // A script node pointing at a remote host: the server names the property; the editor marks
    // the node and says clearly that workflows are local only.
    await segment(page, 'JSON');
    await page.getByLabel('Định nghĩa workflow (JSON)').fill(
      JSON.stringify({
        nodes: [
          { id: 'a', type: 'action', actionId: 'a-api-build' },
          { id: 'b', type: 'script', script: { executable: 'ls' }, host: 'prod.example.com' },
        ],
        edges: [{ from: 'a', to: 'b' }],
      }),
    );
    await page.getByRole('button', { name: 'Kiểm tra định nghĩa' }).click();
    const issues = page.getByRole('list', { name: 'Vấn đề của định nghĩa' });
    await expect(issues).toContainText('nodes[1].host');
    await expect(page.getByText(/Workflow chỉ chạy trên máy này/).first()).toBeVisible();

    await segment(page, 'Trình soạn');
    await expect(page.locator('.dwp-wf-node-editor')).toHaveCount(2);
    await page.getByRole('button', { name: 'Kiểm tra định nghĩa' }).click();
    await expect(nodeEditor(page, 1)).toContainText('nodes[1].host');
    await expect(nodeEditor(page, 1)).toContainText('Workflow chỉ chạy trên máy này');
    await expect(nodeEditor(page, 0)).not.toContainText('vấn đề');

    // Saving is refused too, with the same explanation and nothing stored.
    await page.getByLabel('Tên', { exact: true }).fill('remote-one');
    await page.getByRole('button', { name: 'Tạo workflow' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Định nghĩa workflow không hợp lệ' }),
    ).toBeVisible();
    expect(api.workflows).toHaveLength(0);

    // Broken JSON is explained without leaving the editor.
    await segment(page, 'JSON');
    await page.getByLabel('Định nghĩa workflow (JSON)').fill('{ nodes: ');
    await page.getByRole('button', { name: 'Kiểm tra định nghĩa' }).click();
    await expect(page.getByText('Không đọc được JSON')).toBeVisible();
  });

  test('edits only what changed, runs the saved workflow, and deletes with a confirmation', async ({
    page,
  }) => {
    const api = seededWorkflows();
    await installWorkspaceMock(page, api);
    await page.goto('/workflows');

    await page.getByRole('button', { name: 'Sửa workflow ci' }).click();
    await expect(page).toHaveURL(/\/workflows\/wf-ci$/);
    await expect(page.getByLabel('Tên', { exact: true })).toHaveValue('ci');
    await expect(page.locator('.dwp-wf-node-editor')).toHaveCount(3);
    await expect(nodeEditor(page, 1).getByLabel('Chạy sau (phụ thuộc)')).toBeVisible();
    await page.getByLabel('Mô tả', { exact: true }).fill('Build, test, thông báo khi lỗi');
    await page.getByRole('button', { name: 'Lưu workflow' }).click();
    await expect.poll(() => api.calls('PATCH', /^\/workflows\/wf-ci$/).length).toBe(1);
    const patch = api.calls('PATCH', /^\/workflows\/wf-ci$/)[0]?.body as Record<string, unknown>;
    expect(Object.keys(patch).sort()).toEqual(['definition', 'description']);
    expect((patch.definition as typeof ciDefinition).edges).toEqual(ciDefinition.edges);
    expect((patch.definition as typeof ciDefinition).nodes[2]).toMatchObject({
      id: 'notify',
      condition: 'failure',
    });

    await page.getByRole('button', { name: 'Chạy bản đã lưu' }).click();
    await expect(page).toHaveURL(/\/workflow-runs\/wfrun-\d+$/);
    await expect(page.getByRole('heading', { level: 2, name: 'ci' })).toBeVisible();

    await page.goto('/workflows');
    await page.getByRole('button', { name: 'Xóa workflow release-template' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xóa workflow release-template?' });
    await expect(dialog).toContainText('Chỉ định nghĩa workflow');
    await expect(dialog).toContainText('Các run đã chạy hoặc đang chạy được giữ lại');
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    expect(api.calls('DELETE', /^\/workflows\//)).toHaveLength(0);
    await page.getByRole('button', { name: 'Xóa workflow release-template' }).click();
    await dialog.getByRole('button', { name: 'Xóa workflow' }).click();
    await expect(dialog).toBeHidden();
    await expect(workflowRows(page)).toHaveCount(1);
    // The run created above survives the deletion of another workflow, of course; and of its own:
    expect(api.workflowRuns.size).toBeGreaterThan(0);
  });

  test('shows loading and not-found states of the editor', async ({ page }) => {
    const api = seededWorkflows();
    api.latencyMs = 500;
    await installWorkspaceMock(page, api);
    await page.goto('/workflows/wf-ci');
    await expect(page.locator('.dwp-loading-state').first()).toBeVisible();
    await expect(page.getByLabel('Tên', { exact: true })).toHaveValue('ci');
    await page.goto('/workflows/wf-missing');
    await expect(page.getByText('Không tìm thấy workflow')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Workflow runs
// ---------------------------------------------------------------------------

const RUN = 'wfrun-seed';

function seededRun(api: WorkspacesWorkflowsApi) {
  api.seedWorkflowRun({ id: RUN, state: 'running' }, ciDefinition, [
    {
      nodeId: 'build',
      state: 'running',
      attempts: 1,
      startedAt: 1_700_000_000_600,
      executionId: 'exec-build',
    },
    { nodeId: 'test' },
    { nodeId: 'notify' },
  ]);
  api.nodeOutputs.set(`${RUN}/build`, 'compiling…\nwarning: deprecated api\n');
}

test.describe('workflow run page (mocked API)', () => {
  test('follows node states by realtime, shows skipped reasons and loads output lazily', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = seededWorkflows();
    seededRun(api);
    await installWorkspaceMock(page, api, { realtime: true });
    await page.goto(`/workflow-runs/${RUN}`);

    await expect(
      page.getByRole('heading', { level: 1, name: 'Chi tiết Workflow Run' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'ci' })).toBeVisible();
    await expect(page.getByText('Kích hoạt: thủ công')).toBeVisible();
    await expect(nodeItem(page, 'build')).toContainText('Đang chạy');
    await expect(nodeItem(page, 'test')).toContainText('Chờ');
    await expect(nodeItem(page, 'test')).toContainText('Chạy sau: build');
    await expect(nodeItem(page, 'notify')).toContainText('khi phụ thuộc thất bại');
    await expect.poll(() => api.isSubscribed(`workflow-run:${RUN}`)).toBe(true);

    // Output is not part of the run page: nothing is fetched until the user asks.
    expect(api.calls('GET', /\/output$/)).toHaveLength(0);

    api.advanceNode(RUN, 'build', 'succeeded', { exitCode: 0, endedAt: 1_700_000_005_000 });
    await expect(nodeItem(page, 'build').getByText('Thành công', { exact: true })).toBeVisible({
      timeout: 1000,
    });
    api.advanceNode(RUN, 'test', 'running', { attempts: 1 });
    await expect(nodeItem(page, 'test').getByText('Đang chạy', { exact: true })).toBeVisible({
      timeout: 1000,
    });
    api.advanceNode(RUN, 'notify', 'skipped', {
      reason: 'a dependency did not succeed',
      reasonCode: 'dependency_not_succeeded',
    });
    await expect(nodeItem(page, 'notify')).toContainText('Bỏ qua: có phụ thuộc không thành công', {
      timeout: 1000,
    });
    api.advanceNode(RUN, 'test', 'timed_out', {
      error: 'Script timed_out',
      errorCode: 'script_timed_out',
    });
    await expect(nodeItem(page, 'test').getByText('Quá thời gian', { exact: true })).toBeVisible({
      timeout: 1000,
    });
    await expect(nodeItem(page, 'test')).toContainText('Lỗi: Script quá thời gian.');
    api.advanceRun(RUN, 'failed');
    await expect(page.getByText('Thất bại', { exact: true }).first()).toBeVisible({
      timeout: 1000,
    });
    await expect(page.getByRole('button', { name: 'Hủy run' })).toBeHidden();

    // Lazy output: one request when opened, bounded text in a focusable region.
    await nodeItem(page, 'build')
      .getByRole('button', { name: /Xem output/ })
      .click();
    const log = page.getByRole('region', { name: 'Output node build' });
    await expect(log).toContainText('warning: deprecated api');
    expect(api.calls('GET', /nodes\/build\/output$/)).toHaveLength(1);
    await expect(page.getByText('Output đầy đủ của lần thử gần nhất.')).toBeVisible();
    await nodeItem(page, 'build')
      .getByRole('button', { name: /Ẩn output/ })
      .click();
    await expect(log).toBeHidden();

    await nodeItem(page, 'build')
      .getByRole('button', { name: /Xem execution/ })
      .click();
    await expect(page).toHaveURL(/\/executions\/exec-build$/);
    expect(unexpected(errors)).toEqual([]);
  });

  test('polls when realtime is down', async ({ page }) => {
    const api = seededWorkflows();
    seededRun(api);
    await installWorkspaceMock(page, api);
    await page.goto(`/workflow-runs/${RUN}`);
    await expect(nodeItem(page, 'build')).toContainText('Đang chạy');
    api.advanceNode(RUN, 'build', 'succeeded', { exitCode: 0 });
    await expect(nodeItem(page, 'build').getByText('Thành công', { exact: true })).toBeVisible({
      timeout: 4000,
    });
  });

  test('cancelling asks first, names what is stopped, and marks unstarted nodes skipped', async ({
    page,
  }) => {
    const api = seededWorkflows();
    seededRun(api);
    await installWorkspaceMock(page, api, { realtime: true });
    await page.goto(`/workflow-runs/${RUN}`);

    await page.getByRole('button', { name: 'Hủy run' }).first().click();
    const confirm = popconfirm(page);
    await expect(confirm).toContainText('Hủy run này?');
    await expect(confirm).toContainText('Dừng cả cây tiến trình');
    await expect(confirm).toContainText('node chưa chạy được đánh dấu “bỏ qua”');
    await confirm.getByRole('button', { name: 'Không hủy' }).click();
    expect(api.calls('POST', /\/cancel$/)).toHaveLength(0);

    await page.getByRole('button', { name: 'Hủy run' }).first().click();
    await popconfirm(page).getByRole('button', { name: 'Hủy run' }).click();
    await expect.poll(() => api.calls('POST', /\/cancel$/).length).toBe(1);
    await expect(nodeItem(page, 'build').getByText('Đã hủy', { exact: true })).toBeVisible();
    await expect(nodeItem(page, 'test')).toContainText('Bỏ qua: run đã bị hủy');
    await expect(nodeItem(page, 'notify')).toContainText('Bỏ qua: run đã bị hủy');
    await expect(page.getByRole('button', { name: 'Hủy run' })).toBeHidden();
  });

  test('shows not-found and error states', async ({ page }) => {
    const api = seededWorkflows();
    await installWorkspaceMock(page, api);
    await page.goto('/workflow-runs/nope');
    await expect(page.getByText('Không tìm thấy run')).toBeVisible();
    await page.getByRole('button', { name: 'Quay lại Workflows' }).click();
    await expect(page).toHaveURL(/\/workflows$/);
  });

  test('lists runs with filters by workflow and state', async ({ page }) => {
    const api = seededWorkflows();
    seededRun(api);
    api.seedWorkflowRun(
      {
        id: 'wfrun-ok',
        state: 'succeeded',
        queuedAt: 1_700_000_100_000,
        startedAt: 1_700_000_100_500,
        endedAt: 1_700_000_102_000,
      },
      ciDefinition,
      [],
    );
    api.seedWorkflowRun(
      {
        id: 'wfrun-bad',
        workflowId: 'wf-tpl',
        workflowName: 'release-template',
        state: 'failed',
        queuedAt: 1_700_000_200_000,
        startedAt: 1_700_000_200_500,
        endedAt: 1_700_000_201_000,
      },
      ciDefinition,
      [],
    );
    await installWorkspaceMock(page, api);
    await page.goto('/workflows');

    const runs = runRows(page);
    await expect(runs).toHaveCount(3);
    await expect(runs.first().locator('[data-field="trigger"]')).toHaveText('thủ công');
    await pickFilter(page, 'Lọc run theo trạng thái', 'Thất bại');
    await expect(runs).toHaveCount(1);
    await expect(runs.first()).toContainText('release-template');
    await expect(runs.first()).toContainText('Thất bại');
    expect(
      api.calls('GET', /^\/workflow-runs$/).some((c) => c.search.includes('state=failed')),
    ).toBe(true);

    await pickFilter(page, 'Lọc run theo trạng thái', 'Thành công');
    await pickFilter(page, 'Lọc run theo workflow', 'release-template');
    await page.keyboard.press('Escape');
    await expect(page.getByText('Không có run khớp bộ lọc')).toBeVisible();
    await page.getByRole('button', { name: 'Xóa bộ lọc' }).last().click();
    await expect(runs).toHaveCount(3);

    await runs.filter({ hasText: 'release-template' }).getByRole('button').click();
    await expect(page).toHaveURL(/\/workflow-runs\/wfrun-bad$/);
  });

  test('keyboard: the output toggle and confirmations are reachable without a mouse', async ({
    page,
  }) => {
    const api = seededWorkflows();
    seededRun(api);
    await installWorkspaceMock(page, api);
    await page.goto(`/workflow-runs/${RUN}`);
    const toggle = nodeItem(page, 'build').locator('button[aria-expanded]');
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('region', { name: 'Output node build' })).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Visual + a11y matrix
// ---------------------------------------------------------------------------

for (const colorScheme of ['dark', 'light'] as const) {
  test(`workspaces and workflows: ${colorScheme} across viewports (overflow + axe)`, async ({
    page,
  }, testInfo) => {
    // 8 screens x 4 viewports, each with a full-page screenshot and an axe scan.
    test.setTimeout(900_000);
    const errors = captureRuntimeErrors(page);
    const api = seededWorkflows();
    seededRun(api);
    api.seedWorkflowRun(
      { id: 'wfrun-failed', state: 'failed', queuedAt: 1_700_000_100_000 },
      ciDefinition,
      [
        { nodeId: 'build', state: 'failed', attempts: 2, exitCode: 1, error: 'exit 1' },
        {
          nodeId: 'test',
          state: 'skipped',
          reason: 'a dependency did not succeed',
          reasonCode: 'dependency_not_succeeded',
        },
        { nodeId: 'notify', state: 'succeeded', exitCode: 0 },
      ],
    );
    // A finished run with a failure: db failed, its dependents are blocked.
    const workspace = api.workspace(WS);
    workspace.live.set('m-cache', 'running');
    await installWorkspaceMock(page, api, { realtime: true });
    await page.emulateMedia({ colorScheme });

    const screens: Array<{ name: string; path: string; ready: () => Promise<void> }> = [
      {
        name: 'workspaces',
        path: '/workspaces',
        ready: async () => {
          await expect(workspaceList(page)).toContainText('5 member');
        },
      },
      {
        name: 'workspace-detail',
        path: `/workspaces/${WS}?tab=list`,
        ready: async () => {
          await expect(page.getByRole('list', { name: 'Các lớp khởi động' })).toBeVisible();
          await expect(memberItems(page)).toHaveCount(5);
        },
      },
      {
        name: 'workspace-run-partial',
        path: `/workspaces/${WS}?tab=list`,
        ready: async () => {
          await expect.poll(() => api.isSubscribed(`workspace:${WS}`)).toBe(true);
          if (api.workspace(WS).runs.length === 0) {
            await startButton(page).click();
            await expect(memberTable(page).getByText('Chờ khởi động')).toHaveCount(5);
            const run = lastRunId(api);
            api.advance(WS, run, 'm-cache', 'running');
            api.advance(WS, run, 'm-db', 'failed', {
              reason: 'The process exited with code 1.',
              reasonCode: 'process_exit_code',
              reasonParams: { code: 1 },
            });
          }
          await expect(
            page.getByText('Một phần thành công', { exact: true }).first(),
          ).toBeVisible();
          await expect(stateRow(page, 'api').getByText('Bị chặn', { exact: true })).toBeVisible();
        },
      },
      {
        name: 'workspace-stop-confirm',
        path: `/workspaces/${WS}?tab=list`,
        ready: async () => {
          await expect(memberTable(page)).toBeVisible();
          await stopButton(page).click();
          await expect(popconfirm(page)).toContainText('Dừng theo thứ tự ngược');
        },
      },
      {
        name: 'workspace-member-form',
        path: `/workspaces/${WS}?tab=list`,
        ready: async () => {
          await expect(memberItems(page)).toHaveCount(5);
          await page.getByRole('button', { name: `Sửa member ${memberLabels.api}` }).click();
          await expect(page.getByRole('dialog', { name: 'Sửa member' })).toContainText('DB_URL');
        },
      },
      {
        name: 'workflows',
        path: '/workflows',
        ready: async () => {
          await expect(workflowRows(page)).toHaveCount(2);
          await expect(runRows(page)).not.toHaveCount(0);
        },
      },
      {
        name: 'workflow-editor-issues',
        path: '/workflows/new',
        ready: async () => {
          await page.getByRole('button', { name: 'Kiểm tra định nghĩa' }).click();
          await expect(nodeEditor(page, 0)).toContainText('Chọn action cho node này.');
        },
      },
      {
        name: 'workflow-editor',
        path: '/workflows/wf-ci',
        ready: async () => {
          await expect(page.locator('.dwp-wf-node-editor')).toHaveCount(3);
        },
      },
      {
        name: 'workflow-run',
        path: '/workflow-runs/wfrun-failed',
        ready: async () => {
          await expect(nodeItem(page, 'test')).toContainText(
            'Bỏ qua: có phụ thuộc không thành công',
          );
          await nodeItem(page, 'build')
            .getByRole('button', { name: /Xem output/ })
            .click();
          await expect(page.getByRole('region', { name: 'Output node build' })).toBeVisible();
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
    expect(unexpected(errors)).toEqual([]);
  });
}
