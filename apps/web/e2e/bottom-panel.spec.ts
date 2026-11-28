import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  alpha,
  beta,
  captureRuntimeErrors,
  confirmStop,
  entry,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  makeExecution,
  viewports,
} from './support';
import { installWorkspaceMock, makeWorkflow, services } from './workspaces-workflows-support';
import { BottomPanelApi, ciDefinition, terminalSession } from './bottom-panel-support';

// ---------------------------------------------------------------------------
// Bottom tool panel (T072): Output / Executions / Tasks / Terminals tabs on mocked data.
// The mocked socket closes at once, so every live behaviour here runs over the polling fallback.
// ---------------------------------------------------------------------------

const NOW = Date.now();
const WS = 'ws-full';

function newApi() {
  return new BottomPanelApi([alpha, beta, ...Object.values(services)]);
}

const live = makeExecution({
  id: 'exec-live',
  actionId: 'a-alpha-run',
  actionName: 'Run',
  state: 'running',
  startedAt: NOW - 5000,
  output: [
    entry(1, 'stdout', 'booting\n'),
    entry(2, 'stdout', 'listening on 3000\n'),
    entry(3, 'stderr', 'warn: slow disk\n'),
  ],
});
const serve = makeExecution({
  id: 'exec-serve',
  projectId: 'p-beta',
  actionId: 'a-beta-run',
  actionName: 'Serve',
  state: 'running',
  startedAt: NOW - 3000,
  output: [entry(1, 'stdout', 'serving\n')],
});
const queued = makeExecution({
  id: 'exec-queued',
  actionId: 'a-alpha-build',
  actionName: 'Build',
  state: 'queued',
  startedAt: null,
  queuedAt: NOW - 1000,
});
const finished = makeExecution({
  id: 'exec-done',
  actionId: 'a-alpha-build',
  actionName: 'Lint',
  state: 'succeeded',
  exitCode: 0,
  startedAt: NOW - 60_000,
  endedAt: NOW - 50_000,
  durationMs: 10_000,
  output: [entry(1, 'stdout', 'lint ok\n')],
});

const region = (page: Page) => page.getByRole('region', { name: 'Bảng công cụ dưới' });
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) });
const separator = (page: Page) => page.getByRole('separator', { name: /chiều cao/ });

async function open(page: Page) {
  await page.keyboard.press('Control+Backquote');
  await expect(region(page)).toBeVisible();
}

async function install(page: Page, api: BottomPanelApi) {
  await installWorkspaceMock(page, api);
}

async function startFixture(
  page: Page,
  options: { path?: string; seed?: (api: BottomPanelApi) => void } = {},
) {
  const api = newApi();
  options.seed?.(api);
  await install(page, api);
  await page.goto(options.path ?? '/settings');
  await expect(page.getByRole('main')).toBeVisible();
  return api;
}

test.describe('bottom panel: open, close, remember', () => {
  test('opens and closes with the button and Ctrl+`, and remembers tab, height and state', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    await expect(region(page)).toHaveCount(0);
    await page.getByRole('button', { name: /Bảng dưới/ }).click();
    await expect(region(page)).toBeVisible();
    await expect(page.getByRole('tablist', { name: 'Công cụ' }).getByRole('tab')).toHaveText([
      'Terminals',
      'Output',
      'Executions',
      'Tasks',
    ]);
    await expect(tab(page, 'Output')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', /output/);
    await expect(tab(page, 'Output')).toHaveAttribute('aria-controls', /tabpanel-output/);

    await tab(page, 'Tasks').click();
    await expect(tab(page, 'Tasks')).toHaveAttribute('aria-selected', 'true');
    await separator(page).focus();
    await page.keyboard.press('ArrowUp');
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '296');

    await page.reload();
    await expect(region(page)).toBeVisible();
    await expect(tab(page, 'Tasks')).toHaveAttribute('aria-selected', 'true');
    await expect(separator(page)).toHaveAttribute('aria-valuenow', '296');
    const box = await region(page).boundingBox();
    expect(Math.round(box?.height ?? 0)).toBe(296);

    await page.keyboard.press('Control+Backquote');
    await expect(region(page)).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(region(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Bảng dưới/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(errors).toEqual([]);
  });

  test('moves focus into the panel when opened by keyboard and back when closed', async ({
    page,
  }) => {
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator('#main-content').focus();

    await page.keyboard.press('Control+Backquote');
    await expect(tab(page, 'Output')).toBeFocused();

    await page.keyboard.press('Control+Backquote');
    await expect(region(page)).toHaveCount(0);
    await expect(page.locator('#main-content')).toBeFocused();

    // Opened with the mouse: focus stays on the button, and closing there leaves it there.
    const toggle = page.getByRole('button', { name: /Bảng dưới/ });
    await toggle.click();
    await expect(region(page)).toBeVisible();
    await expect(toggle).toBeFocused();
    await region(page).getByRole('button', { name: 'Đóng bảng công cụ' }).click();
    await expect(region(page)).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });

  test('tabs follow the roving-tabindex keyboard pattern', async ({ page }) => {
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);

    await tab(page, 'Output').focus();
    await page.keyboard.press('ArrowRight');
    await expect(tab(page, 'Executions')).toBeFocused();
    await expect(tab(page, 'Executions')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'Output')).toHaveAttribute('tabindex', '-1');
    await page.keyboard.press('End');
    await expect(tab(page, 'Tasks')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(tab(page, 'Terminals')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(tab(page, 'Tasks')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(tab(page, 'Terminals')).toBeFocused();
  });

  test('makes no panel request while closed, and stops polling again once closed', async ({
    page,
  }) => {
    const api = await startFixture(page, { seed: (a) => a.seed(live) });
    await page.setViewportSize({ width: 1280, height: 900 });
    // Let the page's own requests settle, then watch a window longer than the polling period.
    await page.waitForTimeout(1500);
    const before = api.panelRequests().length;
    await page.waitForTimeout(3500);
    expect(api.panelRequests().length).toBe(before);

    await open(page);
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('listening on 3000');
    expect(api.panelRequests().length).toBeGreaterThan(before);

    await tab(page, 'Terminals').click();
    await expect(page.getByText('Terminal chưa sẵn sàng')).toBeVisible();

    await page.keyboard.press('Control+Backquote');
    await expect(region(page)).toHaveCount(0);
    await page.waitForTimeout(500);
    const closed = api.panelRequests().length;
    await page.waitForTimeout(3500);
    expect(api.panelRequests().length).toBe(closed);
  });

  test('a hidden tab is not polled', async ({ page }) => {
    const api = await startFixture(page, { seed: (a) => a.seed(live) });
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await tab(page, 'Executions').click();
    await expect(page.getByRole('list', { name: 'Đang chạy' })).toBeVisible();
    await page.waitForTimeout(500);
    const outputsBefore = api.calls('GET', /\/executions\/[^/]+\/output$/).length;
    expect(api.calls('GET', /^\/(workspaces|workflow-runs)/).length).toBe(0);
    await page.waitForTimeout(2500);
    // The Output tab is hidden: no output polling, and Tasks was never opened: no run requests.
    expect(api.calls('GET', /\/executions\/[^/]+\/output$/).length).toBe(outputsBefore);
    expect(api.calls('GET', /^\/(workspaces|workflow-runs)/).length).toBe(0);
  });
});

test.describe('bottom panel: resize', () => {
  test('resizes with the keyboard within its bounds and with the mouse', async ({ page }) => {
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);

    const handle = separator(page);
    await expect(handle).toHaveAttribute('aria-valuemin', '120');
    await expect(handle).toHaveAttribute('aria-valuemax', '660');
    await expect(handle).toHaveAttribute('aria-valuenow', '280');
    await handle.focus();
    await page.keyboard.press('ArrowUp');
    await expect(handle).toHaveAttribute('aria-valuenow', '296');
    await page.keyboard.press('Shift+ArrowDown');
    await expect(handle).toHaveAttribute('aria-valuenow', '232');
    await page.keyboard.press('Home');
    await expect(handle).toHaveAttribute('aria-valuenow', '120');
    await page.keyboard.press('ArrowDown');
    await expect(handle).toHaveAttribute('aria-valuenow', '120');
    await page.keyboard.press('End');
    await expect(handle).toHaveAttribute('aria-valuenow', '660');
    await page.keyboard.press('ArrowUp');
    await expect(handle).toHaveAttribute('aria-valuenow', '660');

    await page.keyboard.press('Home');
    const box = await handle.boundingBox();
    if (!box) throw new Error('no handle box');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 60, { steps: 5 });
    await page.mouse.move(x, y - 120, { steps: 5 });
    await page.mouse.up();
    const dragged = Number(await handle.getAttribute('aria-valuenow'));
    expect(dragged).toBeGreaterThan(220);
    expect(dragged).toBeLessThanOrEqual(260);
    const section = await region(page).boundingBox();
    expect(Math.abs((section?.height ?? 0) - dragged)).toBeLessThanOrEqual(1);

    await handle.dblclick();
    await expect(handle).toHaveAttribute('aria-valuenow', '280');
  });

  test('keeps the page above reachable on a short viewport', async ({ page }) => {
    await startFixture(page);
    await page.setViewportSize({ width: 1024, height: 600 });
    await open(page);
    await separator(page).focus();
    await page.keyboard.press('End');
    const max = Number(await separator(page).getAttribute('aria-valuemax'));
    expect(max).toBeLessThanOrEqual(360);
    // The page region (bar + body) is what used to be `#main-content`; the body alone is 36px less.
    const main = await page.locator('.dwp-page').boundingBox();
    expect(main?.height ?? 0).toBeGreaterThanOrEqual(150);
    const body = await page.locator('#main-content').boundingBox();
    expect(body?.height ?? 0).toBeGreaterThanOrEqual(100);
    await expectNoHorizontalOverflow(page, 'short viewport');
  });
});

test.describe('bottom panel: Output tab', () => {
  test('shows live output of the running execution and follows new ones until turned off', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = await startFixture(page, { seed: (a) => a.seed(finished, live) });
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);

    const log = page.getByRole('log', { name: 'Output' });
    const select = page.locator('.dwp-panel-select');
    await expect(select).toContainText('Run · alpha-web · đang chạy');
    await expect(log).toContainText('listening on 3000');
    await expect(log).toContainText('warn: slow disk');

    // New output arrives over the polling fallback (the socket is closed in this suite).
    const execution = api.executions.get('exec-live');
    execution?.output.push(entry(4, 'stdout', 'tick-4\n'));
    await expect(log).toContainText('tick-4', { timeout: 8000 });

    // A new execution that starts is picked up automatically.
    api.seed(
      makeExecution({
        id: 'exec-next',
        projectId: 'p-beta',
        actionId: 'a-beta-run',
        actionName: 'Serve',
        state: 'running',
        startedAt: Date.now(),
        output: [entry(1, 'stdout', 'next-output\n')],
      }),
    );
    await expect(select).toContainText('Serve · beta-api', { timeout: 8000 });
    await expect(log).toContainText('next-output');
    await expect(log).not.toContainText('tick-4');

    // Auto-follow off: another start is listed, but the shown execution stays.
    const follow = page.getByRole('checkbox', { name: 'Tự chuyển sang execution mới' });
    await expect(follow).toBeChecked();
    await follow.uncheck();
    api.seed(
      makeExecution({
        id: 'exec-third',
        actionId: 'a-alpha-build',
        actionName: 'Build',
        state: 'running',
        startedAt: Date.now() + 1000,
        output: [entry(1, 'stdout', 'third-output\n')],
      }),
    );
    await expect
      .poll(() => api.calls('GET', /\/executions\/queue$/).length, { timeout: 8000 })
      .toBeGreaterThan(2);
    await page.waitForTimeout(2500);
    await expect(select).toContainText('Serve · beta-api');
    await expect(log).not.toContainText('third-output');

    // The preference is remembered.
    await page.reload();
    await expect(region(page)).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: 'Tự chuyển sang execution mới' }),
    ).not.toBeChecked();
    expect(errors).toEqual([]);
  });

  test('picks another execution, shows a finished one, opens its page and stops with confirmation', async ({
    page,
  }) => {
    const api = await startFixture(page, { seed: (a) => a.seed(finished, live) });
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);

    const log = page.getByRole('log', { name: 'Output' });
    await page.getByRole('combobox', { name: 'Chọn execution để xem output' }).click();
    await page.getByRole('option', { name: /Lint · alpha-web · thành công/ }).click();
    await expect(log).toContainText('lint ok');
    // A finished execution has no Stop button.
    await expect(region(page).getByRole('button', { name: /^Dừng/ })).toHaveCount(0);

    await page.getByRole('combobox', { name: 'Chọn execution để xem output' }).click();
    await page.getByRole('option', { name: /Run · alpha-web · đang chạy/ }).click();
    await expect(log).toContainText('listening on 3000');

    await region(page).getByRole('button', { name: 'Dừng Run' }).click();
    await confirmStop(page, 'Run');
    await expect.poll(() => api.calls('POST', /\/executions\/exec-live\/cancel$/).length).toBe(1);
    await expect(page.locator('.dwp-panel-select')).toContainText('đã hủy', { timeout: 8000 });
    await expect(region(page).getByRole('button', { name: /^Dừng/ })).toHaveCount(0);

    await region(page)
      .getByRole('link', { name: /Mở chi tiết execution Run/ })
      .click();
    await expect(page).toHaveURL(/\/executions\/exec-live$/);
    // The panel stays open across navigation.
    await expect(region(page)).toBeVisible();
  });

  test('says so when there is no execution and when the list cannot be loaded', async ({
    page,
  }) => {
    const api = await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    api.queueFailures = 1000;
    await open(page);
    await expect(
      region(page).getByRole('alert').filter({ hasText: 'Không tải được danh sách execution' }),
    ).toBeVisible();
    api.queueFailures = 0;
    await region(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(region(page).getByText('Chưa có execution nào')).toBeVisible();
    await expect(region(page).getByRole('link', { name: 'Mở Projects' })).toHaveAttribute(
      'href',
      '/projects',
    );
  });

  test('shows a loading state while the list is fetched', async ({ page }) => {
    const api = await startFixture(page, { seed: (a) => a.seed(live) });
    await page.setViewportSize({ width: 1280, height: 900 });
    api.executionsLatencyMs = 1200;
    await open(page);
    await expect(region(page).locator('[aria-busy="true"]').first()).toBeVisible();
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('booting', {
      timeout: 10_000,
    });
  });
});

test.describe('bottom panel: Executions tab', () => {
  const seed = (api: BottomPanelApi) => api.seed(live, serve, queued, finished);

  test('lists running, queued and finished work with a running count on the tab', async ({
    page,
  }) => {
    await startFixture(page, { seed });
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await expect(tab(page, 'Executions')).toContainText('2');
    await expect(tab(page, 'Executions')).toHaveAccessibleName(/Executions\s*, 2 đang chạy/);
    await tab(page, 'Executions').click();

    const running = page.getByRole('list', { name: 'Đang chạy' });
    await expect(running.getByRole('listitem')).toHaveCount(2);
    await expect(running).toContainText('Serve');
    await expect(running).toContainText('beta-api');
    await expect(page.getByRole('list', { name: 'Hàng đợi' })).toContainText('Build');
    await expect(page.getByRole('list', { name: 'Vừa xong' })).toContainText('Lint');
    await expect(region(page).getByRole('status').filter({ hasText: 'đang chạy ·' })).toHaveText(
      '2 đang chạy · 1 trong hàng đợi',
    );
  });

  test('stops a queued execution at once and a running one only after confirming', async ({
    page,
  }) => {
    const api = await startFixture(page, { seed });
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await tab(page, 'Executions').click();

    await page.getByRole('button', { name: 'Hủy Build' }).click();
    await expect(page.locator('.ant-popconfirm')).toHaveCount(0);
    await expect.poll(() => api.calls('POST', /\/executions\/exec-queued\/cancel$/).length).toBe(1);
    await expect(page.getByRole('list', { name: 'Hàng đợi' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Hủy Serve' }).click();
    await expect(page.locator('.ant-popconfirm')).toContainText('Dừng Serve?');
    // Cancelling the question stops nothing.
    await page.locator('.ant-popconfirm').getByRole('button', { name: 'Không dừng' }).click();
    expect(api.calls('POST', /\/executions\/exec-serve\/cancel$/)).toHaveLength(0);

    await page.getByRole('button', { name: 'Hủy Serve' }).click();
    await confirmStop(page, 'Serve');
    await expect.poll(() => api.calls('POST', /\/executions\/exec-serve\/cancel$/).length).toBe(1);
    await expect(tab(page, 'Executions')).toHaveAccessibleName(/Executions\s*, 1 đang chạy/, {
      timeout: 8000,
    });
    await expect(page.getByRole('list', { name: 'Vừa xong' })).toContainText('Serve');
  });

  test('opens the output of a row in the Output tab and its page from the name', async ({
    page,
  }) => {
    await startFixture(page, { seed });
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await tab(page, 'Executions').click();

    await page.getByRole('button', { name: 'Xem output Serve' }).click();
    await expect(tab(page, 'Output')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('serving');
    await expect(page.locator('.dwp-panel-select')).toContainText('Serve · beta-api');

    await tab(page, 'Executions').click();
    await page.getByRole('link', { name: /Mở execution Serve/ }).click();
    await expect(page).toHaveURL(/\/executions\/exec-serve$/);
    await expect(region(page)).toBeVisible();
  });

  test('has empty, loading and error states', async ({ page }) => {
    const api = await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    api.executionsLatencyMs = 1000;
    await open(page);
    await tab(page, 'Executions').click();
    await expect(region(page).locator('[aria-busy="true"]').first()).toBeVisible();
    await expect(region(page).getByText('Chưa có execution nào')).toBeVisible({ timeout: 10_000 });
    await expect(tab(page, 'Executions')).toHaveAccessibleName('Executions');

    // A refetch that fails keeps showing what is known; the error shows on a failed first load.
    api.executionsLatencyMs = 0;
    api.queueFailures = 1000;
    await page.reload();
    await expect(region(page)).toBeVisible();
    await expect(
      region(page).getByRole('alert').filter({ hasText: 'Không tải được hàng đợi execution' }),
    ).toBeVisible({ timeout: 10_000 });
    api.queueFailures = 0;
    api.seed(live);
    await region(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('list', { name: 'Đang chạy' })).toContainText('Run');
  });
});

test.describe('bottom panel: Tasks tab', () => {
  function seedTasks(api: BottomPanelApi) {
    api.seedDiamond(WS, 'fullstack');
    api.seedWorkspaceRun(WS, 'run-start', [
      ['db', 'running'],
      ['cache', 'running'],
      ['api', 'starting'],
      ['worker', 'pending'],
      ['web', 'pending'],
    ]);
    api.seedWorkflow(makeWorkflow({ id: 'wf-ci', name: 'ci', definition: ciDefinition }));
    api.seedWorkflowRun(
      {
        id: 'wfrun-ci',
        workflowName: 'ci',
        state: 'running',
        queuedAt: Date.now() - 9000,
        startedAt: Date.now() - 8000,
      },
      ciDefinition,
      [
        { nodeId: 'build', state: 'succeeded', exitCode: 0 },
        { nodeId: 'test', state: 'running' },
        { nodeId: 'notify' },
      ],
    );
  }

  test('lists workspace and workflow runs in progress with their progress and links', async ({
    page,
  }) => {
    await startFixture(page, { seed: seedTasks });
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await tab(page, 'Tasks').click();

    const list = page.getByRole('list', { name: 'Tác vụ đang diễn ra' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    const workspace = list.getByRole('listitem').filter({ hasText: 'fullstack' });
    await expect(workspace).toContainText('Workspace · Khởi động');
    await expect(workspace).toContainText('2/5 member đã xử lý');
    const workflow = list.getByRole('listitem').filter({ hasText: 'ci' });
    await expect(workflow).toContainText('Workflow');
    await expect(workflow).toContainText('1/3 node đã xong');
    await expect(region(page).getByRole('status').filter({ hasText: 'đang diễn ra' })).toHaveText(
      '2 đang diễn ra',
    );

    await workflow.getByRole('link', { name: /Mở lần chạy workflow ci/ }).click();
    await expect(page).toHaveURL(/\/workflow-runs\/wfrun-ci$/);
    await expect(region(page)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Tác vụ đang diễn ra' })).toBeVisible();
    await page
      .getByRole('list', { name: 'Tác vụ đang diễn ra' })
      .getByRole('link', { name: /Mở workspace fullstack/ })
      .click();
    await expect(page).toHaveURL(new RegExp(`/workspaces/${WS}$`));
  });

  test('stops a workspace run and cancels a workflow run, each after confirming', async ({
    page,
  }) => {
    const api = await startFixture(page, { seed: seedTasks });
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await tab(page, 'Tasks').click();
    const list = page.getByRole('list', { name: 'Tác vụ đang diễn ra' });
    await expect(list.getByRole('listitem')).toHaveCount(2);

    await page.getByRole('button', { name: 'Hủy ci' }).click();
    await expect(page.locator('.ant-popconfirm')).toContainText('Hủy lần chạy ci?');
    await page.locator('.ant-popconfirm').getByRole('button', { name: 'Không' }).click();
    expect(api.calls('POST', /\/workflow-runs\/wfrun-ci\/cancel$/)).toHaveLength(0);
    await page.getByRole('button', { name: 'Hủy ci' }).click();
    await page.locator('.ant-popconfirm').getByRole('button', { name: 'Hủy lần chạy' }).click();
    await expect.poll(() => api.calls('POST', /\/workflow-runs\/wfrun-ci\/cancel$/).length).toBe(1);
    await expect(page.getByRole('list', { name: 'Tác vụ vừa xong' })).toContainText('Đã hủy', {
      timeout: 8000,
    });

    await page.getByRole('button', { name: 'Dừng fullstack' }).click();
    await expect(page.locator('.ant-popconfirm')).toContainText('Dừng workspace fullstack?');
    await page.locator('.ant-popconfirm').getByRole('button', { name: 'Dừng workspace' }).click();
    await expect.poll(() => api.calls('POST', /\/workspaces\/ws-full\/stop$/).length).toBe(1);
    // The stop run is in progress now; a stop that is already running has no Stop button.
    const stopRow = list.getByRole('listitem').filter({ hasText: 'Workspace · Dừng' });
    await expect(stopRow).toBeVisible({ timeout: 8000 });
    await expect(stopRow.getByRole('button')).toHaveCount(0);
  });

  test('shows runs that just finished after the ones in progress', async ({ page }) => {
    await startFixture(page, {
      seed: (api) => {
        api.seedDiamond(WS, 'fullstack');
        api.seedWorkflow(makeWorkflow({ id: 'wf-ci', name: 'ci', definition: ciDefinition }));
        api.seedWorkflowRun(
          {
            id: 'wfrun-done',
            workflowName: 'ci',
            state: 'failed',
            startedAt: Date.now() - 30_000,
            endedAt: Date.now() - 20_000,
          },
          ciDefinition,
          [],
        );
        api.seedWorkflowRun(
          {
            id: 'wfrun-old',
            workflowName: 'ci-old',
            state: 'succeeded',
            startedAt: 1_700_000_000_500,
            endedAt: 1_700_000_001_500,
          },
          ciDefinition,
          [],
        );
      },
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await tab(page, 'Tasks').click();
    await expect(page.getByText('Không có tác vụ nào đang diễn ra.')).toBeVisible();
    const recent = page.getByRole('list', { name: 'Tác vụ vừa xong' });
    await expect(recent.getByRole('listitem')).toHaveCount(1);
    await expect(recent).toContainText('Thất bại');
  });

  test('has empty, loading and error states', async ({ page }) => {
    const api = await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    api.latencyMs = 1000;
    await open(page);
    await tab(page, 'Tasks').click();
    await expect(region(page).locator('[aria-busy="true"]').first()).toBeVisible();
    await expect(region(page).getByText('Không có tác vụ nào đang chạy')).toBeVisible({
      timeout: 10_000,
    });
    await expect(region(page).getByRole('link', { name: 'Mở Workspaces' }).first()).toBeVisible();

    api.latencyMs = 0;
    api.listFailures = 1000;
    await page.reload();
    await expect(region(page)).toBeVisible();
    await expect(
      region(page).getByRole('alert').filter({ hasText: 'Không tải được workspace' }),
    ).toBeVisible();
    api.listFailures = 0;
    await region(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(region(page).getByText('Không có tác vụ nào đang chạy')).toBeVisible();
  });
});

test.describe('bottom panel: Terminals tab', () => {
  test('says "not ready" without an error when the backend has no terminals', async ({ page }) => {
    const api = await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await tab(page, 'Terminals').click();
    await expect(region(page).getByText('Terminal chưa sẵn sàng')).toBeVisible();
    await expect(region(page).getByRole('alert')).toHaveCount(0);
    // A backend without the route is not asked again and again.
    await page.waitForTimeout(500);
    const asked = api.calls('GET', /^\/terminals$/).length;
    expect(asked).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(6500);
    expect(api.calls('GET', /^\/terminals$/).length).toBe(asked);
  });

  test('lists sessions and opens the Terminals page when the backend has them', async ({
    page,
  }) => {
    const api = await startFixture(page);
    api.terminals = [
      terminalSession('t1', 'bash', { cwd: '/work/alpha-web' }),
      terminalSession('t2', 'zsh', { state: 'exited', exitCode: 2, cwd: '/work/beta-api' }),
      terminalSession('t3', 'old', { state: 'lost', recoverable: false }),
    ];
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await tab(page, 'Terminals').click();

    const list = page.getByRole('list', { name: 'Phiên terminal' });
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await expect(list).toContainText('bash');
    await expect(list.getByRole('listitem').nth(1)).toContainText('Đã thoát');
    await expect(list.getByRole('listitem').nth(1)).toContainText('exit 2');
    await expect(region(page).getByRole('status').filter({ hasText: 'phiên' })).toHaveText(
      '1 đang chạy · 3 phiên',
    );
    await region(page).getByRole('link', { name: 'Mở Terminals' }).click();
    await expect(page).toHaveURL(/\/terminals$/);
    await expect(region(page)).toBeVisible();
  });

  test('shows an empty list and a real failure (with retry) differently', async ({ page }) => {
    const api = await startFixture(page);
    api.terminals = [];
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await tab(page, 'Terminals').click();
    await expect(region(page).getByText('Chưa có phiên terminal nào')).toBeVisible();

    api.terminals = 'error';
    await page.reload();
    await expect(region(page)).toBeVisible();
    await expect(
      region(page).getByRole('alert').filter({ hasText: 'Không tải được danh sách terminal' }),
    ).toBeVisible();
    api.terminals = [terminalSession('t1', 'bash')];
    await region(page).getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('list', { name: 'Phiên terminal' })).toContainText('bash');
  });
});

test.describe('bottom panel: realtime', () => {
  test('refetches the queue when the executions topic announces a change', async ({ page }) => {
    const api = newApi();
    api.seed(live);
    await installWorkspaceMock(page, api, { realtime: true });
    await page.goto('/settings');
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    await tab(page, 'Executions').click();
    await expect(page.getByRole('list', { name: 'Đang chạy' })).toContainText('Run');
    await expect(tab(page, 'Executions')).toHaveAccessibleName(/1 đang chạy/);

    // The socket is up, so polling is relaxed (15 s): the update below can only be the event.
    api.seed(serve);
    api.publish('executions', 'executions.changed', {
      id: 'exec-serve',
      projectId: 'p-beta',
      state: 'running',
    });
    await expect(tab(page, 'Executions')).toHaveAccessibleName(/2 đang chạy/, { timeout: 4000 });
  });
});

// ---------------------------------------------------------------------------
// Responsive + accessibility matrix: every tab, dark/light, 1280/1024/768/390.
// ---------------------------------------------------------------------------

for (const colorScheme of ['dark', 'light'] as const) {
  test(`bottom panel: ${colorScheme} across viewports and tabs has no overflow or serious axe violations`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(480_000);
    const errors = captureRuntimeErrors(page);
    const api = newApi();
    api.seed(finished, live, serve, queued);
    api.seedDiamond(WS, 'fullstack');
    api.seedWorkspaceRun(WS, 'run-start', [
      ['db', 'running'],
      ['cache', 'running'],
      ['api', 'starting'],
      ['worker', 'pending'],
      ['web', 'pending'],
    ]);
    api.seedWorkflow(makeWorkflow({ id: 'wf-ci', name: 'ci', definition: ciDefinition }));
    api.seedWorkflowRun(
      {
        id: 'wfrun-ci',
        workflowName: 'ci-pipeline-with-a-rather-long-name',
        state: 'running',
        queuedAt: Date.now() - 9000,
        startedAt: Date.now() - 8000,
      },
      ciDefinition,
      [
        { nodeId: 'build', state: 'succeeded', exitCode: 0 },
        { nodeId: 'test', state: 'running' },
      ],
    );
    api.terminals = [
      terminalSession('t1', 'bash'),
      terminalSession('t2', 'zsh', { state: 'exited', exitCode: 0 }),
    ];
    await installWorkspaceMock(page, api);
    await page.emulateMedia({ colorScheme });

    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto('/settings');
      await expect(page.getByRole('main')).toBeVisible();
      const mobile = viewport.width <= 768;
      const container = mobile ? page.getByRole('dialog', { name: 'Bảng công cụ' }) : region(page);
      if (!(await container.isVisible())) await page.keyboard.press('Control+Backquote');
      await expect(container).toBeVisible();

      for (const name of ['Terminals', 'Output', 'Executions', 'Tasks']) {
        await container.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
        const label = `bottom-panel/${colorScheme}/${viewport.name}/${name}`;
        // Wait for the tab's real content, not its skeleton.
        await expect(container.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 10_000 });
        if (name === 'Output') {
          await expect(container.getByRole('log', { name: 'Output' })).toContainText('serving');
        }
        if (name === 'Executions') {
          await expect(container.getByRole('list', { name: 'Đang chạy' })).toBeVisible();
        }
        if (name === 'Tasks') {
          await expect(container.getByRole('list', { name: 'Tác vụ đang diễn ra' })).toBeVisible();
        }
        if (name === 'Terminals') {
          await expect(container.getByRole('list', { name: 'Phiên terminal' })).toBeVisible();
        }
        await expectNoHorizontalOverflow(page, label);
        if (name === 'Output' || name === 'Tasks') {
          const fileName = `${label.replaceAll('/', '-')}.png`;
          // UX_EVIDENCE_DIR stores review evidence in the repository; otherwise keep it in test output.
          const shot = process.env.UX_EVIDENCE_DIR
            ? join(process.env.UX_EVIDENCE_DIR, fileName)
            : testInfo.outputPath(`screenshots/${fileName}`);
          await mkdir(dirname(shot), { recursive: true });
          await page.screenshot({ path: shot });
        }
        await expectNoSeriousAxeViolations(page, label);
      }
    }
    expect(errors).toEqual([]);
  });
}
