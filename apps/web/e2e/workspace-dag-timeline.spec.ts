import { expect, test, type Page } from '@playwright/test';
import type {
  WorkspaceMemberStateDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
} from '@dwp/contracts';
import { expectNoHorizontalOverflow, expectNoSeriousAxeViolations } from './support';
import { DAG_WS, smallGraph } from './workspace-dag-support';
import { DagActionApi } from './workspace-dag-detail-support';
import { installWorkspaceMock } from './workspaces-workflows-support';

// Workspace DAG "Timeline" (Gantt + real critical path) and "So sánh" tabs (FB-D7b-1), against the
// mocked API: two stored runs with measured times, the bars, the table, run choice, keyboard, zoom,
// node detail, the comparison, axe in both themes and a 390 px screen.

test.describe.configure({ timeout: 90_000 });

const T0 = Date.now() - 600_000;
type Timing = [
  state: WorkspaceMemberStateDto,
  from: number | null,
  to: number | null,
  attempt?: number,
];

function makeRun(
  api: DagActionApi,
  id: string,
  startedAt: number,
  timings: Record<string, Timing>,
  status: WorkspaceRunDto['status'],
  finishedAfter: number,
): WorkspaceRunDto {
  const workspace = api.workspace(DAG_WS);
  const members: WorkspaceRunMemberDto[] = workspace.members.map((item) => {
    const [state, from, to, attempt = 1] = timings[item.id] ?? ['pending', null, null, 0];
    return {
      memberId: item.id,
      projectId: item.projectId,
      projectName: `svc-${item.id}`,
      actionId: item.actionId,
      actionName: 'Run',
      layer: 0,
      state,
      executionId: from === null ? null : `exec-${id}-${item.id}`,
      blockedBy: [],
      reason: null,
      attempt: from === null ? 0 : attempt,
      maxAttempts: item.id === 'api' ? 3 : 1,
      nextRetryAt: null,
      startedAt: from === null ? null : startedAt + from,
      endedAt: to === null ? null : startedAt + to,
      tolerated: false,
      overridden: false,
      updatedAt: startedAt + (to ?? 0),
    };
  });
  return {
    id,
    workspaceId: DAG_WS,
    operation: 'start',
    status,
    startedAt,
    finishedAt: startedAt + finishedAfter,
    scope: null,
    resumeOf: null,
    summary: {
      total: members.length,
      waiting: 0,
      active: 0,
      succeeded: members.filter((m) => m.state === 'succeeded').length,
      failed: members.filter((m) => m.state === 'failed').length,
      tolerated: 0,
      blocked: 0,
      skipped: 0,
      stopped: 0,
    },
    failurePolicy: 'continue',
    maxConcurrency: null,
    graphRevision: 1,
    members,
  };
}

/** Run A (older, succeeded) and run B (newer: api slower, web failed). Newest first. */
function timelineApi(): DagActionApi {
  const seed = smallGraph();
  const api = new DagActionApi(seed.projects);
  api.seedWorkspace(DAG_WS, 'dag-demo', seed.members, seed.dependencies, 'Workspace de thu.');
  const a = makeRun(
    api,
    'run-a',
    T0,
    {
      db: ['succeeded', 0, 4000],
      cache: ['succeeded', 0, 2000],
      worker: ['succeeded', 4000, 7000],
      api: ['succeeded', 5000, 9000, 2],
      web: ['succeeded', 9000, 12_000],
      alert: ['skipped', null, null],
    },
    'completed',
    12_000,
  );
  const b = makeRun(
    api,
    'run-b',
    T0 + 120_000,
    {
      db: ['succeeded', 0, 4100],
      cache: ['succeeded', 0, 2000],
      worker: ['succeeded', 4100, 7000],
      api: ['succeeded', 4100, 14_100],
      web: ['failed', 14_100, 15_100],
      alert: ['pending', null, null],
    },
    'failed',
    15_100,
  );
  api.workspace(DAG_WS).runs.unshift(b, a);
  return api;
}

async function openTab(page: Page, api: DagActionApi, tab: 'timeline' | 'compare') {
  await installWorkspaceMock(page, api, { realtime: false });
  await page.goto(`/workspaces/${DAG_WS}?tab=${tab}`);
  await expect(page.getByTestId(tab === 'timeline' ? 'tl-tab' : 'cmp-tab')).toBeVisible({
    timeout: 30_000,
  });
}

const bar = (page: Page, id: string) => page.getByTestId(`tl-bar-${id}`);

test.describe('timeline', () => {
  test('draws the bars of the newest run with state in words and a line style', async ({
    page,
  }) => {
    await openTab(page, timelineApi(), 'timeline');
    await expect(page.getByTestId('tl-run-select')).toHaveValue('run-b');
    for (const id of ['db', 'cache', 'worker', 'api', 'web'])
      await expect(bar(page, id)).toBeVisible();
    // `alert` never started: no bar, but it is in the table.
    await expect(bar(page, 'alert')).toHaveCount(0);
    await expect(page.getByTestId('tl-idle-alert')).toBeVisible();

    await expect(bar(page, 'web')).toHaveAttribute('data-state', 'failed');
    await expect(bar(page, 'web')).toHaveAttribute('data-line', 'hatched');
    await expect(bar(page, 'db')).toHaveAttribute('data-line', 'solid');
    await expect(bar(page, 'web')).toContainText('Thất bại');
    await expect(bar(page, 'web')).toHaveAccessibleName(/Thất bại.*từ \+14s đến 15s/);
  });

  test('marks the real critical path from the measured times', async ({ page }) => {
    await openTab(page, timelineApi(), 'timeline');
    // db released api (4.1s), api released web: cache and worker are off the path.
    for (const id of ['db', 'api', 'web'])
      await expect(bar(page, id)).toHaveAttribute('data-critical', 'true');
    for (const id of ['cache', 'worker'])
      await expect(bar(page, id)).not.toHaveAttribute('data-critical', 'true');
    const items = page.getByTestId('tl-critical').getByRole('listitem');
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toContainText('svc-db');
    await expect(items.nth(2)).toContainText('svc-web');
    await expect(page.getByTestId('tl-critical')).toContainText('Dài 15 s');
    await expect(page.getByTestId('tl-row-api')).toContainText('Có');
  });

  test('switches run and shows the attempts of a node inside its bar', async ({ page }) => {
    await openTab(page, timelineApi(), 'timeline');
    await expect(bar(page, 'api')).not.toContainText('lần 2/3');
    await page.getByTestId('tl-run-select').selectOption('run-a');
    await expect(bar(page, 'web')).toHaveAttribute('data-state', 'succeeded');
    await expect(bar(page, 'api')).toContainText('lần 2/3');
    await expect(bar(page, 'api')).toHaveAccessibleName(/lần thử 2\/3/);
    await expect(page.getByTestId('tl-table')).toContainText('lần 2/3');
  });

  test('opens the node detail panel from a bar and from the table', async ({ page }) => {
    await openTab(page, timelineApi(), 'timeline');
    const panel = page.getByRole('complementary', { name: 'Chi tiết node' });
    await expect(panel).toContainText('Chọn một node');
    await bar(page, 'api').click();
    await expect(panel).toContainText('svc-api');
    await expect(bar(page, 'api')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('tl-row-web').getByRole('button').click();
    await expect(panel).toContainText('svc-web');
  });

  test('moves with the arrow keys, selects with Enter and zooms with + / - / 0', async ({
    page,
  }) => {
    await openTab(page, timelineApi(), 'timeline');
    const first = page.locator('[data-testid^="tl-bar-"]').first();
    await first.focus();
    await page.keyboard.press('ArrowDown');
    const second = page.locator('[data-testid^="tl-bar-"]').nth(1);
    await expect(second).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(second).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('End');
    await expect(page.locator('[data-testid^="tl-bar-"]').last()).toBeFocused();

    await expect(page.getByTestId('tl-zoom-level')).toContainText('×1');
    await page.keyboard.press('+');
    await expect(page.getByTestId('tl-zoom-level')).toContainText('×1.5');
    await page.keyboard.press('+');
    await expect(page.getByTestId('tl-zoom-level')).toContainText('×2.3');
    await page.keyboard.press('-');
    await page.keyboard.press('0');
    await expect(page.getByTestId('tl-zoom-level')).toContainText('×1');
    await expect(page.getByTestId('tl-zoom-fit')).toBeDisabled();
  });

  test('zoom widens the track so the chart scrolls sideways', async ({ page }) => {
    await openTab(page, timelineApi(), 'timeline');
    const scroll = page.getByTestId('tl-scroll');
    const fits = await scroll.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(fits).toBe(true);
    await page.getByTestId('tl-zoom-in').click();
    await page.getByTestId('tl-zoom-in').click();
    await page.getByTestId('tl-zoom-in').click();
    await expect
      .poll(() => scroll.evaluate((el) => el.scrollWidth > el.clientWidth + 20))
      .toBe(true);
  });

  test('shows a hint on hover that Escape dismisses', async ({ page }) => {
    await openTab(page, timelineApi(), 'timeline');
    await bar(page, 'api').hover();
    await expect(page.getByTestId('tl-tip')).toContainText('svc-api');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tl-tip')).toHaveCount(0);
  });

  test('a workspace without runs says so', async ({ page }) => {
    const seed = smallGraph();
    const api = new DagActionApi(seed.projects);
    api.seedWorkspace(DAG_WS, 'dag-demo', seed.members, seed.dependencies, 'Workspace de thu.');
    await installWorkspaceMock(page, api, { realtime: false });
    await page.goto(`/workspaces/${DAG_WS}?tab=timeline`);
    await expect(page.getByTestId('tl-empty')).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('compare', () => {
  test('compares the newest run with the one before it', async ({ page }) => {
    await openTab(page, timelineApi(), 'compare');
    await expect(page.getByTestId('cmp-run-b')).toHaveValue('run-b');
    await expect(page.getByTestId('cmp-run-a')).toHaveValue('run-a');
    await expect(page.getByTestId('cmp-verdict')).toContainText('B chậm hơn A 3.1 s');
    await expect(page.getByTestId('cmp-summary')).toContainText('Tổng thời gian: A 12 s, B 15 s');

    await expect(page.getByTestId('cmp-change-api')).toContainText('Chậm hơn');
    await expect(page.getByTestId('cmp-change-web')).toContainText(
      'Đổi trạng thái: Đã hoàn tất → Thất bại',
    );
    await expect(page.getByTestId('cmp-change-db')).toContainText('Không đổi');
    await expect(page.getByTestId('cmp-counts')).toContainText('Đổi trạng thái: 2');
    // Worst news first: the state change is above the slowdown, the unchanged node last.
    const order = await page
      .locator('[data-testid^="cmp-row-"]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-testid')));
    expect(order.indexOf('cmp-row-web')).toBeLessThan(order.indexOf('cmp-row-api'));
    expect(order.indexOf('cmp-row-api')).toBeLessThan(order.indexOf('cmp-row-db'));
  });

  test('swaps the runs, filters to what differs and refuses the same run twice', async ({
    page,
  }) => {
    await openTab(page, timelineApi(), 'compare');
    await page.getByTestId('cmp-swap').click();
    await expect(page.getByTestId('cmp-run-a')).toHaveValue('run-b');
    await expect(page.getByTestId('cmp-verdict')).toContainText('B nhanh hơn A');
    await expect(page.getByTestId('cmp-change-api')).toContainText('Nhanh hơn');

    await page.getByTestId('cmp-only-diff').check();
    await expect(page.getByTestId('cmp-row-db')).toHaveCount(0);
    await expect(page.getByTestId('cmp-row-api')).toBeVisible();

    // The two selects never offer the same run in both (the other box's run is disabled).
    await expect(page.getByTestId('cmp-run-a').locator('option[value="run-a"]')).toBeDisabled();
  });

  test('needs two runs', async ({ page }) => {
    const api = timelineApi();
    api.workspace(DAG_WS).runs.pop();
    await installWorkspaceMock(page, api, { realtime: false });
    await page.goto(`/workspaces/${DAG_WS}?tab=compare`);
    await expect(page.getByTestId('cmp-empty')).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('timeline and compare accessibility', () => {
  for (const colorScheme of ['dark', 'light'] as const) {
    test(`${colorScheme}: no serious axe violations`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      const api = timelineApi();
      await openTab(page, api, 'timeline');
      await bar(page, 'api').click();
      await expect(page.getByRole('complementary', { name: 'Chi tiết node' })).toContainText(
        'svc-api',
      );
      await expectNoSeriousAxeViolations(page, `timeline ${colorScheme}`);
      await page.getByRole('tab', { name: 'So sánh' }).click();
      await expect(page.getByTestId('cmp-table')).toBeVisible();
      await expectNoSeriousAxeViolations(page, `compare ${colorScheme}`);
    });
  }

  test('forced colors and reduced motion keep every bar readable', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
    await openTab(page, timelineApi(), 'timeline');
    await expect(bar(page, 'web')).toBeVisible();
    await expect(bar(page, 'web')).toContainText('Thất bại');
    const animation = await bar(page, 'db').evaluate((el) => getComputedStyle(el).animationName);
    expect(animation).toBe('none');
  });

  test('is usable at 390px: no page overflow, chart and table reachable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openTab(page, timelineApi(), 'timeline');
    await expect(bar(page, 'api')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'timeline 390');
    await page.getByTestId('tl-table').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('tl-row-api')).toBeVisible();
    await page.getByTestId('tl-row-api').getByRole('button').click();
    await expect(page.getByRole('complementary', { name: 'Chi tiết node' })).toContainText(
      'svc-api',
    );
    await page.getByRole('tab', { name: 'So sánh' }).click();
    await expect(page.getByTestId('cmp-table')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'compare 390');
  });
});
