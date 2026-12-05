import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
} from './support';
import {
  DAG_WS,
  dagApi,
  dagEditApi,
  emptyGraph,
  node,
  openCanvas,
  openEditor,
  pickMode,
  seedRun,
  smallGraph,
  wideGraph,
} from './workspace-dag-support';
import { installWorkspaceMock } from './workspaces-workflows-support';

// Workspace DAG, finishing pass (FB-D6): the canvas as the default tab, the DWP_WORKSPACE_DAG switch,
// run actions explained while editing, a narrowing window while editing, fit view margins, drag from
// the palette, the Config tab, and an axe / overflow matrix over the three modes. Mocked API.
// Set DWP_SHOTS_DIR to also write small jpg screenshots for the UX report.

test.describe.configure({ timeout: 120_000 });

const stage = (page: Page) => page.getByTestId('dag-stage');

async function shot(page: Page, name: string) {
  const dir = process.env.DWP_SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(dir, `${name}.jpg`), type: 'jpeg', quality: 55 });
}

async function open(page: Page, api: ReturnType<typeof dagApi>, path: string) {
  await installWorkspaceMock(page, api, { realtime: true });
  await page.goto(path);
}

/** Gap in px between the stage edge and the nearest card or handle after the fit. */
async function fitMargin(page: Page): Promise<number> {
  return page.evaluate(() => {
    const frame = document.querySelector('.react-flow')?.getBoundingClientRect();
    if (!frame) return -1;
    const boxes = [...document.querySelectorAll('.dwp-dag-node, .react-flow__handle')].map(
      (element) => element.getBoundingClientRect(),
    );
    return Math.min(
      ...boxes.flatMap((box) => [
        box.left - frame.left,
        frame.right - box.right,
        box.top - frame.top,
        frame.bottom - box.bottom,
      ]),
    );
  });
}

test.describe('workspace canvas, finishing pass (mocked API)', () => {
  test('opens on the canvas from 768 px and on the list below, whatever was seen before', async ({
    page,
  }) => {
    const api = dagApi(smallGraph());
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, api, `/workspaces/${DAG_WS}`);
    await expect(stage(page)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('tab', { name: 'Canvas' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await shot(page, 'canvas-default-1280');

    // The choice of a person wins: the list stays the list on the next visit.
    await page.getByRole('tab', { name: 'Danh sách' }).click();
    await page.goto(`/workspaces/${DAG_WS}`);
    await expect(page.getByRole('tab', { name: 'Danh sách' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(stage(page)).toHaveCount(0);

    // A narrow screen with nothing remembered opens the list.
    const narrow = await page.context().newPage();
    await narrow.setViewportSize({ width: 390, height: 844 });
    await installWorkspaceMock(narrow, api, { realtime: true });
    await narrow.goto(`/workspaces/${DAG_WS}`);
    await expect(narrow.getByRole('tab', { name: 'Danh sách' })).toHaveAttribute(
      'aria-selected',
      'true',
      { timeout: 30_000 },
    );
    await expect(narrow.getByTestId('dag-stage')).toHaveCount(0);
    await shot(narrow, 'list-default-390');
    await narrow.close();
  });

  test('DWP_WORKSPACE_DAG=0 removes the Canvas tab and leaves the list as the whole graph UI', async ({
    page,
  }) => {
    const api = dagApi(smallGraph());
    await installWorkspaceMock(page, api, { realtime: true });
    await page.route('**/api/v1/health', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: { status: 'ok', bootId: 'mock', features: [], flags: { workspaceDag: false } },
        }),
      }),
    );
    await page.goto(`/workspaces/${DAG_WS}?tab=canvas`);
    await expect(page.getByRole('heading', { name: 'dag-demo' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('tab', { name: 'Canvas' })).toHaveCount(0);
    await expect(stage(page)).toHaveCount(0);
    // The members and the dependencies are still there, as the list view.
    await expect(page.getByText('svc-api').first()).toBeVisible();
  });

  test('while editing, the run menu and R say they belong to the Run mode', async ({ page }) => {
    const api = dagEditApi(smallGraph());
    await openEditor(page, api, { realtime: false });
    await expect(page.getByTestId('dag-edit-runonly')).toHaveCount(0);

    await node(page, 'api').click({ button: 'right' });
    await expect(page.getByTestId('dag-edit-runonly')).toContainText('chế độ Chạy');
    await expect(page.getByTestId('dag-menu')).toHaveCount(0);

    // The same by keyboard, after the note went away.
    await page.getByTestId('dag-edit-runonly').waitFor({ state: 'hidden', timeout: 15_000 });
    await node(page, 'db').click();
    await stage(page).focus();
    await page.keyboard.press('r');
    await expect(page.getByTestId('dag-edit-runonly')).toBeVisible();
    await expect(page.locator('.react-flow__node').first()).toBeVisible();
  });

  test('a window that gets narrow leaves the Edit mode when nothing is unsaved', async ({
    page,
  }) => {
    const api = dagEditApi(smallGraph());
    await page.setViewportSize({ width: 1280, height: 800 });
    await openEditor(page, api, { realtime: false });
    await page.setViewportSize({ width: 700, height: 800 });
    await expect(page.getByTestId('dag-edit-toolbar')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId('dag-mode-locked')).toBeVisible();
    await expect(
      page.getByTestId('dag-mode').locator('.ant-segmented-item-selected'),
    ).toContainText(/Chạy/);
  });

  test('a window that gets narrow keeps unsaved changes and says so', async ({ page }) => {
    const api = dagEditApi(emptyGraph(['a', 'b']));
    await page.setViewportSize({ width: 1280, height: 800 });
    await openCanvas(page, api, { realtime: false, stage: false });
    await pickMode(page, /^(Sửa|Edit)$/);
    await page.getByTestId('dag-palette-project').click();
    await page.locator('.ant-select-dropdown:visible').getByTitle('svc-a', { exact: true }).click();
    await page.getByTestId('dag-palette-add').click();
    await expect(page.locator('.react-flow__node')).toHaveCount(1);

    await page.setViewportSize({ width: 700, height: 800 });
    await expect(page.getByTestId('dag-edit-narrow')).toBeVisible({ timeout: 10_000 });
    // Still in the Edit mode, the draft is intact, and it can still be saved or discarded.
    await expect(page.getByTestId('dag-edit-toolbar')).toBeVisible();
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await expect(page.getByTestId('dag-edit-save')).toBeEnabled();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId('dag-edit-narrow')).toHaveCount(0);
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await page.getByTestId('dag-edit-save').click();
    expect(api.puts).toHaveLength(1);
  });

  for (const width of [1280, 1000, 390]) {
    test(`fit view leaves a margin around the cards and their handles at ${width}px`, async ({
      page,
    }) => {
      const api = dagApi(smallGraph());
      await page.setViewportSize({ width, height: 800 });
      await openCanvas(page, api, { realtime: false });
      await node(page, 'api').click();
      await page.getByRole('button', { name: 'Vừa khung' }).click();
      await page.waitForTimeout(500);
      // 10 % of the canvas on each side (React Flow 13 reads a bare number as pixels).
      expect(await fitMargin(page)).toBeGreaterThanOrEqual(12);
    });
  }

  test('a chip dragged from the palette adds the member where it is dropped', async ({ page }) => {
    const api = dagEditApi(emptyGraph(['a', 'b']));
    await page.setViewportSize({ width: 1280, height: 800 });
    await openCanvas(page, api, { realtime: false, stage: false });
    await pickMode(page, /^(Sửa|Edit)$/);
    // Nothing to drag until a project is chosen.
    await expect(page.getByTestId('dag-palette-chip')).toHaveAttribute('data-disabled', 'true');
    // React Flow fits the view once, when the first card shows up: start from one card.
    await page.getByTestId('dag-palette-project').click();
    await page.locator('.ant-select-dropdown:visible').getByTitle('svc-a', { exact: true }).click();
    await page.getByTestId('dag-palette-add').click();
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await page.getByTestId('dag-palette-project').click();
    await page.locator('.ant-select-dropdown:visible').getByTitle('svc-b', { exact: true }).click();
    await expect(page.getByTestId('dag-palette-chip')).not.toHaveAttribute('data-disabled');

    const frame = (await stage(page).boundingBox())!;
    const target = { x: 260, y: 180 };
    // A synthetic drag: Playwright's mouse emulation of HTML5 drag-and-drop does not deliver the
    // drop reliably, while the handlers only need the events and one shared DataTransfer.
    const transfer = await page.evaluateHandle(() => new DataTransfer());
    const at = { clientX: frame.x + target.x, clientY: frame.y + target.y };
    await page
      .getByTestId('dag-palette-chip')
      .dispatchEvent('dragstart', { dataTransfer: transfer });
    const pane = page.locator('.react-flow__pane');
    await pane.dispatchEvent('dragover', { dataTransfer: transfer, ...at });
    await pane.dispatchEvent('drop', { dataTransfer: transfer, ...at });
    const added = page.locator('.dwp-dag-node').filter({ hasText: 'svc-b' });
    await expect(added).toHaveCount(1);
    const box = (await added.boundingBox())!;
    // The card is centred on the pointer (snapped to the 8 px grid, so a few px of slack).
    expect(Math.abs(box.x + box.width / 2 - (frame.x + target.x))).toBeLessThan(24);
    expect(Math.abs(box.y + box.height / 2 - (frame.y + target.y))).toBeLessThan(24);
    await expect(page.getByTestId('dag-edit-status')).toHaveAttribute('data-dirty', 'true');
  });

  test('the Config tab shows the node settings and opens the node in the Edit mode', async ({
    page,
  }) => {
    const api = dagEditApi(smallGraph());
    api.workspace(DAG_WS).members.find((m) => m.id === 'api')!.retry = {
      maxAttempts: 3,
      backoff: { kind: 'exponential', delayMs: 2000 },
    };
    await openCanvas(page, api, { realtime: false });
    await node(page, 'api').click();
    const panel = page.getByTestId('dag-detail');
    await panel.getByRole('tab', { name: 'Cấu hình' }).click();
    const config = panel.getByTestId('dag-detail-config');
    await expect(config).toContainText('3');
    await expect(config).toContainText('Chỉ đọc');
    await shot(page, 'detail-config-1280');

    await config.getByTestId('dag-detail-edit-node').click();
    await expect(page.getByTestId('dag-edit-toolbar')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('dag-edit-panel')).toContainText('svc-api', {
      timeout: 10_000,
    });
  });

  test('"Edit this node" is off while a run is active, with the reason next to it', async ({
    page,
  }) => {
    const api = dagEditApi(smallGraph());
    seedRun(api, { db: 'running' });
    await openCanvas(page, api, { realtime: true });
    await node(page, 'api').click();
    const panel = page.getByTestId('dag-detail');
    await panel.getByRole('tab', { name: 'Cấu hình' }).click();
    const edit = panel.getByTestId('dag-detail-edit-node');
    await expect(edit).toBeDisabled();
    await expect(panel).toContainText('chạy');
  });
});

test.describe('workspace canvas, opening the tab with 200 nodes (mocked API)', () => {
  test('from the click on the Canvas tab to the first drawn card', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    const api = dagApi(wideGraph(10, 20));
    await open(page, api, `/workspaces/${DAG_WS}?tab=list`);
    const tab = page.getByRole('tab', { name: 'Canvas' });
    await expect(tab).toBeVisible({ timeout: 30_000 });
    // The chunk of the canvas is fetched by the first visit of the tab: that is part of the cost.
    const took = await page.evaluate(async () => {
      const started = performance.now();
      const canvasTab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
        (element) => element.textContent?.trim() === 'Canvas',
      );
      canvasTab?.click();
      await new Promise<void>((resolve) => {
        const check = () =>
          document.querySelector('.react-flow__node') ? resolve() : requestAnimationFrame(check);
        check();
      });
      return Math.round(performance.now() - started);
    });
    console.log(`DAG200TAB tabToFirstCard=${took}ms`);
    // Only a collapse is guarded here (the number depends on the machine, see docs/ux-reviews).
    expect(took).toBeLessThan(20_000);
    await expect(page.locator('.react-flow__node').first()).toBeVisible();
  });
});

test.describe('workspace canvas, system preferences (mocked API)', () => {
  test('forced colors: cards and edges are drawn in system colors; the selection is an outline', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await page.setViewportSize({ width: 1280, height: 800 });
    const api = dagApi(smallGraph());
    seedRun(api, { db: 'succeeded', cache: 'succeeded', api: 'failed' });
    await openCanvas(page, api, { realtime: false });
    await node(page, 'api').click();
    const style = await page.evaluate(() => {
      const card = document.querySelector('.dwp-dag-node[data-selected="true"]');
      const edge = document.querySelector('.dwp-dag-edge .react-flow__edge-path');
      if (!card || !edge) return null;
      const cs = getComputedStyle(card);
      return {
        border: cs.borderTopWidth,
        borderStyle: cs.borderTopStyle,
        outline: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        stroke: getComputedStyle(edge).stroke,
      };
    });
    expect(style).not.toBeNull();
    expect(style!.borderStyle).not.toBe('none');
    expect(parseFloat(style!.border)).toBeGreaterThan(0);
    expect(style!.outline).not.toBe('none');
    expect(parseFloat(style!.outlineWidth)).toBeGreaterThan(0);
    // A system color is resolved to rgb(): never "none" (an edge that vanishes).
    expect(style!.stroke).toMatch(/^rgb/);
    await expectNoHorizontalOverflow(page, 'forced colors');
    await shot(page, 'forced-colors-1280');
  });

  test('reduced motion: the state change is immediate, with no running animation on the cards', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 800 });
    const api = dagApi(smallGraph());
    seedRun(api, { db: 'succeeded', cache: 'running', api: 'running' });
    await openCanvas(page, api, { realtime: false });
    const animated = await page.evaluate(
      () =>
        document
          .getAnimations()
          .filter((animation) => animation.effect instanceof KeyframeEffect)
          .filter((animation) => {
            const target = (animation.effect as KeyframeEffect).target as Element | null;
            return !!target?.closest('.dwp-dag');
          })
          .filter((animation) => animation.playState === 'running').length,
    );
    expect(animated).toBe(0);
  });
});

/** Axe must not read a colour halfway through a 0.2 s fade of a status tag. */
const still = (page: Page) =>
  page.addStyleTag({
    content: '*, *::before, *::after { transition: none !important; animation: none !important; }',
  });

for (const colorScheme of ['dark', 'light'] as const) {
  for (const width of [1280, 390]) {
    test(`matrix ${colorScheme} ${width}px: view, detail and edit have no serious axe violations or overflow`, async ({
      page,
    }) => {
      test.setTimeout(180_000);
      const errors = captureRuntimeErrors(page);
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      const api = dagEditApi(smallGraph());
      seedRun(api, { db: 'succeeded', cache: 'succeeded', api: 'running' });
      await openCanvas(page, api, { realtime: true });
      await still(page);

      await expectNoSeriousAxeViolations(page, `view ${colorScheme} ${width}`);
      await expectNoHorizontalOverflow(page, `view ${colorScheme} ${width}`);
      await shot(page, `view-${colorScheme}-${width}`);

      await node(page, 'api').click();
      await expect(page.getByTestId('dag-detail')).toContainText('svc-api');
      await expectNoSeriousAxeViolations(page, `detail ${colorScheme} ${width}`);
      await expectNoHorizontalOverflow(page, `detail ${colorScheme} ${width}`);
      await shot(page, `detail-${colorScheme}-${width}`);

      if (width === 390) {
        // Too narrow to edit: the switch says why instead of failing.
        await expect(page.getByTestId('dag-mode-locked')).toBeVisible();
      } else {
        // The edit mode is locked while the run is active; end the run first.
        api.workspace(DAG_WS).runs[0]!.status = 'completed';
        await page.reload();
        await expect(stage(page)).toBeVisible({ timeout: 30_000 });
        await still(page);
        await pickMode(page, /^(Sửa|Edit)$/);
        await expect(page.getByTestId('dag-edit-toolbar')).toBeVisible({ timeout: 30_000 });
        await node(page, 'api').click();
        await expectNoSeriousAxeViolations(page, `edit ${colorScheme} ${width}`);
        await expectNoHorizontalOverflow(page, `edit ${colorScheme} ${width}`);
        await shot(page, `edit-${colorScheme}-${width}`);
      }
      expect(errors).toEqual([]);
    });
  }
}
