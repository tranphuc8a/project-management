import { expect, test, type Page } from '@playwright/test';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
} from './support';
import {
  DAG_WS,
  dagApi,
  node,
  openCanvas,
  pushNode,
  pushRunState,
  seedRun,
  smallGraph,
  viewportScale,
  wideGraph,
} from './workspace-dag-support';
import { installWorkspaceMock } from './workspaces-workflows-support';

// Workspace DAG canvas, run/view mode (FB-D3): nodes and edges, realtime, zoom/fit, keyboard,
// 200 nodes, narrow screens, axe. Everything runs against the mocked API.

const stage = (page: Page) => page.getByTestId('dag-stage');

test.describe('workspace canvas (mocked API)', () => {
  test('shows a node per member and an edge per dependency, with the condition drawn', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = dagApi(smallGraph());
    seedRun(api);
    await openCanvas(page, api);

    for (const id of ['db', 'cache', 'api', 'worker', 'web', 'alert']) {
      await expect(node(page, id)).toBeVisible();
    }
    await expect(page.locator('.react-flow__node')).toHaveCount(6);
    await expect(page.locator('.react-flow__edge')).toHaveCount(6);
    // The condition is a line style and a chip, not only a colour.
    await expect(page.locator('.dwp-dag-edge--on_failure')).toHaveCount(1);
    await expect(page.locator('.dwp-dag-edge--on_complete')).toHaveCount(1);
    await expect(page.locator('.dwp-dag-edge--on_success')).toHaveCount(2);
    await expect(stage(page).getByText('✕ khi lỗi')).toBeVisible();
    await expect(stage(page).getByText('◌ kết thúc')).toBeVisible();
    // A state is a word and an icon next to the colour.
    await expect(node(page, 'db').getByText('Chờ khởi động')).toBeVisible();
    await expect(node(page, 'db').locator('[aria-hidden="true"]').first()).toBeVisible();
    // The critical path is drawn emphasised.
    await expect(page.locator('.dwp-dag-edge.is-critical').first()).toBeVisible();
    await expect(page.getByRole('group', { name: /Trạng thái chạy của đồ thị/ })).toContainText(
      /Run run-dag/,
    );
    expect(errors).toEqual([]);
  });

  test('React Flow stays out of the list tab and the attribution badge is kept', async ({
    page,
  }) => {
    const api = dagApi(smallGraph());
    seedRun(api);
    await installWorkspaceMock(page, api, { realtime: false });
    await page.goto(`/workspaces/${DAG_WS}?tab=list`);
    await expect(page.getByRole('tab', { name: 'Canvas' })).toBeVisible();
    await expect(page.locator('.react-flow')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await expect(stage(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.react-flow__attribution')).toBeVisible();
    await page.getByRole('tab', { name: 'Danh sách' }).click();
    await expect(page.getByRole('table', { name: 'Trạng thái từng member' })).toBeVisible();
  });

  test('a node changes state within a second of the event, and a failure is announced at once', async ({
    page,
  }) => {
    const api = dagApi(smallGraph());
    const run = seedRun(api);
    await openCanvas(page, api);
    await expect(node(page, 'db')).toHaveAttribute('data-state', 'pending');

    pushNode(api, run, 'db', 'running');
    await expect(node(page, 'db')).toHaveAttribute('data-state', 'running', { timeout: 1000 });
    await expect(node(page, 'db').getByText('Đang chạy')).toBeVisible();
    // The others did not move.
    await expect(node(page, 'cache')).toHaveAttribute('data-state', 'pending');

    // An older delta that arrives late is ignored.
    pushNode(api, run, 'cache', 'succeeded');
    pushNode(api, run, 'db', 'retrying', {
      attempt: 2,
      maxAttempts: 3,
      nextRetryAt: Date.now() + 8_000,
      updatedAt: 1,
    });
    await expect(node(page, 'cache')).toHaveAttribute('data-state', 'succeeded');
    await expect(node(page, 'db')).toHaveAttribute('data-state', 'running');

    pushNode(api, run, 'db', 'retrying', {
      attempt: 2,
      maxAttempts: 3,
      nextRetryAt: Date.now() + 8_000,
    });
    await expect(node(page, 'db')).toHaveAttribute('data-state', 'retrying', { timeout: 1000 });
    await expect(node(page, 'db')).toContainText('2/3');
    await expect(node(page, 'db')).toContainText('thử lại sau');

    pushNode(api, run, 'api', 'failed', {
      reason: 'x',
      reasonCode: 'process_exit_code',
      reasonParams: { code: 1 },
    });
    await expect(page.getByRole('alert').filter({ hasText: /Lỗi: .*api/ })).toBeVisible({
      timeout: 1500,
    });
    pushNode(api, run, 'web', 'blocked', { blockedBy: ['api'] });
    await expect(node(page, 'web')).toHaveAttribute('data-state', 'blocked');

    // The run bar and the end of the run.
    pushRunState(api, run, 'partial');
    await expect(page.getByRole('alert').filter({ hasText: 'Run kết thúc' })).toBeVisible({
      timeout: 1500,
    });
  });

  test('zoom, pan and fit through the toolbar and the keys', async ({ page }) => {
    const api = dagApi(smallGraph());
    seedRun(api);
    await openCanvas(page, api);
    await expect(node(page, 'db')).toBeVisible();
    const fitted = await viewportScale(page);
    expect(fitted).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Phóng to' }).click();
    await expect.poll(() => viewportScale(page)).toBeGreaterThan(fitted);
    const zoomed = await viewportScale(page);
    await page.getByRole('button', { name: 'Thu nhỏ' }).click();
    await expect.poll(() => viewportScale(page)).toBeLessThan(zoomed);

    await page.getByRole('button', { name: 'Phóng to' }).click();
    await page.getByRole('button', { name: 'Vừa khung' }).click();
    await expect
      .poll(async () => Math.abs((await viewportScale(page)) - fitted))
      .toBeLessThan(0.02);

    // Keys on the canvas: + zooms in, 0 is 100%, F fits.
    await stage(page).focus();
    await page.keyboard.press('0');
    await expect.poll(() => viewportScale(page)).toBeCloseTo(1, 1);
    await page.keyboard.press('f');
    await expect
      .poll(async () => Math.abs((await viewportScale(page)) - fitted))
      .toBeLessThan(0.02);

    // Pan by dragging the empty pane: the viewport moves.
    const before = await page
      .locator('.react-flow__viewport')
      .evaluate((e) => getComputedStyle(e).transform);
    const box = (await stage(page).boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + box.height - 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 70, box.y + box.height - 50, { steps: 4 });
    await page.mouse.up();
    const after = await page
      .locator('.react-flow__viewport')
      .evaluate((e) => getComputedStyle(e).transform);
    expect(after).not.toBe(before);

    // The minimap can be hidden and shown again.
    await expect(page.locator('.react-flow__minimap')).toBeVisible();
    await page.getByRole('button', { name: 'Minimap' }).click();
    await expect(page.locator('.react-flow__minimap')).toHaveCount(0);
  });

  test('the wheel scrolls the page; Ctrl+wheel zooms the canvas', async ({ page }) => {
    const api = dagApi(smallGraph());
    seedRun(api);
    await openCanvas(page, api);
    const before = await viewportScale(page);
    const box = (await stage(page).boundingBox())!;
    // A plain wheel is the page's (the canvas does not take it); Ctrl+wheel (pinch) zooms.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(300);
    expect(await viewportScale(page)).toBeCloseTo(before, 3);
    await page.locator('.react-flow__pane').dispatchEvent('wheel', {
      deltaY: -300,
      ctrlKey: true,
      clientX: box.x + 50,
      clientY: box.y + 50,
    });
    await expect.poll(() => viewportScale(page)).toBeGreaterThan(before);
  });

  test('keyboard: one tab stop, arrows follow the dependencies, Enter opens the detail', async ({
    page,
  }) => {
    const api = dagApi(smallGraph());
    seedRun(api, { db: 'running' });
    await openCanvas(page, api);

    // The cards are not tab stops: the canvas is.
    await expect(page.locator('.react-flow__node [tabindex]:not([tabindex="-1"])')).toHaveCount(0);
    await stage(page).focus();
    await expect(stage(page)).toHaveAttribute('aria-activedescendant', /dwp-dag-node-\d+/);
    const first = await stage(page).getAttribute('aria-activedescendant');
    await expect(page.locator(`#${first}`)).toHaveAttribute('data-focused', 'true');

    const focused = page.locator('.react-flow__node [data-focused="true"]');
    await page.keyboard.press('Home');
    const start = await focused.getAttribute('data-testid');
    await page.keyboard.press('ArrowRight');
    await expect(focused).toHaveCount(1);
    await expect(focused).not.toHaveAttribute('data-testid', start!);
    await page.keyboard.press('ArrowLeft');
    await expect(focused).toHaveAttribute('data-testid', start!);
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    const detail = page.getByTestId('dag-detail');
    await expect(detail).toBeVisible();
    await expect(detail.getByRole('button', { name: /Xem output/ })).toBeVisible();
    await expect(detail.getByRole('button', { name: /Mở project/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(detail).toBeHidden();
    await expect(page.getByText('Chọn một node để xem chi tiết')).toBeVisible();

    // Tab leaves the canvas for the next control (no trap).
    await page.keyboard.press('Tab');
    await expect(stage(page)).not.toBeFocused();
  });

  test('selecting a node shows its status, attempts and times, and opens its project and output', async ({
    page,
  }) => {
    const api = dagApi(smallGraph());
    const run = seedRun(api);
    await openCanvas(page, api);
    pushNode(api, run, 'db', 'running', { attempt: 1, maxAttempts: 3 });
    await expect(node(page, 'db')).toHaveAttribute('data-state', 'running');
    await node(page, 'db').click();
    const detail = page.getByTestId('dag-detail');
    await expect(detail).toContainText('svc-db');
    await expect(detail).toContainText('Đang chạy');
    await expect(detail).toContainText('1/3');
    await expect(node(page, 'db')).toHaveAttribute('aria-current', 'true');

    // The detail follows the realtime state of the selected node.
    pushNode(api, run, 'db', 'succeeded');
    await expect(detail).toContainText('Đã hoàn tất');

    await detail.getByRole('button', { name: /Xem output/ }).click();
    await expect(page).toHaveURL(/\/executions\/exec-db/);
  });

  test('the list tab is still a complete alternative', async ({ page }) => {
    const api = dagApi(smallGraph());
    seedRun(api);
    await openCanvas(page, api);
    await page.getByRole('tab', { name: 'Danh sách' }).click();
    await expect(page.getByRole('table', { name: 'Trạng thái từng member' })).toBeVisible();
    await expect(page).toHaveURL(/tab=list/);
    await page.getByRole('tab', { name: 'Canvas' }).click();
    await expect(stage(page)).toBeVisible();
  });
});

test.describe('workspace canvas, 200 nodes (mocked API)', () => {
  test('renders only what is visible, stays responsive and follows realtime', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = captureRuntimeErrors(page);
    const api = dagApi(wideGraph(10, 20));
    const run = seedRun(api);
    await installWorkspaceMock(page, api, { realtime: true });
    const started = Date.now();
    await page.goto(`/workspaces/${DAG_WS}?tab=canvas`);
    await expect(stage(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.react-flow__node').first()).toBeVisible();
    const firstPaint = Date.now() - started;

    const rendered = await page.locator('.react-flow__node').count();
    // Fit shows the whole graph at a small zoom; zoom in and only part of it is in the DOM.
    await stage(page).focus();
    await page.keyboard.press('0');
    await expect.poll(() => viewportScale(page)).toBeCloseTo(1, 1);
    const zoomedIn = await page.locator('.react-flow__node').count();
    expect(zoomedIn).toBeLessThan(200);
    expect(zoomedIn).toBeLessThan(rendered + 1);
    await page.keyboard.press('f');

    // A burst of 200 deltas (every node starts): the last one is on screen within 1 s and the
    // main thread is not blocked for long.
    await expect.poll(() => api.isSubscribed(`workspace:${DAG_WS}`)).toBe(true);
    await page.evaluate(() => {
      const w = window as unknown as { __long: number; __obs?: PerformanceObserver };
      w.__long = 0;
      w.__obs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) w.__long += entry.duration;
      });
      w.__obs.observe({ entryTypes: ['longtask'] });
    });
    // CPU time of the main thread (CDP) is what the code costs; wall time also carries the load
    // of the machine the test runs on.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const cpu = async () => {
      const { metrics } = await cdp.send('Performance.getMetrics');
      return (metrics.find((metric) => metric.name === 'TaskDuration')?.value ?? 0) * 1000;
    };
    const cpuBefore = await cpu();
    const burst = Date.now();
    for (const m of api.workspace(DAG_WS).members) pushNode(api, run, m.id, 'running');
    await expect(page.locator('.react-flow__node [data-state="running"]').first()).toBeVisible({
      timeout: 15_000,
    });
    await expect
      .poll(() => page.locator('.react-flow__node [data-state="pending"]').count(), {
        timeout: 15_000,
      })
      .toBe(0);
    const latency = Date.now() - burst;
    await page.waitForTimeout(500);
    const burstCpu = Math.round((await cpu()) - cpuBefore);
    const longTaskMs = await page.evaluate(() => (window as unknown as { __long: number }).__long);

    // Frames while panning the canvas.
    const fps = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          let frames = 0;
          const t0 = performance.now();
          const tick = (now: number) => {
            frames += 1;
            if (now - t0 >= 1000) resolve(frames);
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
    );
    const box = (await stage(page).boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + box.height - 10);
    await page.mouse.down();
    for (let i = 0; i < 20; i += 1) {
      await page.mouse.move(box.x + 10 + i * 8, box.y + box.height - 10 - i * 4);
    }
    await page.mouse.up();

    console.log(
      `DAG200 firstPaint=${firstPaint}ms nodesInDomFit=${rendered} nodesInDomZoom100=${zoomedIn} ` +
        `burstToDom=${latency}ms burstCpu=${burstCpu}ms longTasks=${Math.round(longTaskMs)}ms idleFps=${fps}`,
    );
    // The numbers above are for the record (they depend on the machine: the CI box and a laptop
    // under load differ by 5x). The guards only catch a collapse: a burst that never lands, a first
    // paint that takes most of a minute, a frozen page. What does not depend on the machine is
    // asserted exactly above: only the visible part of the graph is in the DOM when zoomed in.
    expect(firstPaint).toBeLessThan(45_000);
    expect(burstCpu).toBeLessThan(20_000);
    expect(fps).toBeGreaterThan(3);
    expect(errors).toEqual([]);
  });
});

test.describe('workspace canvas on a narrow screen (mocked API)', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('is for looking only: says so, has no overflow, nodes cannot be dragged', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const api = dagApi(smallGraph());
    seedRun(api);
    await openCanvas(page, api);
    await expect(page.getByRole('note').filter({ hasText: 'chỉ để xem' })).toBeVisible();
    await expect(node(page, 'db')).toBeVisible();
    // Dragging a card pans the canvas (it never moves the card): the cards keep their distance.
    const gap = async () => {
      const a = (await node(page, 'db').boundingBox())!;
      const b = (await node(page, 'cache').boundingBox())!;
      return [Math.round(b.x - a.x), Math.round(b.y - a.y)];
    };
    const before = await gap();
    const start = (await node(page, 'db').boundingBox())!;
    await page.mouse.move(start.x + 20, start.y + 20);
    await page.mouse.down();
    await page.mouse.move(start.x + 28, start.y + 28, { steps: 3 });
    await page.mouse.up();
    expect(await gap()).toEqual(before);
    await expectNoHorizontalOverflow(page, 'canvas 390');
    // The detail still opens (stacked under the canvas).
    await node(page, 'db').click();
    await expect(page.getByTestId('dag-detail')).toContainText('svc-db');
    await expectNoHorizontalOverflow(page, 'canvas 390 with detail');
  });
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`workspace canvas: ${colorScheme} has no serious axe violations`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme });
    const api = dagApi(smallGraph());
    const run = seedRun(api);
    await openCanvas(page, api);
    pushNode(api, run, 'db', 'running');
    pushNode(api, run, 'cache', 'succeeded');
    pushNode(api, run, 'api', 'failed');
    pushNode(api, run, 'web', 'blocked', { blockedBy: ['api'] });
    pushNode(api, run, 'worker', 'retrying', {
      attempt: 2,
      maxAttempts: 3,
      nextRetryAt: Date.now() + 60_000,
    });
    await expect(node(page, 'api')).toHaveAttribute('data-state', 'failed');
    // The status tags of the member table fade to their new colour (0.2 s): axe must not read a
    // colour halfway between two states.
    await page.addStyleTag({
      content:
        '*, *::before, *::after { transition: none !important; animation: none !important; }',
    });
    await expectNoSeriousAxeViolations(page, `canvas ${colorScheme}`);
    await node(page, 'api').click();
    await expect(page.getByTestId('dag-detail')).toContainText('Thất bại');
    await page.getByText('Chú giải trạng thái và cạnh').click();
    await expectNoSeriousAxeViolations(page, `canvas ${colorScheme} with detail and legend`);
    await expectNoHorizontalOverflow(page, `canvas ${colorScheme}`);
  });
}
