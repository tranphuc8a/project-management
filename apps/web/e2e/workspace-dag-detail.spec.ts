import { expect, test, type Page } from '@playwright/test';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
} from './support';
import { DAG_WS, node, pushNode, pushRunState } from './workspace-dag-support';
import { failedApi, openFailed } from './workspace-dag-detail-support';

// Workspace DAG node panel and actions (FB-D5): the detail with attempts and retry policy, retry
// (node and from the failed nodes), skip and mark success behind a confirmation, cancel, the 409
// wording, the keyboard menu, axe in both themes and a narrow screen. All against the mocked API.

// The dev server is shared with other specs and loads the canvas chunk on first visit: be generous.
test.describe.configure({ timeout: 90_000 });

const detail = (page: Page) => page.getByTestId('dag-detail');
const dialog = (page: Page) => page.getByRole('dialog');

test.describe('workspace node actions (mocked API)', () => {
  test('the panel of a failed node shows its attempts, the policy and the actions that apply', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const { api } = failedApi();
    await openFailed(page, api);
    await expect(node(page, 'api')).toHaveAttribute('data-state', 'failed');
    await node(page, 'api').click();

    await expect(detail(page)).toContainText('svc-api');
    await expect(detail(page)).toContainText('Thất bại');
    await expect(detail(page).getByRole('button', { name: 'Thử lại node lỗi' })).toBeEnabled();
    await expect(detail(page).getByRole('button', { name: 'Bỏ qua node' })).toBeEnabled();
    await expect(detail(page).getByRole('button', { name: 'Đánh dấu thành công' })).toBeEnabled();

    await detail(page)
      .getByRole('tab', { name: /Lần thử|Thử lại/ })
      .first()
      .click();
    const attempts = detail(page).getByRole('list', { name: /Lịch sử các lần thử/ });
    await expect(attempts.getByRole('listitem')).toHaveCount(3);
    expect(errors).toEqual([]);
  });

  test('retry from the failed node starts a new run that keeps what succeeded', async ({
    page,
  }) => {
    const { api } = failedApi();
    await openFailed(page, api);

    await page.getByRole('button', { name: /Thử lại các node lỗi \(1\)/ }).click();
    await expect.poll(() => api.calls.length).toBe(1);
    expect(api.calls[0]).toMatchObject({
      method: 'POST',
      path: expect.stringMatching(/\/runs\/run-dag[^/]*\/retry$/),
      body: { mode: 'failed' },
    });
    // The new run is on show: what failed or was blocked waits again, what succeeded stays.
    await expect(node(page, 'api')).toHaveAttribute('data-state', 'pending');
    await expect(node(page, 'web')).toHaveAttribute('data-state', 'pending');
    await expect(node(page, 'db')).toHaveAttribute('data-state', 'succeeded');
    await expect(page.getByRole('group', { name: /Trạng thái chạy của đồ thị/ })).toContainText(
      /run-retr/,
    );
    // It runs on, in realtime.
    api.advance(DAG_WS, 'run-retry-1', 'api', 'running', { attempt: 1 });
    await expect(node(page, 'api')).toHaveAttribute('data-state', 'running');
    api.advance(DAG_WS, 'run-retry-1', 'api', 'succeeded');
    await expect(node(page, 'api')).toHaveAttribute('data-state', 'succeeded');
  });

  test('retry of one node sends the node action and the node runs again', async ({ page }) => {
    const { api } = failedApi();
    await openFailed(page, api);
    await node(page, 'api').click();
    await detail(page).getByRole('button', { name: 'Thử lại node lỗi' }).click();
    await expect.poll(() => api.calls.length).toBe(1);
    expect(api.calls[0]?.path).toMatch(/\/nodes\/api\/actions$/);
    expect(api.calls[0]?.body).toEqual({ action: 'retry' });
    await expect(node(page, 'api')).toHaveAttribute('data-state', 'running');
    await expect(page.locator('.ant-message-notice-title')).toContainText(/Đang thử lại svc-api/);
  });

  test('skip asks first, names the consequences and sends the reason', async ({ page }) => {
    const { api } = failedApi();
    await openFailed(page, api);
    await node(page, 'api').click();
    await detail(page).getByRole('button', { name: 'Bỏ qua node' }).click();

    const confirm = dialog(page);
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText(/Bỏ qua svc-api.*\?/);
    await expect(confirm).toContainText('Ảnh hưởng thêm');
    expect(api.calls).toHaveLength(0);
    await confirm.getByRole('textbox').fill('database đã được sửa tay');
    await confirm.getByRole('button', { name: 'Bỏ qua node' }).click();

    await expect.poll(() => api.calls.length).toBe(1);
    expect(api.calls[0]?.body).toEqual({ action: 'skip', reason: 'database đã được sửa tay' });
    await expect(node(page, 'api')).toHaveAttribute('data-state', 'skipped');
    await expect(dialog(page)).toBeHidden();
  });

  test('mark success asks first and "no" sends nothing', async ({ page }) => {
    const { api } = failedApi();
    await openFailed(page, api);
    await node(page, 'api').click();
    await detail(page).getByRole('button', { name: 'Đánh dấu thành công' }).click();
    await expect(dialog(page)).toContainText(/Đánh dấu svc-api.* là thành công\?/);
    await dialog(page).getByRole('button', { name: 'Không, giữ nguyên' }).click();
    await expect(dialog(page)).toBeHidden();
    expect(api.calls).toHaveLength(0);
    await expect(node(page, 'api')).toHaveAttribute('data-state', 'failed');

    await detail(page).getByRole('button', { name: 'Đánh dấu thành công' }).click();
    await dialog(page).getByRole('button', { name: 'Đánh dấu thành công' }).click();
    await expect.poll(() => api.calls.length).toBe(1);
    expect(api.calls[0]?.body).toEqual({ action: 'mark_success' });
    await expect(node(page, 'api')).toHaveAttribute('data-state', 'succeeded');
  });

  test('the dialog keeps the focus inside and Escape closes it, giving the focus back', async ({
    page,
  }) => {
    const { api } = failedApi();
    await openFailed(page, api);
    await node(page, 'api').click();
    const trigger = detail(page).getByRole('button', { name: 'Bỏ qua node' });
    await trigger.click();
    await expect(dialog(page)).toBeVisible();
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      // The modal root holds the dialog and its focus sentinels; the page behind is never reached.
      await expect
        .poll(() =>
          page.evaluate(() => document.activeElement?.closest('.ant-modal-root') !== null),
        )
        .toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    expect(api.calls).toHaveLength(0);
    await expect(trigger).toBeFocused();
  });

  test('cancel run asks first, then cancels what has not started', async ({ page }) => {
    const { api, runId } = failedApi();
    // Make the run live again: a node running, one waiting.
    api.workspace(DAG_WS).runs.find((item) => item.id === runId)!.status = 'in_progress';
    pushNode(api, runId, 'api', 'running', { attempt: 1 });
    pushRunState(api, runId, 'in_progress');
    await openFailed(page, api);

    await page.getByRole('button', { name: 'Hủy run' }).click();
    await expect(dialog(page)).toContainText('Hủy');
    await dialog(page).getByRole('button', { name: 'Hủy run' }).click();
    await expect.poll(() => api.calls.length).toBe(1);
    expect(api.calls[0]?.path).toMatch(/\/cancel$/);
    expect(api.calls[0]?.body).toHaveProperty('stopStarted');
    await expect(page.getByRole('group', { name: /Trạng thái chạy của đồ thị/ })).toContainText(
      /Đã hủy/,
    );
  });

  test('a 409 says what state the node is in and what it allows, and the panel stays usable', async ({
    page,
  }) => {
    const { api } = failedApi();
    await openFailed(page, api);
    api.invalidNext = { state: 'running', allowed: ['cancel'] };
    await node(page, 'api').click();
    await detail(page).getByRole('button', { name: 'Thử lại node lỗi' }).click();
    const alert = detail(page).getByTestId('dag-detail-error');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('không còn ở trạng thái');
    await expect(alert).toContainText('Hủy node');
    await expect(detail(page).getByRole('button', { name: 'Bỏ qua node' })).toBeEnabled();
  });

  test('the keyboard opens the node menu: arrows, Enter, Escape give the focus back', async ({
    page,
  }) => {
    const { api } = failedApi();
    await openFailed(page, api);
    await node(page, 'api').click();
    const more = detail(page).getByTestId('dag-detail-more');
    await more.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: /Thao tác với svc-api/ });
    await expect(menu).toBeVisible();
    const items = menu.getByRole('menuitem');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press('End');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Home');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();

    // From the canvas: Shift+F10 opens the menu of the focused node.
    await page.getByTestId('dag-stage').focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu', { name: /Thao tác với/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: /Thao tác với/ })).toBeHidden();

    // Right click opens the menu of that node and a click on an item acts.
    await node(page, 'api').click({ button: 'right' });
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Thử lại node lỗi' }).click();
    await expect.poll(() => api.calls.length).toBe(1);
  });

  test('the list tab has the same actions in a row menu', async ({ page }) => {
    const { api } = failedApi();
    await openFailed(page, api);
    await page.getByRole('tab', { name: 'Danh sách' }).click();
    await page.getByTestId('row-actions-api').click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Bỏ qua node' })).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Thử lại node lỗi' }).click();
    await expect.poll(() => api.calls.length).toBe(1);
    expect(api.calls[0]?.body).toEqual({ action: 'retry' });
  });
});

test.describe('narrow screen', () => {
  test.use({ viewport: { width: 390, height: 800 } });
  test('the panel, the menu and the dialog fit in 390 px', async ({ page }) => {
    const { api } = failedApi();
    await openFailed(page, api);
    await node(page, 'api').click();
    await expect(detail(page)).toBeVisible();
    await expectNoHorizontalOverflow(page, 'detail 390');
    await detail(page).getByRole('button', { name: 'Bỏ qua node' }).click();
    await expect(dialog(page)).toBeVisible();
    const box = await dialog(page).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
    await expectNoHorizontalOverflow(page, 'dialog 390');
  });
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`node panel and dialog: ${colorScheme} has no serious axe violations`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const { api } = failedApi();
    await openFailed(page, api);
    await node(page, 'api').click();
    await expect(detail(page)).toContainText('Thất bại');
    await expectNoSeriousAxeViolations(page, `panel ${colorScheme}`);
    await detail(page).getByRole('button', { name: 'Bỏ qua node' }).click();
    await expect(dialog(page)).toBeVisible();
    await expectNoSeriousAxeViolations(page, `dialog ${colorScheme}`);
  });
}
