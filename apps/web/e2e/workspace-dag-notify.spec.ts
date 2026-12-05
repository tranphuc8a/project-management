import type { Page, Route } from '@playwright/test';
import { expect, test } from '@playwright/test';
import type { NotificationDto, NotificationPreferenceDto } from '@dwp/contracts';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
} from './support';
import { ensureTools, setSize } from './list-support';
import { DAG_WS, node, pushNode, seedRun, smallGraph } from './workspace-dag-support';
import { installWorkspaceMock, WorkspacesWorkflowsApi } from './workspaces-workflows-support';

// Workspace DAG, FB-D7b (mocked API): a node that failed for good and a failed run reach the bell
// and the notification list, with a link that opens the canvas on the run and the node. The
// server rules (no repeat per runId+memberId, cap per run, preferences) are covered by vitest.

/** The shared workspaces mock plus the few notification routes this spec needs. */
class NotifyDagApi extends WorkspacesWorkflowsApi {
  notifications: NotificationDto[] = [];
  private readonly preference: NotificationPreferenceDto = {
    projectId: null,
    enabled: true,
    minSeverity: 'info',
    browser: false,
    updatedAt: null,
    source: 'default',
  };

  private unread(): number {
    return this.notifications.filter((item) => !item.read).length;
  }

  push(notification: NotificationDto): void {
    this.notifications.unshift(notification);
    this.publish('notifications', 'notification.created', { notification, unread: this.unread() });
  }

  override async handle(route: Route) {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    if (!/^\/(notifications|notification-preferences)(\/|$)/.test(path)) return super.handle(route);
    const data = (payload: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: payload }),
      });
    if (path === '/notifications') {
      return data({ items: this.notifications, nextCursor: null, unread: this.unread() });
    }
    if (path === '/notifications/unread-count') return data({ unread: this.unread() });
    if (path === '/notifications/browser-config') {
      return data({ requested: false, preference: this.preference });
    }
    if (path.startsWith('/notification-preferences')) {
      return data(
        path === '/notification-preferences'
          ? { global: this.preference, overrides: [] }
          : this.preference,
      );
    }
    return data({ changed: 0, unread: this.unread() });
  }
}

const base = {
  projectId: null,
  executionId: null,
  workspaceId: DAG_WS,
  notified: true,
  createdAt: 1_700_000_500_000,
  readAt: null,
  read: false,
  deliveredVia: 'in-app',
  browserDelivery: { requested: false, permission: null, delivered: false },
} as const;

const nodeFailed = (): NotificationDto => ({
  ...base,
  id: 'n-node-api',
  severity: 'error',
  type: 'workspace.node_failed',
  title: 'Workspace dag-demo node svc-api · Run failed',
  body: 'The process exited with code 3.',
  titleKey: 'workspace_node_failed',
  bodyKey: 'workspace_node_exit_code',
  params: { name: 'dag-demo', node: 'svc-api · Run', code: 3 },
  projectId: 'p-api',
  data: { runId: 'run-dag-1', memberId: 'api', attempt: 2, maxAttempts: 2 },
});

const runFailed = (): NotificationDto => ({
  ...base,
  id: 'n-run',
  severity: 'error',
  type: 'workspace.run_failed',
  title: 'Workspace dag-demo start failed',
  body: 'svc-api: The process exited with code 3.',
  titleKey: 'workspace_run_failed',
  bodyKey: 'workspace_run_first_node_more',
  params: {
    name: 'dag-demo',
    operation: 'start',
    node: 'svc-api · Run',
    reason: 'The process exited with code 3.',
    more: 2,
  },
  createdAt: 1_700_000_510_000,
  data: {
    runId: 'run-dag-1',
    status: 'failed',
    firstFailedMemberId: 'api',
    failedMembers: ['api'],
  },
});

/** The body is a field of the "large" density: choose the row mode and that density. */
async function showBodies(page: Page) {
  await ensureTools(page);
  await page.getByRole('button', { name: 'Danh sách', exact: true }).click();
  await setSize(page, 'large');
}

const notificationList = (page: Page) =>
  page
    .getByRole('table', { name: 'Danh sách thông báo' })
    .or(page.getByRole('list', { name: 'Danh sách thông báo' }));

test.describe('workspace node notifications (mocked API)', () => {
  test('a failed node reaches the bell and the list, and its link opens the canvas on the run and node', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new NotifyDagApi(smallGraph().projects);
    const seed = smallGraph();
    api.seedWorkspace(DAG_WS, 'dag-demo', seed.members, seed.dependencies, 'demo');
    const runId = seedRun(api, { db: 'running' });
    await installWorkspaceMock(page, api, { realtime: true });
    await page.goto(`/workspaces/${DAG_WS}?tab=canvas`);
    await expect(page.getByTestId('dag-stage')).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => api.isSubscribed('notifications')).toBe(true);
    await expect(page.getByRole('button', { name: 'Thông báo, 0 chưa đọc' })).toBeVisible();

    // The node fails for good: the run delta and, from the server, one notification.
    pushNode(api, runId, 'api', 'failed', { attempt: 2, maxAttempts: 2, reason: 'exit 3' });
    api.push(nodeFailed());
    await expect(page.getByRole('button', { name: 'Thông báo, 1 chưa đọc' })).toBeVisible();
    await expect(node(page, 'api')).toBeVisible();

    await page.getByRole('button', { name: 'Thông báo, 1 chưa đọc' }).click();
    await showBodies(page);
    const list = notificationList(page);
    await expect(list).toContainText('Workspace dag-demo: node svc-api · Run thất bại');
    await expect(list).toContainText('Thoát với mã 3.');
    const link = page.getByRole('link', { name: /^Mở run\/node: Workspace dag-demo/ });
    await expect(link).toHaveAttribute(
      'href',
      `/workspaces/${DAG_WS}?tab=canvas&run=${runId}&node=api`,
    );

    await link.click();
    await expect(page).toHaveURL(
      new RegExp(`/workspaces/${DAG_WS}\\?tab=canvas&run=${runId}&node=api$`),
    );
    await expect(page.getByTestId('dag-stage')).toBeVisible({ timeout: 30_000 });
    expect(errors.filter((text) => !/Failed to load resource/.test(text))).toEqual([]);
  });

  test('a failed run names the first failed node and how many more, once', async ({ page }) => {
    const api = new NotifyDagApi(smallGraph().projects);
    const seed = smallGraph();
    api.seedWorkspace(DAG_WS, 'dag-demo', seed.members, seed.dependencies, 'demo');
    api.notifications = [runFailed(), nodeFailed()];
    await installWorkspaceMock(page, api, { realtime: false });
    await page.goto('/notifications');
    await showBodies(page);
    const list = notificationList(page);
    await expect(list).toContainText('Workspace dag-demo start thất bại');
    await expect(list).toContainText(
      'Node lỗi đầu tiên: svc-api · Run (The process exited with code 3.); còn 2 node lỗi hoặc bị chặn khác.',
    );
    await expect(
      page.getByRole('link', { name: /^Mở run\/node: Workspace dag-demo start thất bại/ }),
    ).toHaveAttribute('href', `/workspaces/${DAG_WS}?tab=canvas&run=run-dag-1&node=api`);
  });

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`notification list with workspace events: ${colorScheme} overflow + axe`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      const errors = captureRuntimeErrors(page);
      const api = new NotifyDagApi(smallGraph().projects);
      api.notifications = [runFailed(), nodeFailed()];
      await installWorkspaceMock(page, api, { realtime: false });
      await page.emulateMedia({ colorScheme });
      for (const [width, height] of [
        [1280, 720],
        [390, 844],
      ] as const) {
        await page.setViewportSize({ width, height });
        await page.goto('/notifications');
        await expect(notificationList(page)).toContainText('node svc-api · Run thất bại');
        await expectNoHorizontalOverflow(page, `notify/${colorScheme}/${width}`);
        await expectNoSeriousAxeViolations(page, `notify/${colorScheme}/${width}`);
      }
      expect(errors.filter((text) => !/Failed to load resource/.test(text))).toEqual([]);
    });
  }
});
