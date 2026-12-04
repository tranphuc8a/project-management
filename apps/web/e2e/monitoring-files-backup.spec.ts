import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  viewports,
} from './support';
import {
  ensureTools,
  fieldIdsOf,
  openDisplay,
  openFilters,
  setSize,
  tableHeaders,
  type ListSizeName,
} from './list-support';
import {
  files,
  installMonitoringMock,
  makeNotification,
  MonitoringFilesBackupApi,
  SECRET_VALUE,
  seedFailureScenario,
  series,
} from './monitoring-files-backup-support';

// ---------------------------------------------------------------------------------------------
// US7 (T063/T064, mocked API): dashboard + alerts -> first error line (SC-004), notification
// centre, browser notification permission, files (etag conflict, backups, blocked paths, editors,
// outside access), settings (profiles, editors, export without secrets, validate / preview /
// restore), and the overflow + axe matrix.
// ---------------------------------------------------------------------------------------------

/** Runtime errors that are not the browser logging an HTTP 4xx the test provoked on purpose. */
const unexpected = (errors: string[]) =>
  errors.filter((text) => !/Failed to load resource/.test(text));

async function pick(page: Page, combobox: Locator, optionText: string | RegExp) {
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
// The notification list is a table (rows on a narrow viewport): one locator for both.
const notificationList = (page: Page) =>
  page
    .getByRole('table', { name: 'Danh sách thông báo' })
    .or(page.getByRole('list', { name: 'Danh sách thông báo' }));
const notificationRows = (page: Page) =>
  notificationList(page).locator('tbody tr.ant-table-row, :scope > li');
/** Antd button-style radios hide the input; the visible label is what a user clicks. */
const radio = (page: Page, name: string | RegExp) =>
  page.locator('label.ant-radio-button-wrapper').filter({ hasText: name });

/** Fake Notification API so permission prompts and displayed notifications are observable. */
async function stubNotification(
  page: Page,
  options: {
    permission: 'default' | 'granted' | 'denied';
    next?: 'granted' | 'denied' | 'default';
    supported?: boolean;
  },
) {
  await page.addInitScript(
    ({ permission, next, supported }) => {
      const w = window as unknown as {
        Notification?: unknown;
        __notif: { requests: number; shown: Array<{ title: string; options: unknown }> };
      };
      w.__notif = { requests: 0, shown: [] };
      if (!supported) {
        delete w.Notification;
        return;
      }
      class FakeNotification {
        static permission = permission;
        static async requestPermission() {
          w.__notif.requests += 1;
          FakeNotification.permission = next;
          return next;
        }
        constructor(title: string, notificationOptions?: unknown) {
          w.__notif.shown.push({ title, options: notificationOptions });
        }
      }
      w.Notification = FakeNotification;
    },
    {
      permission: options.permission,
      next: options.next ?? options.permission,
      supported: options.supported ?? true,
    },
  );
}

const notifState = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __notif: { requests: number; shown: unknown[] } }).__notif,
  );

// ---------------------------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------------------------

test.describe('dashboard', () => {
  test('an execution alert leads to the first error line in 1 action and under 5 s (SC-004)', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new MonitoringFilesBackupApi();
    seedFailureScenario(api);
    await installMonitoringMock(page, api);
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Cảnh báo (2)' })).toBeVisible();
    const link = page.getByRole('link', {
      name: 'Mở dòng lỗi đầu tiên (dòng #7): Run của alpha-web thất bại',
    });
    await expect(link).toHaveAttribute('href', '/executions/exec-fail-1?seq=7');

    const started = Date.now();
    await link.click(); // the only action
    await expect(page).toHaveURL(/\/executions\/exec-fail-1\?seq=7$/);
    const focused = page.locator('.dwp-output-line[data-focus="true"]');
    await expect(focused).toBeVisible();
    await expect(focused).toContainText('Dòng lỗi đầu tiên');
    await expect(focused).toContainText('TypeError: cannot read properties of undefined');
    await expect(focused).toHaveAttribute('aria-current', 'location');
    await expect(focused).toBeInViewport();
    expect(Date.now() - started, 'alert -> first error line').toBeLessThan(5000);
    expect(unexpected(errors)).toEqual([]);
  });

  test('the same jump works from the keyboard and from the recent failures list', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    seedFailureScenario(api);
    await installMonitoringMock(page, api);
    await page.goto('/');
    const link = page.getByRole('link', {
      name: /^Mở dòng lỗi đầu tiên \(dòng #7\): Run của alpha-web/,
    });
    await link.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.dwp-output-line[data-focus="true"]')).toBeVisible();

    await page.goto('/');
    const row = page.getByRole('list', { name: 'Execution lỗi gần đây' }).getByRole('link');
    await expect(row).toHaveAttribute('href', '/executions/exec-fail-1?seq=7');
    await row.click();
    await expect(page.locator('.dwp-output-line[data-focus="true"]')).toBeInViewport();
  });

  test('clicking before the first error line is known still lands on it', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    seedFailureScenario(api);
    await installMonitoringMock(page, api);
    // Delay the summary so the click happens while the link has no `?seq=` yet.
    await page.route('**/api/v1/analytics/executions/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await api.handle(route);
    });
    await page.goto('/');
    const link = page.getByRole('link', {
      name: /^Mở (execution lỗi|dòng lỗi đầu tiên).*: Run của alpha-web/,
    });
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/\/executions\/exec-fail-1\?seq=7$/);
    await expect(page.locator('.dwp-output-line[data-focus="true"]')).toBeVisible();
  });

  test('a plain execution page without ?seq= keeps following the tail (no focus)', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    seedFailureScenario(api);
    await installMonitoringMock(page, api);
    await page.goto('/executions/exec-fail-1');
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('at frame 12');
    await expect(page.locator('.dwp-output-line[data-focus="true"]')).toHaveCount(0);
  });

  test('metrics that cannot be read are labelled, never invented', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    seedFailureScenario(api);
    api.dashboard.system.cpu = { available: false, reason: 'sensor offline' };
    api.seriesByKind.delete('system.cpu_percent');
    api.dashboard.system.memory = { available: false, reason: 'timeout' };
    api.seriesByKind.set('system.memory_percent', series('system.memory_percent', [58, 71]));
    api.dashboard.processes = {
      status: 'last-known',
      asOf: 1_700_000_300_000,
      reason: 'ps failed',
      managed: 2,
      orphan: 1,
      lost: 0,
    };
    api.dashboard.ports = {
      status: 'unavailable',
      asOf: null,
      reason: 'denied',
      listening: 0,
      conflicts: [],
    };
    await installMonitoringMock(page, api);
    await page.goto('/');

    const cpu = page.locator('[data-metric-status="unavailable"]');
    await expect(cpu).toHaveCount(1);
    await expect(cpu).toContainText('CPU');
    await expect(cpu).toContainText('Không khả dụng');
    await expect(cpu).toContainText('sensor offline');
    await expect(cpu).not.toContainText(/\d+(\.\d+)?%/);

    const memory = page.locator('[data-metric-status="last-known"]');
    await expect(memory).toContainText('Giá trị cuối đã biết');
    await expect(memory).toContainText('71%');
    await expect(memory).toContainText('không phải số hiện tại');

    const disk = page.locator('[data-metric-status="live"]').filter({ hasText: 'Ổ đĩa' });
    await expect(disk).toContainText('48%');
    await expect(disk.getByRole('img', { name: /Ổ đĩa: 3 mẫu/ })).toBeVisible();

    await expect(page.locator('[data-source-status="last-known"]')).toContainText('ps failed');
    await expect(page.locator('[data-source-status="unavailable"]')).toContainText(
      'chưa có lần đọc nào',
    );
    // a source that could not be read shows no numbers and never claims "none"
    const portsPanel = page
      .getByRole('region')
      .filter({ has: page.getByRole('heading', { name: 'Cổng' }) });
    await expect(portsPanel.locator('.dwp-ov-stat-value')).toHaveText(['—', '—']);
    await expect(portsPanel).not.toContainText('Không có cổng xung đột');
    await expect(portsPanel).toContainText('Không xác định được xung đột cổng');
    // last-known: the number carries the time of that read
    const procPanel = page
      .getByRole('region')
      .filter({ has: page.getByRole('heading', { name: 'Processes' }) });
    await expect(procPanel).toContainText('lần đọc cuối');
  });

  test('loading, error with retry, refresh failure and empty states', async ({ page }) => {
    const errors = captureRuntimeErrors(page);
    const api = new MonitoringFilesBackupApi();
    api.dashboardLatencyMs = 700;
    api.dashboardFailures = 1;
    await installMonitoringMock(page, api);
    await page.goto('/');
    await expect(page.getByText('Đang tải tổng quan')).toBeVisible();
    await expect(page.getByText('Không tải được tổng quan')).toBeVisible();
    api.dashboardLatencyMs = 0;
    api.dashboard.projects = { total: 0, archived: 0 };
    api.dashboard.workspaces = { total: 0, active: 0, items: [] };
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByText('Chưa có dữ liệu để theo dõi')).toBeVisible();
    await expect(page.getByText('Không có cảnh báo', { exact: true })).toBeVisible();

    api.dashboardFailures = 3;
    await page.getByRole('button', { name: 'Làm mới' }).click();
    await expect(page.getByText('Không làm mới được tổng quan')).toBeVisible();
    await expect(page.getByText('Đang hiện dữ liệu lần tải trước.')).toBeVisible();
    // the previous data stays on screen
    await expect(page.getByRole('heading', { name: 'Executions' })).toBeVisible();
    expect(unexpected(errors)).toEqual([]);
  });

  test('metric sampling reports readings that were not available', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    seedFailureScenario(api);
    api.sampleUnavailable = [{ kind: 'system.disk_percent', reason: 'statfs failed' }];
    await installMonitoringMock(page, api);
    await page.goto('/');
    await page.getByRole('button', { name: 'Lấy mẫu metric ngay' }).click();
    await expect(page.getByText('Một số metric không đọc được')).toBeVisible();
    await expect(page.getByText('system.disk_percent: statfs failed')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------------------------

function seedNotifications(api: MonitoringFilesBackupApi) {
  seedFailureScenario(api);
  api.notifications = [
    makeNotification({
      id: 'n-fail',
      severity: 'error',
      type: 'execution.failed',
      title: 'Run của alpha-web thất bại',
      body: 'Exit code 1',
      projectId: 'p-alpha',
      executionId: 'exec-fail-1',
      createdAt: 1_700_000_550_000,
    }),
    makeNotification({
      id: 'n-port',
      severity: 'warning',
      type: 'port.conflict',
      title: 'Cổng 3000 bị chiếm',
      projectId: 'p-beta',
      createdAt: 1_700_000_540_000,
    }),
    makeNotification({
      id: 'n-done',
      severity: 'info',
      type: 'workflow.run_succeeded',
      title: 'Workflow CI hoàn tất',
      read: true,
      readAt: 1_700_000_530_000,
      createdAt: 1_700_000_530_000,
    }),
  ];
}

// LR-4d: the notification list on the list frame v2.
/** The list keeps mode and size out of the URL: choose the row mode and the density in the dialog. */
async function ensureList(page: Page, size: ListSizeName) {
  await ensureTools(page);
  await page.getByRole('button', { name: 'Danh sách', exact: true }).click();
  await setSize(page, size);
}
test.describe('notifications list on the list frame v2', () => {
  const expected: Record<ListSizeName, string[]> = {
    small: ['title', 'severity', 'actions'],
    normal: ['title', 'severity', 'project', 'delivery', 'actions'],
    large: ['title', 'severity', 'project', 'delivery', 'body', 'time', 'actions'],
    huge: ['title', 'severity', 'project', 'delivery', 'body', 'time', 'details', 'actions'],
  };

  test('AC-4: a row shows only the fields of the density (small has at most four); actions stay', async ({
    page,
  }) => {
    // Four page loads, each with its own display dialog: more than the default 30s when loaded.
    test.setTimeout(120_000);
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    const counts: number[] = [];
    for (const size of ['small', 'normal', 'large', 'huge'] as const) {
      // The notification list keeps its state out of the URL: mode and size come from the dialog.
      await page.goto('/notifications');
      await ensureList(page, size);
      await expect(page.locator('[data-notification-id="n-fail"]')).toBeVisible();
      const ids = await fieldIdsOf(page, '[data-notification-id="n-fail"]');
      expect(ids.slice().sort(), size).toEqual(expected[size].slice().sort());
      counts.push(ids.length);
      if (size === 'small') expect(ids.length).toBeLessThanOrEqual(4);
      // Open and mark-read keep their accessible names at every density.
      await expect(
        page.getByRole('link', { name: /^Mở dòng lỗi đầu tiên.*Run của alpha-web thất bại$/ }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Đánh dấu đã đọc: Run của alpha-web thất bại' }),
      ).toBeVisible();
    }
    expect(counts).toEqual([...counts].sort((left, right) => left - right));
  });

  test('AC-5: hide and reorder columns with the keyboard, keep them after a reload, reset', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notifications');
    await setSize(page, 'normal');
    await expect(notificationRows(page).first()).toBeVisible();
    expect(await tableHeaders(page)).toEqual([
      'Thông báo',
      'Mức',
      'Project',
      'Gửi qua',
      'Thao tác',
    ]);
    const dialog = await openDisplay(page);
    const columns = dialog.getByRole('region', { name: 'Chọn và sắp xếp cột' });
    await expect(columns.getByRole('checkbox', { name: /Thông báo/ })).toBeDisabled();
    await expect(columns.getByRole('checkbox', { name: /Thao tác/ })).toBeDisabled();
    const delivery = columns.getByRole('checkbox', { name: 'Gửi qua' });
    await delivery.focus();
    await page.keyboard.press('Space');
    await expect(delivery).not.toBeChecked();
    const up = columns.getByRole('button', { name: /^Chuyển cột Mức lên vị trí/ });
    await up.focus();
    await page.keyboard.press('Enter');
    await expect(columns.getByRole('status')).toContainText('Cột Mức ở vị trí 1 trên 8');
    await page.keyboard.press('Escape');
    const customised = ['Mức', 'Thông báo', 'Project', 'Thao tác'];
    expect(await tableHeaders(page)).toEqual(customised);
    await page.reload();
    await expect(notificationRows(page).first()).toBeVisible();
    expect(await tableHeaders(page)).toEqual(customised);
    const again = await openDisplay(page);
    await again.getByRole('button', { name: 'Đặt lại theo cỡ' }).click();
    expect(await tableHeaders(page)).toContain('Gửi qua');
    expect(
      await page.evaluate(() => localStorage.getItem('dwp.list.notifications.cols.v1')),
    ).toBeNull();
  });

  test('search inside the page filters the rows; the empty result offers to clear it', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/notifications');
    await expect(notificationRows(page)).toHaveCount(3);
    await page.getByRole('searchbox', { name: 'Tìm trong trang' }).fill('cổng');
    await expect(notificationRows(page)).toHaveCount(1);
    await expect(notificationList(page)).toContainText('Cổng 3000 bị chiếm');
    await page.getByRole('searchbox', { name: 'Tìm trong trang' }).fill('zzzz');
    await expect(page.getByText('Không có thông báo khớp từ khóa')).toBeVisible();
    await page.getByRole('button', { name: 'Xóa tìm kiếm' }).click();
    await expect(notificationRows(page)).toHaveCount(3);
  });
});

// Reduced matrix of the list frame v2 (slow machine): small and huge at the two extreme widths,
// the normal density at the middle ones; dark and light.
for (const colorScheme of ['dark', 'light'] as const) {
  test(`notifications list v2: ${colorScheme} overflow + axe across sizes and viewports`, async ({
    page,
  }) => {
    test.setTimeout(900_000);
    const errors = captureRuntimeErrors(page);
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api);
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
      await page.goto('/notifications');
      await setSize(page, size);
      await expect(notificationRows(page)).toHaveCount(3);
      const label = `notifications-v2/${colorScheme}/${width}/${size}`;
      await expectNoHorizontalOverflow(page, label);
      await expectNoSeriousAxeViolations(page, label);
    }
    expect(unexpected(errors)).toEqual([]);
  });
}

test.describe('notifications', () => {
  test('list, filters, mark as read and the bell count', async ({ page }) => {
    const errors = captureRuntimeErrors(page);
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api);
    await page.goto('/notifications');

    const list = notificationList(page);
    const rows = notificationRows(page);
    await expect(rows).toHaveCount(3);
    await expect(page.getByRole('button', { name: 'Thông báo, 2 chưa đọc' })).toBeVisible();

    await openFilters(page);
    await radio(page, /Chưa đọc/).click();
    await expect(rows).toHaveCount(2);
    await pick(page, page.getByRole('combobox', { name: 'Lọc theo mức' }), 'Lỗi');
    await expect(rows).toHaveCount(1);
    await expect(list).toContainText('Run của alpha-web thất bại');
    await pick(page, page.getByRole('combobox', { name: 'Lọc theo project' }), 'beta-api');
    await expect(page.getByText('Không có thông báo khớp bộ lọc')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Bỏ lọc \(\d+\)$/ }).click();
    await expect(rows).toHaveCount(3);

    // a failed execution links straight to its first error line
    await expect(
      page.getByRole('link', {
        name: 'Mở dòng lỗi đầu tiên (dòng #7): Run của alpha-web thất bại',
      }),
    ).toHaveAttribute('href', '/executions/exec-fail-1?seq=7');

    await page.getByRole('button', { name: 'Đánh dấu đã đọc: Run của alpha-web thất bại' }).click();
    await expect(page.getByRole('button', { name: 'Thông báo, 1 chưa đọc' })).toBeVisible();
    await page.getByRole('button', { name: 'Đánh dấu tất cả đã đọc' }).click();
    await expect(page.getByRole('button', { name: 'Thông báo, 0 chưa đọc' })).toBeVisible();
    await expect(list.getByText('Chưa đọc', { exact: true })).toHaveCount(0);
    expect(api.notifications.every((n) => n.read)).toBe(true);
    expect(unexpected(errors)).toEqual([]);
  });

  test('a notification pushed over the realtime topic updates the bell and the list', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api, { realtime: true });
    await page.goto('/notifications');
    await expect.poll(() => api.isSubscribed('notifications')).toBe(true);
    await expect(page.getByRole('button', { name: 'Thông báo, 2 chưa đọc' })).toBeVisible();

    api.pushNotification(
      makeNotification({
        id: 'n-new',
        severity: 'error',
        type: 'process.orphan',
        title: 'Process mất theo dõi',
        createdAt: 1_700_000_900_000,
      }),
    );
    await expect(page.getByRole('button', { name: 'Thông báo, 3 chưa đọc' })).toBeVisible();
    await expect(notificationList(page)).toContainText('Process mất theo dõi');
    await expect(
      page.getByRole('status').filter({ hasText: 'Có 1 thông báo mới, 3 chưa đọc.' }),
    ).toBeAttached();
  });

  test('without realtime the unread count still arrives by polling', async ({ page }) => {
    test.setTimeout(60_000);
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api);
    await page.goto('/notifications');
    await expect(page.getByRole('button', { name: 'Thông báo, 2 chưa đọc' })).toBeVisible();
    api.addNotification(
      makeNotification({ id: 'n-poll', severity: 'warning', title: 'Mới qua polling' }),
    );
    await expect(page.getByRole('button', { name: 'Thông báo, 3 chưa đọc' })).toBeVisible({
      timeout: 20_000,
    });
  });

  test('states: loading, error with retry, empty', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    api.notificationsFail = true;
    await installMonitoringMock(page, api);
    await page.goto('/notifications');
    await expect(page.getByText('Không tải được thông báo')).toBeVisible();
    // the bell cannot read the count either and says so instead of showing 0
    await expect(
      page.getByRole('button', { name: 'Thông báo (không tải được số chưa đọc)' }),
    ).toBeVisible();
    api.notificationsFail = false;
    await page.getByRole('button', { name: 'Thử lại' }).first().click();
    await expect(page.getByText('Chưa có thông báo nào')).toBeVisible();
  });

  test('preferences: global switches, per-project override and removing it', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api);
    await stubNotification(page, { permission: 'default' });
    await page.goto('/notifications');

    await page.getByRole('switch', { name: 'Bật thông báo (chung)' }).click();
    await expect.poll(() => api.globalPreference.enabled).toBe(false);
    await page.getByRole('switch', { name: 'Bật thông báo (chung)' }).click();
    await expect.poll(() => api.globalPreference.enabled).toBe(true);
    await pick(page, page.getByRole('combobox', { name: 'Mức tối thiểu (chung)' }), /Từ cảnh báo/);
    await expect.poll(() => api.globalPreference.minSeverity).toBe('warning');

    await pick(
      page,
      page.getByRole('combobox', { name: 'Project cần đặt thông báo riêng' }),
      'alpha-web',
    );
    await expect(page.getByText('Đang dùng cấu hình chung')).toHaveCount(2);
    await page.getByRole('switch', { name: 'Bật thông báo (alpha-web)' }).click();
    await expect.poll(() => api.overrides.get('p-alpha')?.enabled).toBe(false);
    await expect(page.getByRole('list', { name: 'Project có cấu hình riêng' })).toContainText(
      'alpha-web',
    );
    await page.getByRole('button', { name: 'Bỏ cấu hình riêng' }).click();
    await expect.poll(() => api.overrides.has('p-alpha')).toBe(false);
  });

  test('browser notifications are opt-in: no prompt until the user turns them on; denied says nothing was sent', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api, { realtime: true });
    await stubNotification(page, { permission: 'default', next: 'denied' });
    await page.goto('/notifications');
    await expect.poll(() => api.isSubscribed('notifications')).toBe(true);
    expect((await notifState(page)).requests, 'no prompt on page load').toBe(0);
    await expect(page.getByText('Chỉ khi bạn bật, trình duyệt mới được hỏi quyền')).toBeVisible();

    await page.getByRole('switch', { name: 'Thông báo trình duyệt (chung)' }).click();
    await expect.poll(async () => (await notifState(page)).requests).toBe(1);
    await expect.poll(() => api.globalPreference.browser).toBe(true);
    const permission = page.locator('[data-permission="denied"]');
    await expect(permission).toContainText('Chưa gửi thông báo trình duyệt vì quyền bị từ chối');

    api.pushNotification(
      makeNotification({
        id: 'n-denied',
        severity: 'error',
        type: 'execution.failed',
        executionId: 'exec-fail-1',
        projectId: 'p-alpha',
        title: 'Thất bại khi quyền bị từ chối',
        browserDelivery: { requested: true, permission: null, delivered: false },
      }),
    );
    await expect.poll(() => api.browserReports.length).toBe(1);
    expect(api.browserReports[0]).toEqual({ id: 'n-denied', permission: 'denied' });
    expect((await notifState(page)).shown, 'nothing shown').toHaveLength(0);
    const item = page.locator('[data-notification-id="n-denied"]');
    await expect(item).toContainText('Chưa gửi thông báo trình duyệt vì quyền bị từ chối');
    await expect(item).toContainText('Chỉ trong ứng dụng');
    await expect(item).not.toContainText('Đã hiện qua trình duyệt');
    await expect(page.getByText('Thông báo trình duyệt gần nhất chưa được gửi')).toBeVisible();
  });

  test('granted permission shows the notification and the server records the delivery', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api, { realtime: true });
    await stubNotification(page, { permission: 'default', next: 'granted' });
    await page.goto('/notifications');
    await expect.poll(() => api.isSubscribed('notifications')).toBe(true);
    await page.getByRole('switch', { name: 'Thông báo trình duyệt (chung)' }).click();
    await expect(page.locator('[data-permission="granted"]')).toContainText('đã cấp quyền');

    api.pushNotification(
      makeNotification({
        id: 'n-granted',
        severity: 'warning',
        title: 'Cảnh báo hiện qua trình duyệt',
        body: 'chi tiết',
        browserDelivery: { requested: true, permission: null, delivered: false },
      }),
    );
    await expect.poll(async () => (await notifState(page)).shown.length).toBe(1);
    await expect
      .poll(() => api.browserReports[0])
      .toEqual({ id: 'n-granted', permission: 'granted', shown: true });
    await expect(page.locator('[data-notification-id="n-granted"]')).toContainText(
      'Đã hiện qua trình duyệt',
    );
  });

  test('a browser without the Notification API is reported as unsupported, not as sent', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    await installMonitoringMock(page, api, { realtime: true });
    await stubNotification(page, { permission: 'default', supported: false });
    await page.goto('/notifications');
    await expect.poll(() => api.isSubscribed('notifications')).toBe(true);
    await page.getByRole('switch', { name: 'Thông báo trình duyệt (chung)' }).click();
    await expect(page.locator('[data-permission="unsupported"]')).toContainText('không hỗ trợ');
    api.pushNotification(
      makeNotification({
        id: 'n-unsup',
        title: 'Trình duyệt không hỗ trợ',
        browserDelivery: { requested: true, permission: null, delivered: false },
      }),
    );
    await expect.poll(() => api.browserReports.length).toBe(1);
    expect(api.browserReports[0]).toEqual({ id: 'n-unsup', permission: 'unsupported' });
  });
});

// ---------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------

function seedFiles(api: MonitoringFilesBackupApi) {
  api.seedFile('p-alpha', 'README.md', '# Alpha\n\nTODO: viết tài liệu\n');
  api.seedFile('p-alpha', 'src/index.ts', 'export const answer = 42;\n// TODO: refactor\n');
  api.seedFile('p-alpha', 'src/util.ts', 'export const util = 1;\n');
  api.seedFile('p-alpha', '.git/config', '[core]\n\trepositoryformatversion = 0\n');
  api.seedFile('p-alpha', 'asset.bin', 'BIN');
  api.seedFile('p-alpha', 'huge.log', 'LOG');
  api.seedFile('p-alpha', 'link-out/passwd', 'root:x');
}

const editorBox = (page: Page, path: string) =>
  page.getByRole('textbox', { name: `Nội dung ${path}` });
const fileEntry = (page: Page, name: string) =>
  page.getByRole('list', { name: /^Nội dung / }).getByRole('button', { name, exact: true });

async function openFiles(page: Page, api: MonitoringFilesBackupApi) {
  seedFiles(api);
  await installMonitoringMock(page, api);
  await page.goto('/files?project=p-alpha');
  await expect(page.getByRole('list', { name: /^Nội dung / })).toBeVisible();
}

test.describe('files', () => {
  test('browse folders, open, edit and save with Ctrl+S; the overwritten version is backed up', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);

    const listing = page.getByRole('list', { name: /^Nội dung / });
    await expect(listing).toContainText('src/');
    await expect(listing).toContainText('README.md');
    await expect(
      listing.locator('[data-entry-kind="directory"]').filter({ hasText: '.git' }),
    ).toContainText('chỉ đọc');

    await fileEntry(page, 'src/').click();
    await expect(page.getByRole('navigation', { name: 'Đường dẫn thư mục' })).toContainText('src');
    await fileEntry(page, 'index.ts').click();
    const box = editorBox(page, 'src/index.ts');
    await expect(box).toHaveValue('export const answer = 42;\n// TODO: refactor\n');

    await box.fill('export const answer = 43;\n');
    await expect(page.getByText('Có thay đổi chưa lưu')).toBeVisible();
    await box.press('Control+s');
    await expect(
      page.getByRole('status').filter({ hasText: 'Đã lưu. Bản cũ được sao lưu' }),
    ).toBeVisible();
    expect(api.readSeeded('p-alpha', 'src/index.ts')).toBe('export const answer = 43;\n');
    expect(api.backupsOf('p-alpha', 'src/index.ts')).toHaveLength(1);
    await expect(
      page.getByRole('list', { name: 'Bản sao phục hồi' }).getByRole('listitem'),
    ).toHaveCount(1);

    // saving unchanged content writes nothing and makes no backup
    await box.fill('export const answer = 43;\n');
    await expect(page.getByRole('button', { name: 'Lưu' })).toBeDisabled();
    expect(unexpected(errors)).toEqual([]);
  });

  test('restoring a backup needs a confirmation and brings the old content back', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);
    api.seedBackup('p-alpha', 'src/util.ts', 'export const util = "old";\n', 1_700_000_700_000);
    await fileEntry(page, 'src/').click();
    await fileEntry(page, 'util.ts').click();
    await expect(editorBox(page, 'src/util.ts')).toHaveValue('export const util = 1;\n');

    await page.getByRole('button', { name: /^Khôi phục bản sao lúc/ }).click();
    await expect(popconfirm(page)).toContainText('được sao lưu rồi bị thay bằng bản này');
    await popconfirm(page).getByRole('button', { name: 'Khôi phục', exact: true }).click();
    await expect(editorBox(page, 'src/util.ts')).toHaveValue('export const util = "old";\n');
    expect(api.readSeeded('p-alpha', 'src/util.ts')).toBe('export const util = "old";\n');
  });

  test('a save refused with 409 shows the conflict, writes nothing, and overwriting needs a confirmation', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);
    await fileEntry(page, 'README.md').click();
    const box = editorBox(page, 'README.md');
    await expect(box).toHaveValue('# Alpha\n\nTODO: viết tài liệu\n');
    await box.fill('# Alpha (của tôi)\n');
    api.touchFile('p-alpha', 'README.md', '# Alpha (đổi bởi công cụ khác)\n');
    await page.getByRole('button', { name: 'Lưu' }).click();

    const dialog = page.getByRole('dialog', { name: 'Xung đột phiên bản file' });
    await expect(dialog).toContainText('File đã đổi trên đĩa');
    await expect(dialog).toContainText('Chưa ghi gì');
    expect(api.readSeeded('p-alpha', 'README.md')).toBe('# Alpha (đổi bởi công cụ khác)\n');

    await dialog.getByRole('button', { name: 'Xem bản trên đĩa' }).click();
    await expect(dialog.getByLabel('Nội dung bản trên đĩa')).toContainText('đổi bởi công cụ khác');
    await expect(dialog.getByRole('status')).toContainText('khác biệt đầu tiên ở dòng 1');

    const confirm = dialog.getByRole('button', { name: 'Xác nhận ghi đè' });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('checkbox').check();
    await confirm.click();
    await expect(dialog).toBeHidden();
    expect(api.readSeeded('p-alpha', 'README.md')).toBe('# Alpha (của tôi)\n');
    // the version that was on disk is recoverable
    expect(api.backupsOf('p-alpha', 'README.md')[0]?.content).toBe(
      '# Alpha (đổi bởi công cụ khác)\n',
    );
    expect(unexpected(errors)).toEqual([]);
  });

  test('conflict: reloading from disk drops my edit; a deleted file can be re-created on request', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);
    await fileEntry(page, 'README.md').click();
    const box = editorBox(page, 'README.md');
    await expect(box).toHaveValue(/Alpha/);
    await box.fill('của tôi');
    api.touchFile('p-alpha', 'README.md', 'phiên bản trên đĩa\n');
    await page.getByRole('button', { name: 'Lưu' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xung đột phiên bản file' });
    await dialog.getByRole('button', { name: /Tải lại từ đĩa/ }).click();
    await expect(dialog).toBeHidden();
    await expect(box).toHaveValue('phiên bản trên đĩa\n');

    await box.fill('viết lại');
    api.removeFile('p-alpha', 'README.md');
    await page.getByRole('button', { name: 'Lưu' }).click();
    await expect(dialog).toContainText('File đã bị xóa trên đĩa');
    await expect(dialog.getByRole('button', { name: /Tải lại từ đĩa/ })).toBeDisabled();
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Xác nhận tạo lại' }).click();
    await expect(dialog).toBeHidden();
    expect(api.readSeeded('p-alpha', 'README.md')).toBe('viết lại');
  });

  test('new files: created with etag null, refused when the name is taken', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);
    await page.getByRole('textbox', { name: /Tạo file mới trong/ }).fill('NOTES.md');
    await page.getByRole('button', { name: 'Tạo', exact: true }).click();
    const box = editorBox(page, 'NOTES.md');
    await box.fill('ghi chú mới');
    await page.getByRole('button', { name: 'Lưu' }).click();
    await expect.poll(() => api.readSeeded('p-alpha', 'NOTES.md')).toBe('ghi chú mới');
    const create = api.requests.find(
      (r) => r.method === 'PUT' && r.path.endsWith('/files/content'),
    );
    expect((create?.body as { etag: unknown }).etag).toBeNull();

    // somebody else creates the same path first: 409 instead of an overwrite
    await page.getByRole('textbox', { name: /Tạo file mới trong/ }).fill('RACE.md');
    await page.getByRole('button', { name: 'Tạo', exact: true }).click();
    api.seedFile('p-alpha', 'RACE.md', 'đã có sẵn');
    await editorBox(page, 'RACE.md').fill('của tôi');
    await page.getByRole('button', { name: 'Lưu' }).click();
    await expect(page.getByRole('dialog', { name: 'Xung đột phiên bản file' })).toContainText(
      'File đã tồn tại',
    );
    expect(api.readSeeded('p-alpha', 'RACE.md')).toBe('đã có sẵn');
  });

  test('binary, oversized, blocked, traversal and read-only .git cases are explained', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);
    const listing = page.getByRole('list', { name: /^Nội dung / });

    await fileEntry(page, 'asset.bin').click();
    await expect(page.getByText('File nhị phân hoặc không phải UTF-8')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Mở trong editor ngoài' })).toBeVisible();

    await fileEntry(page, 'huge.log').click();
    await expect(page.getByText('File quá lớn để mở trong portal')).toBeVisible();

    // symlinks are listed but never followed; the escaping one says why it is blocked
    const outside = listing.locator('[data-entry-kind="symlink"]').filter({ hasText: 'link-out' });
    await expect(outside).toContainText('/etc');
    await expect(outside).toContainText('Symlink trỏ ra ngoài project nên bị chặn');
    await expect(outside.getByRole('button')).toHaveCount(0);
    await expect(
      listing.locator('[data-entry-kind="symlink"]').filter({ hasText: 'link-in' }),
    ).toContainText('không đi theo symlink');

    // the server still refuses a path under the escaping link (reached through search)
    await page.getByRole('textbox', { name: 'Từ khóa tìm kiếm' }).fill('passwd');
    await page.getByRole('button', { name: 'Tìm', exact: true }).click();
    await page.getByRole('button', { name: /^link-out\/passwd/ }).click();
    await expect(page.getByText('Đường dẫn bị chặn')).toBeVisible();
    await expect(page.getByText(/symlink thoát project/)).toBeVisible();

    // a traversal path is rejected before any request
    await page.getByRole('textbox', { name: /Tạo file mới trong/ }).fill('../secret.txt');
    await page.getByRole('button', { name: 'Tạo', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'không được chứa' })).toBeVisible();
    expect(api.requests.some((r) => r.search.includes('secret.txt'))).toBe(false);

    // .git: viewable, never writable
    await page.getByRole('button', { name: 'Xóa kết quả' }).click();
    await page
      .getByRole('navigation', { name: 'Đường dẫn thư mục' })
      .getByRole('button', { name: 'alpha-web' })
      .click();
    await fileEntry(page, '.git/').click();
    await fileEntry(page, 'config').click();
    await expect(page.getByText('.git chỉ đọc', { exact: true })).toBeVisible();
    await expect(editorBox(page, '.git/config')).toHaveAttribute('readonly', '');
    await expect(page.getByRole('button', { name: 'Lưu' })).toBeDisabled();
  });

  test('search by name and by content (limited, opens at the matching line)', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);
    await page.getByRole('textbox', { name: 'Từ khóa tìm kiếm' }).fill('util');
    await page.getByRole('button', { name: 'Tìm', exact: true }).click();
    const results = page.getByRole('list', { name: 'Kết quả tìm kiếm' });
    await expect(results).toContainText('src/util.ts');
    await expect(page.getByText(/kết quả, đã quét/)).toBeVisible();

    await pick(page, page.getByRole('combobox', { name: 'Kiểu tìm kiếm' }), 'Theo nội dung');
    await page.getByRole('textbox', { name: 'Từ khóa tìm kiếm' }).fill('TODO');
    await page.getByRole('button', { name: 'Tìm', exact: true }).click();
    await expect(results).toContainText('src/index.ts:2');
    await page.getByRole('button', { name: /^src\/index\.ts:2/ }).click();
    const box = editorBox(page, 'src/index.ts');
    await expect(box).toBeFocused();
    await expect
      .poll(() => box.evaluate((el) => (el as HTMLTextAreaElement).selectionStart))
      .toBeGreaterThan(0);
    // the editor shows line numbers
    await expect(page.locator('.dwp-files-gutter')).toContainText('2');
    await expect(page.getByRole('group', { name: 'Mở trong editor ngoài' })).toBeVisible();
  });

  test('external editor: status listed, unavailable one is never substituted', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);
    await fileEntry(page, 'README.md').click();
    const group = page.getByRole('group', { name: 'Mở trong editor ngoài' });
    const status = group.getByRole('list', { name: 'Trạng thái editor ngoài' });
    await expect(status).toContainText('Code: Sẵn sàng');
    await expect(status).toContainText('Ghost: Không khả dụng: Không tìm thấy chương trình');

    await group.getByRole('button', { name: 'Mở trong editor' }).click();
    await expect(group.getByRole('status')).toContainText('Đã yêu cầu Code mở README.md');
    expect(api.openedInEditor).toEqual([{ editorId: 'ed-code', path: 'README.md' }]);

    // the editor stops working after the page loaded its status
    api.editors[0] = {
      id: 'ed-code',
      name: 'Code',
      available: false,
      unavailableReason: 'spawn_failed',
    };
    await group.getByRole('button', { name: 'Mở trong editor' }).click();
    await expect(group.getByRole('alert')).toContainText('Editor này không khả dụng');
    await expect(group.getByRole('alert')).toContainText('Không khởi chạy được editor');
    await expect(group.getByRole('alert')).toContainText('không tự chuyển sang editor khác');
    expect(api.openedInEditor).toHaveLength(1);
  });

  test('opening a file outside the project: one-time grant after an explicit confirmation', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);
    await page.getByRole('button', { name: 'Mở file ngoài project…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Mở file ngoài project' });
    await expect(dialog).toContainText('không');
    await expect(dialog).toContainText('thêm thư mục nào vào quyền truy cập thường trực');
    const open = dialog.getByRole('button', { name: 'Cấp quyền một lần và mở' });
    await expect(open).toBeDisabled();

    await dialog.getByLabel('Đường dẫn tuyệt đối của file').fill('relative/notes.txt');
    await dialog.getByRole('checkbox').check();
    await expect(open).toBeDisabled();
    await dialog.getByLabel('Đường dẫn tuyệt đối của file').fill('/home/user/notes.txt');
    await expect(open).toBeEnabled();
    await open.click();
    await expect(dialog.getByRole('status')).toContainText(
      'Đã yêu cầu Code mở /home/user/notes.txt',
    );
    expect(api.openedInEditor).toEqual([{ editorId: 'ed-code', path: '/home/user/notes.txt' }]);
    const grant = api.requests.find((r) => r.path.endsWith('/outside-access'));
    expect(grant?.body).toEqual({ path: '/home/user/notes.txt', confirm: true });

    // the grant was single-use: the confirmation is cleared and must be given again
    await expect(open).toBeDisabled();
    await expect(dialog.getByRole('checkbox')).not.toBeChecked();
    await expect(dialog.locator('label.ant-checkbox-wrapper')).toContainText(
      '/home/user/notes.txt',
    );
    await dialog.getByRole('checkbox').check();
    await open.click();
    await expect.poll(() => api.openedInEditor.length).toBe(2);
    expect(api.requests.filter((r) => r.path.endsWith('/outside-access'))).toHaveLength(2);
  });

  test('leaving /files by the menu, the bell, `g o` or Forward/Back asks first and keeps the draft when staying', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);
    // build a history entry to come back to: leave (nothing to lose yet) and press Back
    await page.getByRole('menuitem', { name: /Projects/ }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await page.goBack();
    await expect(page.getByRole('list', { name: /^Nội dung / })).toBeVisible();
    await fileEntry(page, 'README.md').click();
    const box = editorBox(page, 'README.md');
    await box.fill('bản nháp quan trọng');
    const dialog = page.getByRole('dialog', { name: 'Bỏ thay đổi chưa lưu?' });

    // sidebar menu
    await page.getByRole('menuitem', { name: /Projects/ }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Quay lại sửa' }).click();
    await expect(page).toHaveURL(/\/files/);
    await expect(box).toHaveValue('bản nháp quan trọng');

    // the bell
    await page.getByRole('button', { name: /^Thông báo, \d+ chưa đọc$/ }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Quay lại sửa' }).click();
    await expect(page).toHaveURL(/\/files/);

    // keyboard chord `g o`: typing inside the editor must not trigger it, so leave focus first
    await page.getByRole('button', { name: 'Lưu' }).focus();
    await page.keyboard.press('g');
    await page.keyboard.press('o');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Quay lại sửa' }).click();
    await expect(box).toHaveValue('bản nháp quan trọng');

    // browser Forward (a real popstate): the URL is restored while asking, and stays after "stay"
    await page.goForward();
    await expect(dialog).toBeVisible();
    await expect(page).toHaveURL(/\/files/);
    await dialog.getByRole('button', { name: 'Quay lại sửa' }).click();
    await expect(page).toHaveURL(/\/files/);
    await expect(box).toHaveValue('bản nháp quan trọng');

    // discard: the navigation goes through
    await page.getByRole('menuitem', { name: /Projects/ }).click();
    await dialog.getByRole('button', { name: /Bỏ thay đổi và tiếp tục/ }).click();
    await expect(page).toHaveURL(/\/projects$/);
  });

  test('unsaved changes are guarded when switching files', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    await openFiles(page, api);
    await fileEntry(page, 'README.md').click();
    await editorBox(page, 'README.md').fill('chưa lưu');
    await fileEntry(page, 'src/').click();
    const dialog = page.getByRole('dialog', { name: 'Bỏ thay đổi chưa lưu?' });
    await expect(dialog).toContainText('Chuyển sang mục khác sẽ làm mất');
    await dialog.getByRole('button', { name: 'Quay lại sửa' }).click();
    await expect(editorBox(page, 'README.md')).toHaveValue('chưa lưu');
    await fileEntry(page, 'src/').click();
    await page
      .getByRole('dialog', { name: 'Bỏ thay đổi chưa lưu?' })
      .getByRole('button', { name: /Bỏ thay đổi và tiếp tục/ })
      .click();
    await expect(page.getByRole('navigation', { name: 'Đường dẫn thư mục' })).toContainText('src');
  });

  test('states: no projects, no project chosen, empty folder, loading error with retry', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi([files.beta]);
    await installMonitoringMock(page, api);
    await page.goto('/files');
    await expect(page.getByText('Chọn một project')).toBeVisible();
    await pick(page, page.getByRole('combobox', { name: 'Project' }), 'beta-api');
    await expect(page.getByText('Thư mục trống')).toBeVisible();
    await expect(page.getByText('Chưa mở file nào')).toBeVisible();

    const none = new MonitoringFilesBackupApi([]);
    const second = await page.context().newPage();
    await installMonitoringMock(second, none);
    await second.goto('/files');
    await expect(second.getByText('Chưa có project nào')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

function snapshotFile(overrides: Record<string, unknown> = {}) {
  return {
    name: 'snapshot.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'dwp-config-snapshot',
        schemaVersion: 1,
        exportedAt: '2026-01-01T00:00:00.000Z',
        secrets: 'none',
        excludes: [],
        data: {
          projects: [{ id: 'p-alpha' }],
          actions: [{ id: 'a1' }],
          env_variables: [{ key: 'A' }, { key: 'B' }],
        },
        checksum: 'sha-plain',
        ...overrides,
      }),
    ),
  };
}

test.describe('settings', () => {
  test('appearance applies the theme at once', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    await installMonitoringMock(page, api);
    await page.goto('/settings/appearance');
    await expect(
      page.getByRole('heading', { name: 'Cài đặt · Giao diện', level: 1 }),
    ).toBeVisible();
    await radio(page, 'Tối').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await radio(page, 'Sáng').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await radio(page, 'Thoáng').click();
    await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
  });

  test('tabs are routes and keep Settings highlighted', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    await installMonitoringMock(page, api);
    await page.goto('/settings/appearance');
    await page
      .getByRole('navigation', { name: 'Mục cài đặt' })
      .getByRole('link', { name: 'Editor ngoài' })
      .click();
    await expect(page).toHaveURL(/\/settings\/editors$/);
    await expect(
      page.getByRole('heading', { name: 'Cài đặt · Editor ngoài', level: 1 }),
    ).toBeVisible();
    await page.goto('/settings/backup');
    await expect(
      page
        .getByRole('navigation', { name: 'Mục cài đặt' })
        .getByRole('link', { name: 'Sao lưu & khôi phục' }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('menuitem', { name: 'Cài đặt' })).toHaveClass(/selected/);
  });

  test('profiles: create, duplicate name, activate with an unavailable editor, delete with consequences', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new MonitoringFilesBackupApi();
    await installMonitoringMock(page, api);
    await page.goto('/settings/profiles');
    await expect(page.getByText('Chưa có profile nào')).toBeVisible();

    await page.getByRole('button', { name: 'Tạo profile', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Tạo profile ứng dụng' });
    await dialog.locator('.ant-modal-footer .ant-btn-primary').click();
    await expect(dialog.getByText('Nhập tên profile.')).toBeVisible();
    await dialog.getByLabel('Tên profile').fill('Dev tối');
    await pick(page, dialog.getByLabel('Chủ đề'), 'Tối');
    await dialog.locator('.ant-modal-footer .ant-btn-primary').click();
    const list = page.getByRole('list', { name: 'Danh sách profile ứng dụng' });
    await expect(list).toContainText('Dev tối');
    await expect(list).toContainText('Giao diện tối');

    // duplicate name
    await page.getByRole('button', { name: 'Tạo profile', exact: true }).click();
    const again = page.getByRole('dialog', { name: 'Tạo profile ứng dụng' });
    await again.getByLabel('Tên profile').fill('dev tối');
    await again.locator('.ant-modal-footer .ant-btn-primary').click();
    await expect(again.getByRole('alert')).toContainText('Tên profile đã tồn tại');
    await again.getByLabel('Tên profile').fill('Review');
    await pick(page, again.getByLabel('Editor mặc định'), 'Ghost');
    await again.locator('.ant-modal-footer .ant-btn-primary').click();
    await expect(list).toContainText('Review');

    await page.getByRole('button', { name: 'Kích hoạt profile Dev tối' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Đã kích hoạt profile “Dev tối”' }),
    ).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(list.locator('[data-profile-active="true"]')).toContainText('Dev tối');

    await page.getByRole('button', { name: 'Kích hoạt profile Review' }).click();
    const note = page.getByRole('status').filter({ hasText: 'Đã kích hoạt profile “Review”' });
    await expect(note).toContainText('Công cụ không khả dụng');
    await expect(note).toContainText('Editor Ghost: Không tìm thấy chương trình');
    await expect(note).toContainText('không bị thay thế');
    await expect(list.locator('[data-profile-active="true"]')).toContainText('Review');

    await page.getByRole('button', { name: 'Xóa profile Review' }).click();
    await expect(popconfirm(page)).toContainText('quay về thiết lập mặc định');
    await popconfirm(page).getByRole('button', { name: 'Xóa profile' }).click();
    await expect(list).not.toContainText('Review');
    expect(unexpected(errors)).toEqual([]);
  });

  test('editors: availability, validation, create, check and delete', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    await installMonitoringMock(page, api);
    await page.goto('/settings/editors');
    const list = page.getByRole('list', { name: 'Danh sách editor ngoài' });
    await expect(list.locator('[data-editor-tone="ok"]')).toContainText('Sẵn sàng');
    await expect(list.locator('[data-editor-tone="bad"]')).toContainText(
      'Không khả dụng: Không tìm thấy chương trình',
    );

    await page.getByRole('button', { name: 'Thêm editor', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Thêm editor ngoài' });
    await dialog.getByLabel('Tên editor').fill('Sublime');
    await dialog.getByLabel(/Chương trình/).fill('subl');
    await dialog.getByLabel(/Đối số/).fill('--wait');
    await dialog.locator('.ant-modal-footer .ant-btn-primary').click();
    await expect(dialog.getByText('Cần có ít nhất một đối số chứa {file}.')).toBeVisible();
    await dialog.getByLabel(/Đối số/).fill('{file}:{line}');
    await dialog.locator('.ant-modal-footer .ant-btn-primary').click();
    await expect(list).toContainText('Sublime');
    await expect(list.locator('[data-editor-tone="unknown"]')).toContainText('Chưa kiểm tra');

    await page.getByRole('button', { name: 'Kiểm tra khả dụng của Ghost' }).click();
    await expect(list).toContainText('Portal không đề xuất editor thay thế');
    await page.getByRole('button', { name: 'Kiểm tra tất cả' }).click();
    await expect(list.locator('[data-editor-tone="unknown"]')).toHaveCount(0);

    await page.getByRole('button', { name: 'Xóa editor Sublime' }).click();
    await expect(popconfirm(page)).toContainText('portal không tự chọn editor khác');
    await popconfirm(page).getByRole('button', { name: 'Xóa editor' }).click();
    await expect(list).not.toContainText('Sublime');
  });

  test('export is secret-free by default; including secrets needs an acknowledgement', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    await installMonitoringMock(page, api);
    await page.goto('/settings/backup');
    await expect(
      page.getByText('Biến override không đánh dấu secret vẫn có thể xuất hiện trong tệp'),
    ).toBeVisible();
    await expect(page.getByText(/Mặc định không có giá trị secret/)).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Xuất cấu hình (không secret)' }).click(),
    ]);
    const text = await readFile(await download.path(), 'utf8');
    expect(text).not.toContain(SECRET_VALUE);
    expect(JSON.parse(text).secrets).toBe('none');
    expect(download.suggestedFilename()).not.toContain('CO-SECRET');
    expect(api.exportCalls[0]).toContain('includeSecrets=false');
    await expect(
      page.getByRole('status').filter({ hasText: 'Tệp không chứa giá trị secret' }),
    ).toBeVisible();

    await page.getByRole('checkbox', { name: /Kèm giá trị secret/ }).check();
    await expect(page.getByText('Tệp sẽ chứa secret thật')).toBeVisible();
    const withSecrets = page.getByRole('button', { name: 'Xuất kèm secret' });
    await expect(withSecrets).toBeDisabled();
    await page.getByRole('checkbox', { name: /Tôi hiểu tệp chứa secret thật/ }).check();
    const [secretDownload] = await Promise.all([
      page.waitForEvent('download'),
      withSecrets.click(),
    ]);
    expect(secretDownload.suggestedFilename()).toContain('CO-SECRET');
    expect(await readFile(await secretDownload.path(), 'utf8')).toContain(SECRET_VALUE);
    expect(api.exportCalls[1]).toContain('includeSecrets=true');
    expect(api.exportCalls[1]).toContain('confirm=true');
  });

  test('importing a damaged snapshot shows the report and offers no restore', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    await installMonitoringMock(page, api);
    await page.goto('/settings/backup');
    const input = page.getByLabel('Tệp snapshot (.json)');

    await input.setInputFiles({
      name: 'bad.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"data": {"API_TOKEN": "hunter2" '),
    });
    await expect(
      page.getByRole('alert').filter({ hasText: 'Tệp không phải JSON hợp lệ.' }),
    ).toBeVisible();
    await expect(page.locator('body')).not.toContainText('hunter2');
    expect(api.requests.some((r) => r.path === '/config/validate')).toBe(false);

    await input.setInputFiles(snapshotFile({ format: 'something-else' }));
    const report = page.locator('[data-report-valid="false"]');
    await expect(report).toContainText('Snapshot không dùng được (1 lỗi).');
    await expect(report.getByRole('list', { name: 'Lỗi của snapshot' })).toContainText(
      'Thiếu hoặc sai trường "format".',
    );
    await expect(page.getByRole('button', { name: 'Xem trước khôi phục' })).toHaveCount(0);

    await input.setInputFiles(snapshotFile({ data: { actions: [{ __broken: true }] } }));
    await expect(page.getByRole('list', { name: 'Lỗi của snapshot' })).toContainText(
      'Bảng actions: dòng 1 sai định dạng.',
    );
    await expect(page.getByRole('button', { name: 'Xem trước khôi phục' })).toHaveCount(0);
  });

  test('validate -> preview -> confirm -> restore, then the pre-restore copy is listed', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new MonitoringFilesBackupApi();
    await installMonitoringMock(page, api);
    await page.goto('/settings/backup');
    await page.getByLabel('Tệp snapshot (.json)').setInputFiles(snapshotFile());
    const report = page.locator('[data-report-valid="true"]');
    await expect(report).toContainText('Snapshot hợp lệ');
    await expect(
      report.getByRole('table', { name: 'Số dòng theo bảng trong snapshot' }),
    ).toContainText('env_variables');

    await page.getByRole('button', { name: 'Xem trước khôi phục' }).click();
    const preview = page.getByLabel('Xem trước khôi phục', { exact: true }).last();
    await expect(page.getByRole('table', { name: 'Thay đổi số dòng theo bảng' })).toContainText(
      'projects',
    );
    await expect(page.getByRole('list', { name: 'Secret khi khôi phục' })).toContainText(
      '2 giá trị secret hiện có sẽ MẤT',
    );
    await expect(page.getByRole('list', { name: 'Hậu quả của khôi phục' })).toContainText(
      'bị thay thế hoàn toàn',
    );
    void preview;

    const restore = page.getByRole('button', { name: 'Khôi phục cấu hình' });
    await expect(restore).toBeDisabled();
    await page.getByRole('checkbox', { name: /sẽ bị thay thế hoàn toàn/ }).check();
    await expect(restore).toBeEnabled();
    await restore.click();
    const done = page.getByRole('status').filter({ hasText: 'Đã khôi phục cấu hình' });
    await expect(done).toContainText('pre-restore-2026-02-02T00-00-00Z.json');
    expect(api.restored).toHaveLength(1);
    const request = api.requests.find((r) => r.path === '/config/restore');
    expect(request?.body).toMatchObject({ token: 'restore-token-1' });
    expect(request?.body).not.toHaveProperty('acknowledgeActiveRuns');
    await expect(page.getByRole('list', { name: 'Danh sách bản sao lưu' })).toContainText(
      'pre-restore-2026-02-02T00-00-00Z.json',
    );
    expect(unexpected(errors)).toEqual([]);
  });

  test('active runs need a second acknowledgement; the restore carries it', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    api.activeRuns = { executions: 2, workflowRuns: 1 };
    await installMonitoringMock(page, api);
    await page.goto('/settings/backup');
    await page.getByLabel('Tệp snapshot (.json)').setInputFiles(snapshotFile());
    await page.getByRole('button', { name: 'Xem trước khôi phục' }).click();
    await expect(
      page.getByText(
        '2 execution và 1 workflow run đang hoạt động; khôi phục thay cấu hình dưới chân chúng.',
      ),
    ).toBeVisible();
    const restore = page.getByRole('button', { name: 'Khôi phục cấu hình' });
    await page.getByRole('checkbox', { name: /sẽ bị thay thế hoàn toàn/ }).check();
    await expect(restore).toBeDisabled();
    await expect(
      page.getByText('Tick xác nhận có execution/workflow run đang hoạt động.'),
    ).toBeVisible();
    await page
      .getByRole('checkbox', { name: /execution\/workflow run đang chạy sẽ bị ảnh hưởng/ })
      .check();
    await restore.click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Đã khôi phục cấu hình' }),
    ).toBeVisible();
    expect(api.requests.find((r) => r.path === '/config/restore')?.body).toMatchObject({
      acknowledgeActiveRuns: true,
    });
  });

  test('a restore that fails halfway says the previous data is intact', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    api.restoreFailsMidway = true;
    await installMonitoringMock(page, api);
    await page.goto('/settings/backup');
    await page.getByLabel('Tệp snapshot (.json)').setInputFiles(snapshotFile());
    await page.getByRole('button', { name: 'Xem trước khôi phục' }).click();
    await page.getByRole('checkbox', { name: /sẽ bị thay thế hoàn toàn/ }).check();
    await page.getByRole('button', { name: 'Khôi phục cấu hình' }).click();
    const failure = page.locator('[data-failure-kind="restore-failed"]');
    await expect(failure).toContainText('Khôi phục lỗi giữa chừng');
    await expect(failure).toContainText('Dữ liệu cũ nguyên vẹn');
    await expect(failure).toContainText('pre-restore-2026-02-02T00-00-00Z.json');
    expect(api.restored).toHaveLength(0);
    await expect(page.getByRole('status').filter({ hasText: 'Đã khôi phục cấu hình' })).toHaveCount(
      0,
    );
    // the spent token is gone: no restore button until a fresh preview
    await expect(page.getByRole('button', { name: 'Khôi phục cấu hình' })).toHaveCount(0);
    await failure.getByRole('button', { name: 'Xem trước lại' }).click();
    await expect(page.getByRole('button', { name: 'Khôi phục cấu hình' })).toBeDisabled();
  });

  test('runs that start after the preview: the restore previews again and asks for the acknowledgement', async ({
    page,
  }) => {
    const api = new MonitoringFilesBackupApi();
    await installMonitoringMock(page, api);
    await page.goto('/settings/backup');
    await page.getByLabel('Tệp snapshot (.json)').setInputFiles(snapshotFile());
    await page.getByRole('button', { name: 'Xem trước khôi phục' }).click();
    // 2 secrets would be lost: a dedicated warning and the number in the confirmation
    await expect(page.getByText('2 giá trị secret hiện có sẽ mất', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: /và 2 giá trị secret hiện có sẽ mất/ }),
    ).toBeVisible();
    api.activeRuns = { executions: 1, workflowRuns: 0 };
    await page.getByRole('checkbox', { name: /sẽ bị thay thế hoàn toàn/ }).check();
    await page.getByRole('button', { name: 'Khôi phục cấu hình' }).click();
    await expect(page.locator('[data-failure-kind="active-runs"]')).toContainText(
      'Đã xem trước lại',
    );
    const runsBox = page.getByRole('checkbox', { name: /run đang chạy sẽ bị ảnh hưởng/ });
    await expect(runsBox).toBeVisible();
    await page.getByRole('checkbox', { name: /sẽ bị thay thế hoàn toàn/ }).check();
    await runsBox.check();
    await page.getByRole('button', { name: 'Khôi phục cấu hình' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Đã khôi phục cấu hình' }),
    ).toBeVisible();
  });

  test('an expired token asks for a fresh preview instead of restoring', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    await installMonitoringMock(page, api);
    await page.goto('/settings/backup');
    await page.getByLabel('Tệp snapshot (.json)').setInputFiles(snapshotFile());
    await page.getByRole('button', { name: 'Xem trước khôi phục' }).click();
    await page.getByRole('checkbox', { name: /sẽ bị thay thế hoàn toàn/ }).check();
    api.tokenExpired = true;
    await page.getByRole('button', { name: 'Khôi phục cấu hình' }).click();
    const failure = page.locator('[data-failure-kind="token"]');
    await expect(failure).toContainText('Cần xem trước lại trước khi khôi phục');
    await expect(failure).toContainText('hết hạn');
    api.tokenExpired = false;
    await failure.getByRole('button', { name: 'Xem trước lại' }).click();
    await page.getByRole('checkbox', { name: /sẽ bị thay thế hoàn toàn/ }).check();
    await page.getByRole('button', { name: 'Khôi phục cấu hình' }).click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Đã khôi phục cấu hình' }),
    ).toBeVisible();
  });

  test('backups: create one, download, and use one as the restore source', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    await installMonitoringMock(page, api);
    await page.goto('/settings/backup');
    const list = page.getByRole('list', { name: 'Danh sách bản sao lưu' });
    await expect(list).toContainText('backup-2026-01-01T00-00-00Z.json');
    await page.getByRole('button', { name: 'Tạo bản sao lưu (không secret)' }).click();
    await expect(list).toContainText('backup-2026-03-03T00-00-00Z.json');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Tải về backup-2026-03-03T00-00-00Z.json' }).click(),
    ]);
    expect(await readFile(await download.path(), 'utf8')).not.toContain(SECRET_VALUE);

    await page
      .getByRole('button', { name: 'Khôi phục từ bản này: backup-2026-01-01T00-00-00Z.json' })
      .click();
    await expect(page.getByText('Đang xét: backup-2026-01-01T00-00-00Z.json')).toBeVisible();
    await expect(page.locator('[data-report-valid="true"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xem trước khôi phục' })).toBeVisible();
  });

  test('states: empty lists, load errors', async ({ page }) => {
    const api = new MonitoringFilesBackupApi();
    api.backupFiles = [];
    api.editorConfigs = [];
    await installMonitoringMock(page, api);
    await page.goto('/settings/backup');
    await expect(page.getByText('Chưa có bản sao lưu nào')).toBeVisible();
    await page.goto('/settings/editors');
    await expect(page.getByText('Chưa có editor ngoài nào')).toBeVisible();
    await page.route('**/api/v1/profiles', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'INTERNAL_ERROR', message: 'Hỏng rồi', requestId: 'r' },
        }),
      }),
    );
    await page.goto('/settings/profiles');
    await expect(page.getByText('Không tải được profile')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Thử lại' })).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------------------------

test('navigation and command palette reach the new screens', async ({ page }) => {
  const api = new MonitoringFilesBackupApi();
  seedFailureScenario(api);
  await installMonitoringMock(page, api);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Tổng quan', level: 1 })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Tìm màn hình hoặc lệnh' }).fill('files');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/files$/);
  await page.getByRole('button', { name: /^Thông báo, \d+ chưa đọc$/ }).click();
  await expect(page).toHaveURL(/\/notifications$/);
  await page.keyboard.press('g');
  await page.keyboard.press('o');
  await expect(page).toHaveURL(/\/$/);
});

// ---------------------------------------------------------------------------------------------
// Overflow + axe matrix
// ---------------------------------------------------------------------------------------------

for (const colorScheme of ['dark', 'light'] as const) {
  test(`monitoring, files and backup: ${colorScheme} across viewports (overflow + axe)`, async ({
    page,
  }, testInfo) => {
    // 11 screens x 4 viewports, each with a full-page screenshot and an axe scan.
    test.setTimeout(1_200_000);
    const errors = captureRuntimeErrors(page);
    const api = new MonitoringFilesBackupApi();
    seedNotifications(api);
    seedFiles(api);
    api.seedBackup('p-alpha', 'README.md', '# Bản cũ\n', 1_700_000_300_000);
    api.dashboard.system.memory = { available: false, reason: 'timeout' };
    api.seriesByKind.set('system.memory_percent', series('system.memory_percent', [58, 71]));
    api.profiles = [
      {
        id: 'prof-1',
        name: 'Dev tối',
        settings: { theme: 'dark', defaultEditorId: 'ed-ghost' },
        isActive: true,
        createdAt: 1,
        updatedAt: 1_700_000_000_000,
      },
    ];
    await installMonitoringMock(page, api);
    await page.emulateMedia({ colorScheme });

    const screens: Array<{ name: string; path: string; ready: () => Promise<void> }> = [
      {
        name: 'overview',
        path: '/',
        ready: async () => {
          await expect(
            page.getByRole('link', { name: /Mở dòng lỗi đầu tiên.*Run của alpha-web/ }),
          ).toBeVisible();
          await expect(page.locator('[data-metric-status="last-known"]')).toBeVisible();
        },
      },
      {
        name: 'execution-first-error',
        path: '/executions/exec-fail-1?seq=7',
        ready: async () => {
          await expect(page.locator('.dwp-output-line[data-focus="true"]')).toBeVisible();
        },
      },
      {
        name: 'notifications',
        path: '/notifications',
        ready: async () => {
          await expect(notificationRows(page)).toHaveCount(3);
          await expect(
            page.getByRole('switch', { name: 'Thông báo trình duyệt (chung)' }),
          ).toBeVisible();
        },
      },
      {
        name: 'files-editor',
        path: '/files?project=p-alpha',
        ready: async () => {
          await fileEntry(page, 'README.md').click();
          await expect(editorBox(page, 'README.md')).toBeVisible();
          await expect(page.getByRole('list', { name: 'Bản sao phục hồi' })).toBeVisible();
        },
      },
      {
        name: 'files-conflict',
        path: '/files?project=p-alpha',
        ready: async () => {
          await fileEntry(page, 'README.md').click();
          await editorBox(page, 'README.md').fill('bản của tôi');
          api.touchFile('p-alpha', 'README.md', 'bản khác trên đĩa\n');
          await page.getByRole('button', { name: 'Lưu' }).click();
          const dialog = page.getByRole('dialog', { name: 'Xung đột phiên bản file' });
          await expect(dialog).toBeVisible();
          await dialog.getByRole('button', { name: 'Xem bản trên đĩa' }).click();
          await expect(dialog.getByLabel('Nội dung bản trên đĩa')).toBeVisible();
        },
      },
      {
        name: 'files-blocked',
        path: '/files?project=p-alpha',
        ready: async () => {
          await fileEntry(page, 'asset.bin').click();
          await expect(page.getByText('File nhị phân hoặc không phải UTF-8')).toBeVisible();
        },
      },
      {
        name: 'settings-appearance',
        path: '/settings/appearance',
        ready: async () => {
          await expect(page.getByRole('radio', { name: 'Tối' })).toBeAttached();
        },
      },
      {
        name: 'settings-profiles',
        path: '/settings/profiles',
        ready: async () => {
          await expect(
            page.getByRole('list', { name: 'Danh sách profile ứng dụng' }),
          ).toContainText('Dev tối');
        },
      },
      {
        name: 'settings-editors',
        path: '/settings/editors',
        ready: async () => {
          await expect(page.getByRole('list', { name: 'Danh sách editor ngoài' })).toContainText(
            'Ghost',
          );
        },
      },
      {
        name: 'settings-backup',
        path: '/settings/backup',
        ready: async () => {
          await expect(page.getByRole('list', { name: 'Danh sách bản sao lưu' })).toBeVisible();
        },
      },
      {
        name: 'settings-restore-preview',
        path: '/settings/backup',
        ready: async () => {
          api.activeRuns = { executions: 1, workflowRuns: 0 };
          await page.getByLabel('Tệp snapshot (.json)').setInputFiles(snapshotFile());
          await page.getByRole('button', { name: 'Xem trước khôi phục' }).click();
          await expect(page.getByRole('list', { name: 'Hậu quả của khôi phục' })).toBeVisible();
          await page.getByRole('checkbox', { name: /sẽ bị thay thế hoàn toàn/ }).check();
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
