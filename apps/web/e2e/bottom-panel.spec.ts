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

/** Height of the content column the panel and the page share. */
async function columnHeight(page: Page): Promise<number> {
  const box = await page.locator('.dwp-content-column').boundingBox();
  return box?.height ?? 0;
}

const valueNow = async (page: Page) => Number(await separator(page).getAttribute('aria-valuenow'));

/** The panel is remembered before the app boots (v2 model). */
async function presetPanel(page: Page, prefs: Record<string, unknown>) {
  await page.addInitScript((value) => {
    window.localStorage.setItem(
      'dwp.bottomPanel.v2',
      JSON.stringify({
        open: true,
        tab: 'output',
        ratio: 0.3,
        maximized: false,
        autoFollow: true,
        ...value,
      }),
    );
  }, prefs);
}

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
    // Default size is 30% of the content column.
    const column = await columnHeight(page);
    const initial = await valueNow(page);
    expect(Math.abs(initial - 0.3 * column)).toBeLessThanOrEqual(1);
    await separator(page).focus();
    await page.keyboard.press('ArrowUp');
    await expect(separator(page)).toHaveAttribute('aria-valuenow', String(initial + 16));

    await page.reload();
    await expect(region(page)).toBeVisible();
    await expect(tab(page, 'Tasks')).toHaveAttribute('aria-selected', 'true');
    // Remembered as a ratio: back to the same size within a pixel of rounding.
    expect(Math.abs((await valueNow(page)) - (initial + 16))).toBeLessThanOrEqual(1);
    const box = await region(page).boundingBox();
    expect(Math.abs((box?.height ?? 0) - (await valueNow(page)))).toBeLessThanOrEqual(1);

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

    // Column 836: the page keeps its bar (36) + 320 of body, so the panel can be 120..480.
    const handle = separator(page);
    await expect(handle).toHaveAttribute('aria-valuemin', '120');
    await expect(handle).toHaveAttribute(
      'aria-valuemax',
      String((await columnHeight(page)) - 36 - 320),
    );
    const initial = await valueNow(page);
    await handle.focus();
    await page.keyboard.press('ArrowUp');
    await expect(handle).toHaveAttribute('aria-valuenow', String(initial + 16));
    await page.keyboard.press('Shift+ArrowDown');
    await expect(handle).toHaveAttribute('aria-valuenow', String(initial + 16 - 64));
    await page.keyboard.press('Home');
    await expect(handle).toHaveAttribute('aria-valuenow', '120');
    await page.keyboard.press('ArrowDown');
    await expect(handle).toHaveAttribute('aria-valuenow', '120');
    await page.keyboard.press('End');
    const max = Number(await handle.getAttribute('aria-valuemax'));
    await expect(handle).toHaveAttribute('aria-valuenow', String(max));
    await page.keyboard.press('ArrowUp');
    await expect(handle).toHaveAttribute('aria-valuenow', String(max));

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

    // Double click: back to the default (30% of the column).
    await handle.dblclick();
    expect(Math.abs((await valueNow(page)) - 0.3 * (await columnHeight(page)))).toBeLessThanOrEqual(
      1,
    );
  });

  test('the handle is at least 12px tall, shows a grip and can be grabbed on its edge', async ({
    page,
  }) => {
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    const handle = await separator(page).boundingBox();
    expect(handle?.height ?? 0).toBeGreaterThanOrEqual(12);
    const grip = await page.locator('.dwp-panel-resize-grip').boundingBox();
    expect(grip?.height ?? 0).toBeGreaterThanOrEqual(4);
    expect(grip?.width ?? 0).toBeGreaterThanOrEqual(32);

    // Grab 5px above the panel's top edge (inside the 12px area, outside the old 7px hairline).
    const before = await valueNow(page);
    const edge = await region(page).boundingBox();
    if (!edge) throw new Error('no panel box');
    const x = edge.x + edge.width / 2 + 200;
    await page.mouse.move(x, edge.y - 5);
    await page.mouse.down();
    await page.mouse.move(x, edge.y - 45, { steps: 4 });
    await page.mouse.up();
    expect(await valueNow(page)).toBeGreaterThan(before + 20);
  });

  test('keeps the page above reachable on a short viewport', async ({ page }) => {
    await startFixture(page);
    await page.setViewportSize({ width: 1024, height: 600 });
    await open(page);
    await separator(page).focus();
    await page.keyboard.press('End');
    // 1024x600: the column is 536, the panel at most 180 and the page body stays >= 320.
    const max = Number(await separator(page).getAttribute('aria-valuemax'));
    expect(max).toBeLessThanOrEqual(180);
    const body = await page.locator('#main-content').boundingBox();
    expect(body?.height ?? 0).toBeGreaterThanOrEqual(320);
    const main = await page.locator('.dwp-page').boundingBox();
    expect(main?.height ?? 0).toBeGreaterThanOrEqual(356);
    await expectNoHorizontalOverflow(page, 'short viewport');
  });
});

test.describe('bottom panel: size model (ratio, clamp, migration)', () => {
  test('1280x720 default: the page body keeps at least 400px and the panel is inside the window (AC-2)', async ({
    page,
  }) => {
    await presetPanel(page, {});
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(region(page)).toBeVisible();
    const body = await page.locator('#main-content').boundingBox();
    expect(body?.height ?? 0).toBeGreaterThanOrEqual(400);
    const panel = await region(page).boundingBox();
    expect((panel?.y ?? 0) + (panel?.height ?? 0)).toBeLessThanOrEqual(696 + 1);
    expect(Math.abs((panel?.height ?? 0) - 0.3 * 656)).toBeLessThanOrEqual(2);
  });

  test('the stored ratio follows the window: taller window, taller panel; never below the page minimum', async ({
    page,
  }) => {
    await presetPanel(page, { ratio: 0.5 });
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(region(page)).toBeVisible();
    // 0.5 x 656 = 328 would leave the page 292: clamped to 300 (body 320).
    await expect.poll(() => valueNow(page)).toBe(300);
    expect((await page.locator('#main-content').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(
      320,
    );
    // The clamp does not overwrite the preference: a taller window gives it back (0.5 x 936).
    await page.setViewportSize({ width: 1280, height: 1000 });
    await expect.poll(() => valueNow(page)).toBe(468);
    // Down again: clamped, still 0.5 in storage.
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect.poll(() => valueNow(page)).toBe(300);
    const stored = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('dwp.bottomPanel.v2') ?? '{}'),
    );
    expect(stored.ratio).toBe(0.5);
  });

  test('a resize is stored as a ratio, not as pixels', async ({ page }) => {
    await presetPanel(page, {});
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(region(page)).toBeVisible();
    await separator(page).focus();
    await page.keyboard.press('End');
    const column = await columnHeight(page);
    const max = await valueNow(page);
    await expect
      .poll(async () =>
        page.evaluate(
          () => JSON.parse(window.localStorage.getItem('dwp.bottomPanel.v2') ?? '{}').ratio,
        ),
      )
      .toBeCloseTo(max / column, 2);
  });

  test('migrates v1 (px): the old default becomes the new default, a custom height becomes a ratio', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (window.localStorage.getItem('dwp.bottomPanel.v2')) return;
      window.localStorage.setItem(
        'dwp.bottomPanel.v1',
        JSON.stringify({ open: true, tab: 'tasks', height: 280, autoFollow: false }),
      );
    });
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(region(page)).toBeVisible();
    await expect(tab(page, 'Tasks')).toHaveAttribute('aria-selected', 'true');
    expect(Math.abs((await valueNow(page)) - 0.3 * 656)).toBeLessThanOrEqual(2);
    const migrated = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('dwp.bottomPanel.v2') ?? 'null'),
    );
    expect(migrated).toMatchObject({
      open: true,
      tab: 'tasks',
      autoFollow: false,
      maximized: false,
    });
    expect(migrated.ratio).toBeCloseTo(0.3, 2);
  });

  test('migrates a custom v1 height proportionally', async ({ page }) => {
    await page.addInitScript(() => {
      if (window.localStorage.getItem('dwp.bottomPanel.v2')) return;
      window.localStorage.setItem(
        'dwp.bottomPanel.v1',
        JSON.stringify({ open: true, tab: 'output', height: 200, autoFollow: true }),
      );
    });
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(region(page)).toBeVisible();
    // 200 / (720 - 64) = 0.305
    expect(Math.abs((await valueNow(page)) - 200)).toBeLessThanOrEqual(2);
  });
});

test.describe('bottom panel: maximize', () => {
  const maximize = (page: Page) =>
    region(page).getByRole('button', { name: 'Phóng to bảng công cụ' });
  const restore = (page: Page) =>
    region(page).getByRole('button', { name: 'Khôi phục kích thước bảng công cụ' });

  test('the button, Ctrl+Shift+` and a double click on the header maximize and restore', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    await startFixture(page, { seed: (a) => a.seed(live) });
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page);
    const docked = await region(page).boundingBox();
    const ratioBefore = await valueNow(page);
    await expect(page.locator('.dwp-page')).toBeVisible();

    // Button: the panel fills the column, the page is out of sight but still mounted.
    await maximize(page).click();
    await expect(restore(page)).toBeVisible();
    await expect(page.locator('.dwp-page')).toBeHidden();
    await expect(page.locator('.dwp-page')).toHaveCount(1);
    await expect(separator(page)).toHaveCount(0);
    const full = await region(page).boundingBox();
    const column = await page.locator('.dwp-content-column').boundingBox();
    expect(Math.abs((full?.height ?? 0) - (column?.height ?? 0))).toBeLessThanOrEqual(1);
    expect((full?.y ?? 0) + (full?.height ?? 0)).toBeLessThanOrEqual(696 + 1);
    // The log still gets the room (no inner clamp): it is taller than the docked panel was.
    expect(
      (await page.getByRole('log', { name: 'Output' }).boundingBox())?.height ?? 0,
    ).toBeGreaterThan(docked?.height ?? 0);

    await restore(page).click();
    await expect(page.locator('.dwp-page')).toBeVisible();
    expect(await valueNow(page)).toBe(ratioBefore);

    // Keyboard.
    await page.keyboard.press('Control+Shift+Backquote');
    await expect(restore(page)).toBeVisible();
    await page.keyboard.press('Control+Shift+Backquote');
    await expect(maximize(page)).toBeVisible();

    // Double click on the empty header area (not on a tab or a button).
    const header = await region(page).locator('.dwp-panel-header').boundingBox();
    if (!header) throw new Error('no header');
    await page.mouse.dblclick(header.x + header.width / 2, header.y + header.height / 2);
    await expect(restore(page)).toBeVisible();
    // The header moved to the top of the column: measure it again.
    const top = await region(page).locator('.dwp-panel-header').boundingBox();
    if (!top) throw new Error('no header');
    await page.mouse.dblclick(top.x + top.width / 2, top.y + top.height / 2);
    await expect(maximize(page)).toBeVisible();
    expect(await valueNow(page)).toBe(ratioBefore);
    expect(errors).toEqual([]);
  });

  test('is remembered across a reload, hides on close and leaves when navigating', async ({
    page,
  }) => {
    await startFixture(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page);
    await maximize(page).click();
    await page.reload();
    await expect(restore(page)).toBeVisible();
    await expect(page.locator('.dwp-page')).toBeHidden();

    // Navigating to another screen shows that screen: maximize is left.
    await page.getByRole('menuitem', { name: 'Ports' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Ports' })).toBeVisible();
    await expect(maximize(page)).toBeVisible();

    // The palette offers it too, and Ctrl+Shift+` opens a closed panel already maximized.
    await page.keyboard.press('Control+Backquote');
    await expect(region(page)).toHaveCount(0);
    await page.keyboard.press('Control+Shift+Backquote');
    await expect(restore(page)).toBeVisible();
    await page.keyboard.press('Control+K');
    await page.getByRole('combobox').fill('khôi phục');
    await expect(
      page.getByRole('option', { name: /Khôi phục kích thước bảng dưới/ }),
    ).toBeVisible();
  });
});

test.describe('bottom panel: mobile drawer', () => {
  test('a remembered open state does not open the drawer at load; the button and Ctrl+` do', async ({
    page,
  }) => {
    await presetPanel(page, { open: true });
    await startFixture(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.getByRole('main')).toBeVisible();
    const drawer = page.getByRole('dialog', { name: 'Bảng công cụ' });
    await expect(drawer).toHaveCount(0);
    const toggle = page.getByRole('button', { name: 'Bảng công cụ' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await toggle.click();
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('.dwp-panel-grabber')).toBeVisible();
    // 70dvh of 844.
    const box = await drawer.boundingBox();
    expect(Math.abs((box?.height ?? 0) - 0.7 * 844)).toBeLessThanOrEqual(3);
    await expect(tab(page, 'Output')).toBeVisible();
    await page.keyboard.press('Control+Backquote');
    await expect(drawer).toHaveCount(0);
    await page.keyboard.press('Control+Backquote');
    await expect(drawer).toBeVisible();

    // The drawer does not change what the docked panel remembers.
    const stored = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('dwp.bottomPanel.v2') ?? '{}'),
    );
    expect(stored.open).toBe(true);
  });
});

test.describe('bottom panel: compact tabs', () => {
  test('Output is one row (picker, follow, filter, pause, open, stop) and the log takes the rest', async ({
    page,
  }) => {
    await startFixture(page, { seed: (a) => a.seed(finished, live) });
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page);
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('listening on 3000');

    const names = [
      region(page).getByRole('combobox', { name: 'Chọn execution để xem output' }),
      region(page).getByRole('switch', { name: 'Tự chuyển sang execution mới' }),
      region(page).getByRole('group', { name: 'Lọc theo kênh output' }),
      region(page).getByRole('button', { name: 'Tạm dừng tự cuộn' }),
      region(page).getByRole('link', { name: /Mở chi tiết execution Run/ }),
      region(page).getByRole('button', { name: 'Dừng Run' }),
    ];
    const boxes = [];
    for (const locator of names) {
      const box = await locator.boundingBox();
      expect(box, String(locator)).not.toBeNull();
      boxes.push(box!);
    }
    const centers = boxes.map((box) => box.y + box.height / 2);
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(4);

    const panel = await region(page).boundingBox();
    const log = await page.getByRole('log', { name: 'Output' }).boundingBox();
    // Header 32 + one toolbar row + paddings: the log keeps most of a 197px panel.
    expect(log?.height ?? 0).toBeGreaterThanOrEqual((panel?.height ?? 0) - 32 - 44 - 24);
    expect(log?.height ?? 0).toBeGreaterThanOrEqual(100);
    await expectNoHorizontalOverflow(page, 'output one row');
  });

  test('every tab has exactly one vertical scroll area', async ({ page }) => {
    const api = newApi();
    api.seed(finished, live, serve, queued);
    api.seedDiamond(WS, 'fullstack');
    api.seedWorkspaceRun(WS, 'run-start', [
      ['db', 'running'],
      ['api', 'starting'],
    ]);
    api.terminals = [
      terminalSession('t1', 'bash'),
      terminalSession('t2', 'zsh', { state: 'exited', exitCode: 0 }),
    ];
    await install(page, api);
    await page.goto('/settings');
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page);
    for (const name of ['Terminals', 'Output', 'Executions', 'Tasks']) {
      await tab(page, name).click();
      await expect(region(page).locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 10_000 });
      const scrollers = await region(page).evaluate((root) => {
        const found: string[] = [];
        for (const element of root.querySelectorAll('[role="tabpanel"], [role="tabpanel"] *')) {
          const overflow = getComputedStyle(element).overflowY;
          if (overflow === 'auto' || overflow === 'scroll') {
            found.push(String((element as HTMLElement).className || element.tagName));
          }
        }
        return found;
      });
      expect(scrollers, `scroll areas in ${name}`).toHaveLength(1);
      await expectNoHorizontalOverflow(page, `compact ${name}`);
    }
  });

  test('list rows are one line at 1280 wide and the toolbar stays while the list scrolls', async ({
    page,
  }) => {
    const api = newApi();
    api.seed(live, serve, queued, finished);
    await install(page, api);
    await page.goto('/settings');
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page);
    await tab(page, 'Executions').click();
    const rows = page.getByRole('list', { name: 'Đang chạy' }).getByRole('listitem');
    await expect(rows).toHaveCount(2);
    for (const index of [0, 1]) {
      const box = await rows.nth(index).boundingBox();
      expect(box?.height ?? 0).toBeLessThanOrEqual(34);
    }
    const toolbar = region(page).locator('.dwp-panel-toolbar');
    const before = await toolbar.boundingBox();
    await page.locator('.dwp-panel-tabpanel').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const after = await toolbar.boundingBox();
    expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThanOrEqual(1);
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
    const follow = page.getByRole('switch', { name: 'Tự chuyển sang execution mới' });
    await expect(follow).toBeChecked();
    await follow.click();
    await expect(follow).not.toBeChecked();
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
      page.getByRole('switch', { name: 'Tự chuyển sang execution mới' }),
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
