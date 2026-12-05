import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  allProcesses,
  makeListener,
  makeProcess,
  processFixtures,
  ProcessPortsApi,
} from './processes-ports-support';
import { openDisplay, openFilters, setSize, type ListSizeName } from './list-support';
import {
  alpha,
  beta,
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  installMock,
  makeExecution,
  viewports,
} from './support';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A process that holds port 3000 and is not managed by the portal. */
const devServer = makeProcess({
  pid: 5200,
  name: 'node',
  command: 'node',
  args: ['server.js'],
});
const hidden = makeProcess({ pid: 777, name: 'secret', command: 'secretd', user: 'root' });

function seeded(options: { occupied?: boolean } = {}) {
  const alphaProject = structuredClone(alpha);
  const run = alphaProject.actions.find((action) => action.id === 'a-alpha-run');
  if (run) run.port = 3000;
  const api = new ProcessPortsApi([alphaProject, structuredClone(beta)]);
  api.seedProcesses(...allProcesses, devServer);
  api.seedListeners(
    ...(options.occupied === false ? [] : [makeListener(3000, devServer)]),
    makeListener(4173, processFixtures.vite, { family: 'tcp6', address: '::' }),
    makeListener(5432, processFixtures.postgres, { address: '127.0.0.1' }),
    makeListener(8000, processFixtures.http),
    makeListener(8080, null, { pid: hidden.pid }),
  );
  api.seedBindings({
    id: 'b-1',
    projectId: 'p-alpha',
    actionId: 'a-alpha-run',
    port: 3001,
    label: 'dev server',
    createdAt: 1,
    updatedAt: 1,
  });
  api.runResult = makeExecution({ id: 'exec-run', state: 'running' });
  return api;
}

// A table on wide viewports, rows on narrow ones.
const processRows = (page: Page) =>
  page.locator(
    'table[aria-label="Danh sách process"] tbody tr.ant-table-row, ul[aria-label="Danh sách process"] > li',
  );
const listenerRows = (page: Page) =>
  page.locator('table[aria-label="Cổng đang lắng nghe"] tbody tr.ant-table-row');
const stopCalls = (api: ProcessPortsApi) => api.calls('POST', /^\/processes\/\d+\/stop$/);
const rowOf = (page: Page, text: string) => processRows(page).filter({ hasText: text });

/** The scope and the state filters live in the Tray's "Bộ lọc" dialog (list frame v2). */
async function showAllProcesses(page: Page) {
  await openFilters(page);
  await page.getByText('Tất cả process', { exact: true }).click();
  await expect(processRows(page)).toHaveCount(allProcesses.length + 1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: /^Bộ lọc/ })).toHaveCount(0);
}

/** Opens the "Binding" list of the Ports screen (listeners and bindings are two tabs). */
async function openBindingsTab(page: Page) {
  await page.getByRole('tab', { name: 'Binding' }).click();
  await expect(page.getByRole('region', { name: /Binding cổng/ })).toBeVisible();
}

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

test.describe('processes screen (mocked API)', () => {
  test('lists portal processes, switches scope, filters by status and search', async ({ page }) => {
    const errors = captureRuntimeErrors(page);
    const api = seeded();
    await installMock(page, api);
    await page.goto('/processes');

    // Portal scope: managed, orphan and lost only; the tree is arranged parent before child.
    await expect(processRows(page)).toHaveCount(5);
    await expect(page.getByRole('heading', { name: 'Processes', level: 1 })).toBeVisible();
    const pids = await processRows(page).locator('.dwp-pp-pid').allTextContents();
    expect(pids.indexOf('pid 4100')).toBeLessThan(pids.indexOf('pid 4101'));
    expect(pids.indexOf('pid 4101')).toBeLessThan(pids.indexOf('pid 4102'));
    // Every status is a word plus an icon, not only a color.
    const managedRow = rowOf(page, 'npm').first();
    await expect(managedRow.getByText('Do portal quản lý', { exact: true })).toBeVisible();
    await expect(managedRow.locator('.dwp-pp-tag [aria-hidden="true"]').first()).toBeVisible();
    await expect(rowOf(page, 'worker').getByText('Mất theo dõi', { exact: true })).toBeVisible();
    await expect(rowOf(page, 'old-run').getByText('Đã mất', { exact: true })).toBeVisible();
    expect(api.calls('GET', /^\/processes$/)[0]?.search).toContain('scope=portal');

    // Scope "all" adds every unmanaged process.
    await showAllProcesses(page);
    await expect(rowOf(page, 'postgres').getByText('Ngoài portal', { exact: true })).toBeVisible();
    expect(
      api.calls('GET', /^\/processes$/).some((call) => call.search.includes('scope=all')),
    ).toBe(true);

    // Status filter with counts.
    await openFilters(page);
    await page.getByText('Ngoài portal (5)', { exact: true }).click();
    await expect(processRows(page)).toHaveCount(5);
    await page.getByText('Tất cả (10)', { exact: true }).click();
    await expect(processRows(page)).toHaveCount(10);
    await page.keyboard.press('Escape');

    // Search matches pid, name, command line and user, and is also sent to the server.
    await page.getByLabel('Tìm process').fill('http.server');
    await expect(processRows(page)).toHaveCount(1);
    await expect(processRows(page).first()).toContainText('python3');
    await expect
      .poll(() =>
        api.calls('GET', /^\/processes$/).some((call) => call.search.includes('query=http.server')),
      )
      .toBe(true);
    await page.getByLabel('Tìm process').fill('zzz-no-match');
    await expect(page.getByText('Không có process khớp bộ lọc')).toBeVisible();
    await page.getByRole('button', { name: 'Xóa bộ lọc' }).click();
    await expect(processRows(page)).toHaveCount(10);
    expect(errors).toEqual([]);
  });

  test('refreshes on demand and can pause the automatic refresh', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/processes');
    await expect(processRows(page)).toHaveCount(5);
    const before = api.calls('GET', /^\/processes$/).length;
    await page.getByRole('button', { name: 'Làm mới' }).click();
    await expect.poll(() => api.calls('GET', /^\/processes$/).length).toBeGreaterThan(before);
    const toggle = page.getByRole('switch', { name: /Tự động làm mới/ });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
  });

  test('opens the detail drawer with the process tree and navigates within it', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/processes');
    await page.getByRole('button', { name: 'Mở chi tiết process 4100 npm' }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByText('Process 4100 · npm')).toBeVisible();
    await expect(
      drawer.getByText('Do portal khởi chạy và đang được portal điều khiển.'),
    ).toBeVisible();
    const tree = drawer.getByRole('list', { name: 'Cây process' });
    await expect(tree.getByRole('listitem')).toHaveCount(3);
    await expect(tree).toContainText('4100 · npm (đang xem)');
    await tree.getByRole('button', { name: 'Xem process 4101 vite' }).click();
    await expect(drawer.getByText('Process 4101 · vite')).toBeVisible();
    await expect(tree.getByRole('listitem')).toHaveCount(2);
    expect(api.calls('GET', /^\/processes\/4101$/)).not.toHaveLength(0);
    // Escape closes the drawer and returns to the list.
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  test('opens the detail from a deep link and reports a vanished process', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/processes?pid=5100');
    await expect(page.getByRole('dialog').getByText('Process 5100 · python3')).toBeVisible();
    await page.getByRole('button', { name: 'Đóng', exact: true }).first().click();
    await page.goto('/processes?pid=31337');
    await expect(page.getByText('Process 31337 đã thoát')).toBeVisible();
  });

  test('stops a managed process after a plain confirmation and sends expectedStartTicks', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/processes');
    await page.getByRole('button', { name: 'Dừng process 4100 npm' }).click();
    const dialog = page.getByRole('dialog', { name: 'Dừng process 4100?' });
    await expect(dialog).toContainText('Portal quản lý process này');
    await expect(dialog.getByRole('checkbox')).toHaveCount(0);
    expect(stopCalls(api)).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Dừng', exact: true }).click();
    await expect(page.getByText('Đã hủy execution và dừng process 4100.')).toBeVisible();
    expect(stopCalls(api)).toHaveLength(1);
    expect(stopCalls(api)[0]?.body).toEqual({ expectedStartTicks: 410_000 });
    // The root and its descendants are gone after the refresh.
    await expect(processRows(page)).toHaveCount(2);
  });

  test('keyboard: the stop confirmation can be cancelled with Escape without stopping', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/processes');
    await page.getByRole('button', { name: 'Dừng process 4200 worker' }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Dừng process 4200?' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(stopCalls(api)).toHaveLength(0);
    await expect(processRows(page)).toHaveCount(5);
  });

  test('an unmanaged process needs an explicit acknowledgement before it is stopped', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/processes');
    await showAllProcesses(page);
    await page.getByRole('button', { name: 'Dừng process 5100 python3' }).click();
    const dialog = page.getByRole('dialog', { name: 'Dừng process 5100?' });
    // The consequence names the pid, the command and the risk.
    await expect(dialog).toContainText('5100');
    await expect(dialog).toContainText('python3 -m http.server 8000');
    await expect(dialog).toContainText('Không do portal quản lý');
    await expect(dialog).toContainText('mất dữ liệu');
    const confirm = dialog.getByRole('button', { name: 'Dừng process không được quản lý' });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('checkbox').check();
    await expect(confirm).toBeEnabled();
    expect(stopCalls(api)).toHaveLength(0);
    await confirm.click();
    await expect(page.getByText('Đã dừng process 5100.')).toBeVisible();
    expect(stopCalls(api)).toHaveLength(1);
    expect(stopCalls(api)[0]?.body).toEqual({ acknowledged: true, expectedStartTicks: 510_000 });
    await expect(processRows(page)).toHaveCount(allProcesses.length);
  });

  test('protected processes explain why they cannot be stopped and have no stop button', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/processes');
    await showAllProcesses(page);
    for (const [pid, name] of [
      [1, 'systemd'],
      [2000, 'dwp-server'],
    ] as const) {
      const row = rowOf(page, name).first();
      await expect(row.getByText('Được bảo vệ', { exact: true })).toBeVisible();
      await expect(row.getByText('Không thể dừng')).toBeVisible();
      await expect(
        page.getByRole('button', { name: new RegExp(`^Dừng process ${pid} `) }),
      ).toHaveCount(0);
    }
    await page.getByRole('button', { name: 'Mở chi tiết process 1 systemd' }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByText('Không thể dừng process này')).toBeVisible();
    await expect(drawer.getByText(/Portal không bao giờ dừng các process này/)).toBeVisible();
    await expect(drawer.getByRole('button', { name: /^Dừng process/ })).toHaveCount(0);
    expect(stopCalls(api)).toHaveLength(0);
  });

  test('a lost process cannot be stopped either', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/processes');
    await expect(page.getByRole('button', { name: /^Dừng process 4300/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Mở chi tiết process 4300 old-run' }).click();
    await expect(page.getByRole('dialog').getByText('Lý do mất dấu')).toBeVisible();
    await expect(
      page
        .getByRole('dialog')
        .getByText('Process không còn tồn tại sau khi backend khởi động lại.'),
    ).toBeVisible();
  });

  const failures = [
    { kind: 'identity', title: 'Pid 5100 đã thuộc về một process khác', stale: true },
    { kind: 'protected', title: 'Process được bảo vệ', stale: false },
    { kind: 'not_found', title: 'Không tìm thấy process 5100', stale: true },
  ] as const;
  for (const failure of failures) {
    test(`stop failure ${failure.kind} is reported clearly`, async ({ page }) => {
      const api = seeded();
      api.stopFailures.set(5100, failure.kind);
      await installMock(page, api);
      await page.goto('/processes');
      await showAllProcesses(page);
      const before = api.calls('GET', /^\/processes$/).length;
      await page.getByRole('button', { name: 'Dừng process 5100 python3' }).click();
      const dialog = page.getByRole('dialog', { name: 'Dừng process 5100?' });
      await dialog.getByRole('checkbox').check();
      await dialog.getByRole('button', { name: 'Dừng process không được quản lý' }).click();
      await expect(dialog.getByRole('alert').filter({ hasText: failure.title })).toBeVisible();
      await expect(dialog).toBeVisible();
      if (failure.stale) {
        // The pid changed or vanished: submit is disabled and the list is refreshed.
        await expect(
          dialog.getByRole('button', { name: 'Dừng process không được quản lý' }),
        ).toBeDisabled();
        await expect.poll(() => api.calls('GET', /^\/processes$/).length).toBeGreaterThan(before);
      }
      // The modal's own close icon is named "Đóng" by the antd locale too: use the footer button.
      await dialog
        .locator('.ant-modal-footer')
        .getByRole('button', { name: /Đóng|Không dừng/ })
        .click();
      await expect(dialog).toBeHidden();
    });
  }

  test('loading, error with retry, and empty states', async ({ page }) => {
    const api = seeded();
    api.latencyMs = 500;
    api.processFailures = 1;
    await installMock(page, api);
    await page.goto('/processes');
    await expect(page.getByText('Đang tải danh sách process')).toBeAttached();
    await expect(page.getByText('Không tải được danh sách process')).toBeVisible();
    await expect(page.getByText('Không đọc được danh sách process.')).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(processRows(page)).toHaveCount(5);

    // Empty portal scope offers the way to "all".
    const emptyPage = await page.context().newPage();
    const emptyApi = seeded();
    emptyApi.seedProcesses(processFixtures.postgres);
    await installMock(emptyPage, emptyApi);
    await emptyPage.goto('/processes');
    await expect(emptyPage.getByText('Chưa có process nào do portal quản lý')).toBeVisible();
    await emptyPage.getByRole('button', { name: 'Xem tất cả process' }).click();
    await expect(emptyPage.getByText('Ngoài portal', { exact: true }).first()).toBeVisible();
    await emptyPage.close();
  });

  test('shows a notice when the list is truncated', async ({ page }) => {
    const api = seeded();
    api.forceProcessLimit = 2;
    await installMock(page, api);
    await page.goto('/processes');
    await expect(page.getByText('Danh sách bị cắt bớt')).toBeVisible();
    await expect(processRows(page)).toHaveCount(2);
  });

  test('narrow viewport renders cards and the stop flow still works', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/processes');
    const cards = page.getByRole('list', { name: 'Danh sách process' }).getByRole('listitem');
    await expect(cards).toHaveCount(5);
    await expectNoHorizontalOverflow(page, 'processes/390');
    await page.getByRole('button', { name: 'Dừng process 4200 worker' }).click();
    await page
      .getByRole('dialog', { name: 'Dừng process 4200?' })
      .getByRole('button', { name: 'Dừng', exact: true })
      .click();
    await expect(page.getByText('Đã dừng process 4200.')).toBeVisible();
    await expect(cards).toHaveCount(4);
  });
});

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

test.describe('ports screen (mocked API)', () => {
  test('lists listening ports with managed, unmanaged and unknown owners and no stop button', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = seeded();
    api.unreadableProcesses = 2;
    await installMock(page, api);
    await page.goto('/ports');
    await expect(page.getByRole('heading', { name: 'Ports', level: 1 })).toBeVisible();
    const rows = listenerRows(page);
    await expect(rows).toHaveCount(5);
    await expect(
      rows.filter({ hasText: 'vite' }).getByText('Do portal quản lý', { exact: true }),
    ).toBeVisible();
    await expect(
      rows.filter({ hasText: 'postgres' }).getByText('Ngoài portal', { exact: true }),
    ).toBeVisible();
    await expect(rows.filter({ hasText: '8080' }).getByText('Không rõ quyền')).toBeVisible();
    await expect(page.getByText('2 process không đọc được')).toBeVisible();
    // This screen never stops the owner of a port.
    await expect(page.getByRole('button', { name: /^Dừng/ })).toHaveCount(0);
    // A search narrows by port or owner command.
    await page.getByLabel('Tìm cổng', { exact: true }).fill('postgres');
    await expect(rows).toHaveCount(1);
    await page.getByLabel('Tìm cổng', { exact: true }).fill('zzz-none');
    await expect(page.getByText('Không có cổng nào khớp')).toBeVisible();
    await page.getByRole('button', { name: 'Xóa tìm kiếm' }).click();
    await expect(rows).toHaveCount(5);
    expect(errors).toEqual([]);
  });

  test('links the owner of a port to its process detail', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/ports');
    await page
      .getByRole('button', { name: /Xem trong Processes \(process 5000, cổng 5432\)/ })
      .click();
    await expect(page).toHaveURL(/\/processes\?pid=5000$/);
    await expect(page.getByRole('dialog').getByText('Process 5000 · postgres')).toBeVisible();
  });

  test('checks a port: occupied shows the owner and suggestions; a suggestion is free', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/ports');
    await page.getByLabel('Số cổng (1-65535)').fill('3000');
    await page.getByRole('button', { name: 'Kiểm tra cổng', exact: true }).click();
    const occupied = page.locator('.ant-alert', { hasText: 'Cổng 3000 đang được sử dụng' });
    await expect(occupied).toBeVisible();
    await expect(occupied).toContainText('pid 5200 · node server.js');
    await expect(occupied).toContainText('Ngoài portal');
    // 3001 is bound by another binding, so the nearest free suggestions start at 3002.
    await expect(page.getByRole('button', { name: 'Kiểm tra cổng gợi ý 3002' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Kiểm tra cổng gợi ý 3001' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Kiểm tra cổng gợi ý 3002' }).click();
    await expect(page.getByText('Cổng 3002 còn trống')).toBeVisible();
    expect(api.calls('GET', /^\/ports\/3000\/suggest$/)[0]?.search).toBe('?count=3');
  });

  test('an unreadable owner is reported as unknown; invalid input is rejected locally', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/ports');
    const input = page.getByLabel('Số cổng (1-65535)');
    await input.fill('abc');
    await page.getByRole('button', { name: 'Kiểm tra cổng', exact: true }).click();
    await expect(page.getByText('Cổng chỉ gồm chữ số.')).toBeVisible();
    await input.fill('70000');
    await page.getByRole('button', { name: 'Kiểm tra cổng', exact: true }).click();
    await expect(page.getByText('Cổng phải nằm trong khoảng 1-65535.')).toBeVisible();
    expect(api.calls('GET', /^\/ports\/\d+$/)).toHaveLength(0);
    await input.fill('8080');
    await page.getByRole('button', { name: 'Kiểm tra cổng', exact: true }).click();
    await expect(page.getByText('Backend không đủ quyền đọc chủ cổng')).toBeVisible();
  });

  test('loading, error with retry and empty states', async ({ page }) => {
    const api = seeded();
    api.latencyMs = 500;
    api.portFailures = 1;
    await installMock(page, api);
    await page.goto('/ports');
    await expect(page.getByText('Đang tải danh sách cổng')).toBeAttached();
    await expect(page.getByText('Không tải được danh sách cổng')).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(listenerRows(page)).toHaveCount(5);

    const emptyPage = await page.context().newPage();
    const emptyApi = seeded();
    emptyApi.seedListeners();
    emptyApi.seedBindings();
    await installMock(emptyPage, emptyApi);
    await emptyPage.goto('/ports');
    await expect(emptyPage.getByText('Không có cổng TCP nào đang lắng nghe')).toBeVisible();
    await openBindingsTab(emptyPage);
    await expect(emptyPage.getByText('Chưa có binding cổng nào')).toBeVisible();
    await emptyPage.close();
  });

  test('bindings: create, BINDING_CONFLICT, edit and delete', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/ports');
    await openBindingsTab(page);
    const bindings = page.getByRole('region', { name: /Binding cổng/ });
    await expect(bindings.locator('tbody tr.ant-table-row')).toHaveCount(1);
    await expect(bindings).toContainText('alpha-web · Run');

    // Validation first, then a conflict with the existing binding of port 3001.
    await page.getByRole('button', { name: 'Thêm binding', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Thêm binding cổng' });
    await dialog.getByRole('button', { name: 'Thêm binding' }).click();
    await expect(dialog.getByText('Chọn project.')).toBeVisible();
    await expect(dialog.getByText('Cổng là số nguyên từ 1 đến 65535.')).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Project' }).click();
    await page.getByTitle('beta-api').click();
    await dialog.getByRole('spinbutton', { name: 'Cổng' }).fill('3001');
    await dialog.getByRole('button', { name: 'Thêm binding' }).click();
    await expect(dialog.locator('.ant-alert')).toContainText('BINDING_CONFLICT');
    await expect(dialog.locator('.ant-alert')).toContainText('đã được gán');
    await expect(dialog).toBeVisible();

    // A free port succeeds, with an action and a label.
    await dialog.getByRole('combobox', { name: 'Action' }).click();
    await page.getByTitle('Run').click();
    await dialog.getByRole('spinbutton', { name: 'Cổng' }).fill('9000');
    await dialog.getByRole('textbox', { name: 'Nhãn' }).fill('api');
    await dialog.getByRole('button', { name: 'Thêm binding' }).click();
    await expect(dialog).toBeHidden();
    const created = api.calls('POST', /^\/ports\/bindings$/).at(-1)?.body;
    expect(created).toEqual({
      projectId: 'p-beta',
      actionId: 'a-beta-run',
      port: 9000,
      label: 'api',
    });
    await expect(bindings.locator('tbody tr.ant-table-row')).toHaveCount(2);
    await expect(bindings).toContainText('beta-api · Run');

    // Edit sends only what changed; the target is read-only.
    await bindings
      .getByRole('button', { name: 'Sửa binding cổng 9000 của beta-api · Run' })
      .click();
    const edit = page.getByRole('dialog', { name: 'Sửa binding cổng 9000' });
    await expect(edit.getByRole('combobox', { name: 'Project' })).toBeDisabled();
    await edit.getByRole('textbox', { name: 'Nhãn' }).fill('api v2');
    await edit.getByRole('button', { name: 'Lưu binding' }).click();
    await expect(edit).toBeHidden();
    expect(api.calls('PATCH', /^\/ports\/bindings\/b-new-1$/)[0]?.body).toEqual({
      label: 'api v2',
    });
    await expect(bindings).toContainText('api v2');

    // Delete asks first and says that nothing is stopped.
    await bindings
      .getByRole('button', { name: 'Xóa binding cổng 9000 của beta-api · Run' })
      .click();
    const confirm = page.getByRole('dialog', { name: 'Xóa binding cổng 9000?' });
    await expect(confirm).toContainText('không có process nào bị dừng');
    expect(api.calls('DELETE', /^\/ports\/bindings\//)).toHaveLength(0);
    await confirm.getByRole('button', { name: 'Xóa binding' }).click();
    await expect(confirm).toBeHidden();
    expect(api.calls('DELETE', /^\/ports\/bindings\/b-new-1$/)).toHaveLength(1);
    await expect(bindings.locator('tbody tr.ant-table-row')).toHaveCount(1);
  });

  test('narrow viewport renders cards for listeners and bindings', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/ports');
    await expect(
      page.getByRole('list', { name: 'Cổng đang lắng nghe' }).getByRole('listitem'),
    ).toHaveCount(5);
    await expectNoHorizontalOverflow(page, 'ports/390');
    await openBindingsTab(page);
    await expect(
      page.getByRole('list', { name: 'Danh sách binding cổng' }).getByRole('listitem'),
    ).toHaveCount(1);
    await expectNoHorizontalOverflow(page, 'ports/390');
  });
});

// ---------------------------------------------------------------------------
// List frame v2 (LR-4d): density decides the fields, columns are chosen and remembered
// ---------------------------------------------------------------------------

const sizes: ListSizeName[] = ['small', 'normal', 'large', 'huge'];

/** Fields drawn anywhere in a list: a field without a value is not drawn for that item. */
const fieldUnion = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluateAll((items) => [
      ...new Set(
        items.flatMap((item) =>
          [...item.querySelectorAll('[data-field]')].map((node) => node.getAttribute('data-field')),
        ),
      ),
    ]);

test.describe('processes and ports on the list frame v2', () => {
  test.describe.configure({ timeout: 180_000 });

  const processFields: Record<ListSizeName, string[]> = {
    small: ['process', 'status', 'actions'],
    normal: ['process', 'status', 'rss', 'relation', 'actions'],
    large: [
      'process',
      'status',
      'rss',
      'relation',
      'cpu',
      'user',
      'threads',
      'ppid',
      'startedAt',
      'actions',
    ],
    huge: [
      'process',
      'status',
      'rss',
      'relation',
      'cpu',
      'user',
      'threads',
      'ppid',
      'startedAt',
      'command',
      'kernel',
      'execution',
      'root',
      'lost',
      'actions',
    ],
  };
  const portFields: Record<ListSizeName, string[]> = {
    small: ['port', 'process', 'actions'],
    normal: ['port', 'process', 'address', 'owner', 'bindings', 'actions'],
    large: ['port', 'process', 'address', 'owner', 'bindings', 'user', 'state', 'actions'],
    huge: [
      'port',
      'process',
      'address',
      'owner',
      'bindings',
      'user',
      'state',
      'args',
      'links',
      'actions',
    ],
  };

  test('AC-4: the density decides which fields a process and a port show', async ({ page }) => {
    const api = seeded();
    // The vite listener (port 4173) also has a binding, so the "bound to" field has a value.
    api.seedListeners(
      makeListener(3000, devServer),
      makeListener(4173, processFixtures.vite, {
        family: 'tcp6',
        address: '::',
        bindings: [
          {
            id: 'b-2',
            projectId: 'p-beta',
            actionId: null,
            port: 4173,
            label: 'preview',
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }),
      makeListener(5432, processFixtures.postgres, { address: '127.0.0.1' }),
      makeListener(8080, null, { pid: hidden.pid }),
    );
    await installMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    const processCounts: number[] = [];
    const portCounts: number[] = [];
    for (const size of sizes) {
      await page.goto(`/processes?view=list&size=${size}`);
      await expect(page.getByRole('list', { name: 'Danh sách process' })).toBeVisible();
      const processIds = await fieldUnion(page, 'ul[aria-label="Danh sách process"] > li');
      expect(processIds.sort(), `processes/${size}`).toEqual(processFields[size].slice().sort());
      processCounts.push(processIds.length);
      const first = page.locator('ul[aria-label="Danh sách process"] > li').first();
      const perItem = await first.locator('[data-field]').count();
      if (size === 'small') expect(perItem).toBeLessThanOrEqual(4);
      // Stop is reachable at every density: an icon at small, a labelled button above.
      const stop = page.getByRole('button', { name: 'Dừng process 4100 npm' });
      await expect(stop).toBeVisible();
      expect(((await stop.textContent()) ?? '').trim() === 'Dừng', `stop/${size}`).toBe(
        size !== 'small',
      );

      await page.goto(`/ports?view=list&size=${size}`);
      await expect(page.getByRole('list', { name: 'Cổng đang lắng nghe' })).toBeVisible();
      const portIds = await fieldUnion(page, 'ul[aria-label="Cổng đang lắng nghe"] > li');
      expect(portIds.sort(), `ports/${size}`).toEqual(portFields[size].slice().sort());
      portCounts.push(portIds.length);
    }
    expect(processCounts).toEqual([...processCounts].sort((a, b) => a - b));
    expect(new Set(processCounts).size).toBe(4);
    expect(new Set(portCounts).size).toBe(4);
  });

  test('AC-5 (ports): hide and reorder columns, keep them across a reload, reset', async ({
    page,
  }) => {
    await installMock(page, seeded());
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/ports?view=detail&size=normal');
    const table = page.locator('table[aria-label="Cổng đang lắng nghe"]');
    const headers = () =>
      table
        .locator('thead th')
        .evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()));
    await expect(table).toBeVisible();
    expect(await headers()).toEqual([
      'Cổng',
      'Chủ cổng',
      'Địa chỉ',
      'Process',
      'Gán cho',
      'Thao tác',
    ]);

    const dialog = await openDisplay(page);
    const columns = dialog.getByRole('region', { name: 'Chọn và sắp xếp cột' });
    await expect(columns.getByRole('checkbox', { name: 'Cổng' }).first()).toBeDisabled();
    await expect(columns.getByRole('checkbox', { name: 'Thao tác' })).toBeDisabled();
    const address = columns.getByRole('checkbox', { name: 'Địa chỉ' });
    await address.focus();
    await page.keyboard.press('Space');
    await expect(address).not.toBeChecked();
    const up = columns.getByRole('button', { name: /^Chuyển cột Gán cho lên vị trí/ });
    await up.focus();
    await page.keyboard.press('Enter');
    await expect(up).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(columns.getByRole('status')).toContainText('Cột Gán cho ở vị trí');
    await page.keyboard.press('Escape');
    const expected = await headers();
    expect(expected).not.toContain('Địa chỉ');
    expect(expected.indexOf('Gán cho')).toBeLessThan(expected.indexOf('Process'));
    const stored = JSON.parse(
      (await page.evaluate(() => localStorage.getItem('dwp.list.ports.cols.v1'))) ?? '{}',
    );
    expect(stored.custom).toBe(true);
    expect(stored.hidden).toContain('address');

    await setSize(page, 'large');
    expect(await headers()).toEqual(expected);
    await page.reload();
    await expect(table).toBeVisible();
    expect(await headers()).toEqual(expected);
    await expectNoHorizontalOverflow(page, 'ports custom columns');

    const again = await openDisplay(page);
    await again.getByRole('button', { name: 'Đặt lại theo cỡ' }).click();
    expect(await headers()).toContain('Địa chỉ');
    expect(await page.evaluate(() => localStorage.getItem('dwp.list.ports.cols.v1'))).toBeNull();
  });

  test('AC-5 (processes): the saved columns are kept; AC-3: one region with the pager in view', async ({
    page,
  }) => {
    const api = seeded();
    api.seedProcesses(
      ...Array.from({ length: 150 }, (_, index) =>
        makeProcess({ pid: 9000 + index, name: `proc-${index}`, command: 'sleep' }),
      ),
    );
    await installMock(page, api);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/processes?view=detail&pageSize=100');
    await openFilters(page);
    await page.getByText('Tất cả process', { exact: true }).click();
    await page.keyboard.press('Escape');
    // 100 per page and the table is virtual: only the visible rows exist in the DOM.
    const rows = page.locator('.dwp-lv .ant-table-row');
    await expect(rows.first()).toBeVisible();
    await expect(page.locator('.dwp-lv')).toHaveAttribute('data-virtual', 'true');
    const count = await rows.count();
    console.log(`AC3 processes: ${count} rows in the DOM (100 on the page)`);
    expect(count).toBeLessThanOrEqual(70);
    const metrics = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight,
      inner: window.innerHeight,
    }));
    expect(metrics.scroll).toBeLessThanOrEqual(metrics.inner);
    const pager = page.getByRole('navigation', { name: 'Phân trang process' });
    await expect(pager).toBeInViewport();
    const box = (await pager.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    console.log(`AC3 processes: pager bottom y=${Math.round(box.y + box.height)}`);
    // Hidden columns survive a reload (shared mechanism with the other lists).
    const dialog = await openDisplay(page);
    await dialog
      .getByRole('region', { name: 'Chọn và sắp xếp cột' })
      .getByRole('checkbox', { name: 'RSS' })
      .uncheck();
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(page.locator('.dwp-lv .ant-table-row').first()).toBeVisible();
    const heads = await page
      .locator('.dwp-lv thead th')
      .evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()));
    expect(heads).not.toContain('RSS');
  });
});

// ---------------------------------------------------------------------------
// Port preflight before running an action (SC-005)
// ---------------------------------------------------------------------------

test.describe('port preflight (mocked API)', () => {
  const runCalls = (api: ProcessPortsApi) => api.calls('POST', /^\/actions\/[^/]+\/run$/);

  test('a taken port is resolved in two actions: Run, then change port and run', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    // Action 1: Run.
    await page.getByRole('button', { name: 'Chạy Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Cổng 3000 đang được sử dụng' });
    await expect(dialog).toContainText('Ngoài portal');
    await expect(dialog).toContainText('pid 5200 · node server.js');
    await expect(dialog).toContainText('Portal không tự dừng chủ của cổng');
    expect(runCalls(api)).toHaveLength(0);
    expect(api.calls('POST', /^\/ports\/preflight$/)[0]?.body).toEqual({ actionId: 'a-alpha-run' });
    // Suggestions skip 3001 (bound to this action's binding) -> 3002, 3003, 3004.
    await expect(dialog.getByRole('button', { name: /^Đổi cổng của action sang/ })).toHaveCount(3);
    // Action 2: change the port and run.
    await dialog.getByRole('button', { name: 'Đổi cổng của action sang 3002' }).click();
    await expect(dialog).toBeHidden();
    expect(api.calls('PATCH', /^\/actions\/a-alpha-run$/)[0]?.body).toEqual({ port: 3002 });
    await expect.poll(() => runCalls(api).length).toBe(1);
    await expect(page.getByText('cổng 3002')).toBeVisible();
    // The owner was never touched.
    expect(api.calls('POST', /^\/processes\//)).toHaveLength(0);
  });

  test('"Chạy vẫn" runs without changing the port and "Hủy" does nothing', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Chạy Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Cổng 3000 đang được sử dụng' });
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    await expect(dialog).toBeHidden();
    expect(runCalls(api)).toHaveLength(0);
    await page.getByRole('button', { name: 'Chạy Run', exact: true }).click();
    await dialog.getByRole('button', { name: 'Chạy vẫn' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => runCalls(api).length).toBe(1);
    expect(api.calls('PATCH', /^\/actions\//)).toHaveLength(0);
  });

  test('a free port runs immediately; an action without port is not checked', async ({ page }) => {
    const api = seeded({ occupied: false });
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Chạy Build', exact: true }).click();
    await expect.poll(() => runCalls(api).length).toBe(1);
    expect(api.calls('POST', /^\/ports\/preflight$/)).toHaveLength(0);
    await page.getByRole('button', { name: 'Chạy Run', exact: true }).click();
    await expect.poll(() => runCalls(api).length).toBe(2);
    expect(api.calls('POST', /^\/ports\/preflight$/)).toHaveLength(1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('an unreadable owner is shown as unknown and offers no link to a process', async ({
    page,
  }) => {
    const api = seeded();
    api.seedListeners(makeListener(3000, null, { pid: hidden.pid }));
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Chạy Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Cổng 3000 đang được sử dụng' });
    await expect(dialog).toContainText('Không rõ quyền');
    await expect(dialog.getByRole('button', { name: /Xem process/ })).toHaveCount(0);
  });

  test('when the check itself fails the user can still run or cancel', async ({ page }) => {
    const api = seeded();
    api.preflightFailures = 1;
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Chạy Run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Không kiểm tra được cổng của Run' });
    await expect(dialog.getByRole('alert')).toContainText('Không kiểm tra được cổng.');
    await dialog.getByRole('button', { name: 'Chạy vẫn' }).click();
    await expect.poll(() => runCalls(api).length).toBe(1);
  });

  test('quick actions in the project listing run the same preflight', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Run alpha-web' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cổng 3000 đang được sử dụng' });
    await expect(dialog).toBeVisible();
    expect(runCalls(api)).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Chạy vẫn' }).click();
    await expect.poll(() => runCalls(api).length).toBe(1);
    // Build has no port: it runs without a preflight.
    expect(api.calls('POST', /^\/ports\/preflight$/)).toHaveLength(1);
  });

  test('the action form edits, clears and validates the port', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await expect(page.getByText('cổng 3000')).toBeVisible();
    await page.getByRole('button', { name: 'Sửa Run' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sửa action Run' });
    const port = dialog.getByRole('spinbutton', { name: 'Cổng (TCP)' });
    await expect(port).toHaveValue('3000');
    await port.fill('');
    await dialog.getByRole('button', { name: 'Lưu action' }).click();
    await expect(dialog).toBeHidden();
    expect(api.calls('PATCH', /^\/actions\/a-alpha-run$/)[0]?.body).toEqual({ port: null });
    await expect(page.getByText('cổng 3000')).toHaveCount(0);

    await page.getByRole('button', { name: 'Thêm action' }).click();
    const create = page.getByRole('dialog', { name: 'Thêm action' });
    await create.locator('#name').fill('Serve');
    await create.locator('#category').fill('serve');
    await create.locator('#executable').fill('npm');
    await create.getByRole('spinbutton', { name: 'Cổng (TCP)' }).fill('4000');
    await create.getByRole('button', { name: 'Thêm action' }).click();
    await expect(create).toBeHidden();
    const body = api.calls('POST', /^\/projects\/p-alpha\/actions$/)[0]?.body as { port?: number };
    expect(body.port).toBe(4000);
    await expect(page.getByText('cổng 4000')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Visual + a11y matrix
// ---------------------------------------------------------------------------

for (const colorScheme of ['dark', 'light'] as const) {
  test(`processes, ports and conflict dialog: ${colorScheme} across viewports (overflow + axe)`, async ({
    page,
  }, testInfo) => {
    // 6 screens x 4 viewports, each with a full-page screenshot and an axe scan.
    test.setTimeout(480_000);
    const errors = captureRuntimeErrors(page);
    const api = seeded();
    await installMock(page, api);
    await page.emulateMedia({ colorScheme });

    const screens: Array<{ name: string; path: string; ready: () => Promise<void> }> = [
      {
        name: 'processes',
        path: '/processes',
        ready: async () => {
          await showAllProcesses(page);
          await expect(page.getByText('Ngoài portal', { exact: true }).first()).toBeVisible();
          await expect(page.getByText('Được bảo vệ', { exact: true }).first()).toBeVisible();
        },
      },
      {
        name: 'process-detail',
        path: '/processes',
        ready: async () => {
          await page.getByRole('button', { name: 'Mở chi tiết process 4100 npm' }).click();
          await expect(page.getByRole('list', { name: 'Cây process' })).toBeVisible();
        },
      },
      {
        name: 'stop-unmanaged',
        path: '/processes',
        ready: async () => {
          await showAllProcesses(page);
          await page.getByRole('button', { name: 'Dừng process 5100 python3' }).click();
          await expect(page.getByRole('dialog', { name: 'Dừng process 5100?' })).toBeVisible();
        },
      },
      {
        name: 'ports',
        path: '/ports',
        ready: async () => {
          await page.getByLabel('Số cổng (1-65535)').fill('3000');
          await page.getByRole('button', { name: 'Kiểm tra cổng', exact: true }).click();
          await expect(page.getByText('Cổng 3000 đang được sử dụng')).toBeVisible();
          await expect(page.getByText('Không rõ quyền').first()).toBeVisible();
        },
      },
      {
        name: 'binding-form',
        path: '/ports',
        ready: async () => {
          await openBindingsTab(page);
          await page.getByRole('button', { name: 'Thêm binding', exact: true }).click();
          await page
            .getByRole('dialog', { name: 'Thêm binding cổng' })
            .getByRole('button', { name: 'Thêm binding' })
            .click();
          await expect(page.getByText('Chọn project.')).toBeVisible();
        },
      },
      {
        name: 'port-conflict',
        path: '/projects/p-alpha',
        ready: async () => {
          const run = page.getByRole('button', { name: 'Chạy Run', exact: true });
          await expect(run).toBeEnabled();
          await run.click();
          await expect(
            page.getByRole('dialog', { name: 'Cổng 3000 đang được sử dụng' }),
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

// Densities of the list frame v2 (the matrix above covers the default density at 4 viewports):
// the smallest and the largest density at the widest and the narrowest viewport.
for (const colorScheme of ['dark', 'light'] as const) {
  test(`processes and ports: ${colorScheme} small and huge at 1280 and 390 (overflow + axe)`, async ({
    page,
  }) => {
    test.setTimeout(400_000);
    const errors = captureRuntimeErrors(page);
    await installMock(page, seeded());
    await page.emulateMedia({ colorScheme });
    for (const width of [1280, 390]) {
      for (const size of ['small', 'huge'] as const) {
        await page.setViewportSize({ width, height: width === 1280 ? 720 : 844 });
        await page.goto(`/processes?size=${size}`);
        await expect(page.getByRole('button', { name: /^Mở chi tiết process 4100/ })).toBeVisible();
        let label = `processes/${colorScheme}/${width}/${size}`;
        await expectNoHorizontalOverflow(page, label);
        await expectNoSeriousAxeViolations(page, label);
        await page.goto(`/ports?size=${size}`);
        await expect(
          page.getByRole('button', { name: /^Xem trong Processes/ }).first(),
        ).toBeVisible();
        label = `ports/${colorScheme}/${width}/${size}`;
        await expectNoHorizontalOverflow(page, label);
        await expectNoSeriousAxeViolations(page, label);
        await page.goto(`/ports?tab=bindings&size=${size}`);
        await expect(page.getByRole('region', { name: /Binding cổng/ })).toBeVisible();
        label = `bindings/${colorScheme}/${width}/${size}`;
        await expectNoHorizontalOverflow(page, label);
        await expectNoSeriousAxeViolations(page, label);
      }
    }
    expect(errors.filter((text) => !/Failed to load resource/.test(text))).toEqual([]);
  });
}
