import { expect, test as base, type Page } from '@playwright/test';
import {
  installLayoutMock,
  LayoutApi,
  layoutRoutes,
  measureLayout,
  presetBottomPanel,
} from './layout-support';

// ---------------------------------------------------------------------------
// LR-1/LR-2 acceptance (docs/design/10-layout-redesign.md §G, AC-1/AC-2): the shell is exactly as tall
// as the window, the page body is the only vertical scroll area, and the bottom panel is always
// inside the window. Mocked API only (see layout-support.ts); the Playwright config starts the
// real server too, but nothing here reads it.
// ---------------------------------------------------------------------------

const test = base;
test.describe.configure({ timeout: 180_000 });

// 1024x768 and 1280x720 dock the bottom panel; 768 and 390 use the Drawer.
const viewports = [
  { name: '1280', width: 1280, height: 720 },
  { name: '1024', width: 1024, height: 768 },
  { name: '768', width: 768, height: 1024 },
  { name: '390', width: 390, height: 844 },
] as const;

async function settle(page: Page) {
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  // Lists and charts finish their first render, then a resize reflows them.
  await page.waitForTimeout(500);
}

/** Scroll areas inside the page body that overflow while an ancestor inside it overflows too. */
async function nestedScrollers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const body = document.getElementById('main-content');
    if (!body) return ['missing #main-content'];
    const overflowing = (element: Element) => {
      const style = getComputedStyle(element);
      return (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        element.scrollHeight > element.clientHeight + 1
      );
    };
    const found: string[] = [];
    for (const element of body.querySelectorAll('*')) {
      if (!overflowing(element)) continue;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (parent !== body && !body.contains(parent)) break;
        if (overflowing(parent)) {
          found.push(
            `${parent.className || parent.tagName} > ${element.className || element.tagName}`,
          );
          break;
        }
        if (parent === body) break;
      }
    }
    return found;
  });
}

for (const panel of ['closed', 'open'] as const) {
  test.describe(`no page scroll · bottom panel ${panel}`, () => {
    for (const route of layoutRoutes) {
      test(`${route.key}`, async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 720 });
        await presetBottomPanel(page, panel === 'open');
        await installLayoutMock(page, new LayoutApi());
        await page.goto(route.path);
        await settle(page);

        // One title per page: the top bar no longer repeats it (docs/10 §B3).
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        await expect(page.locator('.dwp-header-route')).toHaveCount(0);

        for (const viewport of viewports) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.waitForTimeout(250);
          const label = `${route.key} @${viewport.name} panel ${panel}`;
          const metrics = await measureLayout(page);

          // AC-1: the document never scrolls, in either direction.
          expect(metrics.scrollHeight, `page scrolls: ${label}`).toBeLessThanOrEqual(
            metrics.innerHeight,
          );
          expect(metrics.scrollWidth, `page overflows sideways: ${label}`).toBeLessThanOrEqual(
            metrics.innerWidth,
          );

          // The page body (the only scroll area) and the status bar are inside the window.
          expect(metrics.content, label).not.toBeNull();
          expect(metrics.content?.bottom ?? Infinity, label).toBeLessThanOrEqual(
            metrics.innerHeight,
          );
          expect(metrics.content?.height ?? 0, label).toBeGreaterThan(0);
          const statusBar = await page.locator('.dwp-statusbar').boundingBox();
          expect(statusBar, label).not.toBeNull();
          expect((statusBar?.y ?? 0) + (statusBar?.height ?? 0), label).toBeLessThanOrEqual(
            metrics.innerHeight + 1,
          );

          // AC-2: the docked bottom panel is inside the window, between the page and the status bar.
          if (panel === 'open' && viewport.width > 768) {
            expect(metrics.panel, `bottom panel missing: ${label}`).not.toBeNull();
            expect(metrics.panel?.bottom ?? Infinity, label).toBeLessThanOrEqual(
              (statusBar?.y ?? 0) + 1,
            );
            expect(metrics.panel?.top ?? 0, label).toBeGreaterThanOrEqual(
              (metrics.content?.bottom ?? 0) - 1,
            );
          }

          // AC-2 (LR-2): at 1280x720 the default panel (30% of the column) leaves the page body
          // at least 400px, and 1280x720 is where the old fixed 280px left only 340. A page whose
          // tools row (Tray, 37px) is open by default is measured against 360px (docs/10 AC-2).
          if (panel === 'open' && viewport.name === '1280') {
            const trayOpen = (await page.locator('.dwp-tray[data-open="true"]').count()) > 0;
            expect(
              metrics.content?.height ?? 0,
              `page body too short: ${label}${trayOpen ? ' (tools row open)' : ''}`,
            ).toBeGreaterThanOrEqual(trayOpen ? 360 : 400);
            expect(metrics.panel?.bottom ?? Infinity, label).toBeLessThanOrEqual(696 + 1);
          }
        }

        // One vertical scroll area per region.
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.waitForTimeout(250);
        const nested = await nestedScrollers(page);
        test.info().annotations.push({ type: 'nested-scrollers', description: nested.join(' | ') });
        expect(nested, `nested vertical scrollers on ${route.key}`).toEqual([]);
      });
    }
  });
}

test.describe('bottom panel v2 (AC-2): body height budget', () => {
  test('dragged to its largest size the page keeps 320px of body (1280x720 and 1024x600)', async ({
    page,
  }) => {
    await presetBottomPanel(page, true);
    await installLayoutMock(page, new LayoutApi());
    for (const size of [
      { width: 1280, height: 720 },
      { width: 1024, height: 600 },
    ]) {
      await page.setViewportSize(size);
      await page.goto('/projects');
      await settle(page);
      // A tools row that is open by default (Projects) takes 37px of the body: the budget of 320px
      // is for the page without it, so close it first (Ctrl+Shift+L, as a user would).
      if ((await page.locator('.dwp-tray[data-open="true"]').count()) > 0) {
        await page.keyboard.press('Control+Shift+L');
        await expect(page.locator('.dwp-tray')).toHaveAttribute('data-open', 'false');
      }
      const handle = page.getByRole('separator', { name: /chiều cao/ });
      await handle.focus();
      await page.keyboard.press('End');
      await page.waitForTimeout(200);
      const label = `${size.width}x${size.height}`;
      const metrics = await measureLayout(page);
      expect(
        metrics.content?.height ?? 0,
        `page body at max panel ${label}`,
      ).toBeGreaterThanOrEqual(320);
      expect(metrics.scrollHeight, label).toBeLessThanOrEqual(metrics.innerHeight);
      expect(metrics.panel?.bottom ?? Infinity, label).toBeLessThanOrEqual(size.height - 24 + 1);
    }
  });

  test('maximized: the panel fills the column, the page is hidden, nothing scrolls the document', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await presetBottomPanel(page, true);
    await installLayoutMock(page, new LayoutApi());
    await page.goto('/projects');
    await settle(page);
    await page.getByRole('button', { name: 'Phóng to bảng công cụ' }).click();
    await page.waitForTimeout(200);
    const metrics = await measureLayout(page);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.innerHeight);
    const column = await page.locator('.dwp-content-column').boundingBox();
    expect(Math.abs((metrics.panel?.height ?? 0) - (column?.height ?? 0))).toBeLessThanOrEqual(1);
    expect(metrics.panel?.bottom ?? Infinity).toBeLessThanOrEqual(696 + 1);
    await expect(page.locator('.dwp-page')).toBeHidden();
  });
});

test.describe('page body is the scroll area', () => {
  test('a long list scrolls inside its own region while the bars, the pager and the bottom panel stay put', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await presetBottomPanel(page, true);
    await installLayoutMock(page, new LayoutApi());
    await page.goto('/projects');
    await settle(page);

    // Projects is a workbench page (LR-4): the body does not scroll, the list region does.
    const region = page.locator('.dwp-region-scroll');
    const scrolls = () =>
      page.evaluate(() => {
        const node =
          document.querySelector('.dwp-lv .ant-table-tbody-virtual-holder') ??
          document.querySelector('.dwp-region-scroll');
        return node
          ? { top: node.scrollTop, height: node.scrollHeight, client: node.clientHeight }
          : null;
      });
    await expect(region).toBeVisible();
    const before = await measureLayout(page);
    const start = await scrolls();
    expect(start!.height).toBeGreaterThan(start!.client + 200);
    const topbarBefore = await page.locator('.dwp-topbar').boundingBox();
    const panelBefore = before.panel;
    const pagerBefore = await page.locator('.dwp-region > .dwp-lv-pager').boundingBox();

    await page.evaluate(() => {
      const node =
        document.querySelector('.dwp-lv .ant-table-tbody-virtual-holder') ??
        document.querySelector('.dwp-region-scroll');
      if (node) node.scrollTop = node.scrollHeight;
    });
    await page.waitForTimeout(200);

    const after = await measureLayout(page);
    expect(after.scrollHeight).toBeLessThanOrEqual(after.innerHeight);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect((await scrolls())!.top).toBeGreaterThan(0);
    // The page body itself does not scroll.
    expect(
      await page.evaluate(() => document.getElementById('main-content')?.scrollTop ?? -1),
    ).toBe(0);
    expect(await page.locator('.dwp-topbar').boundingBox()).toEqual(topbarBefore);
    expect(await page.locator('.dwp-region > .dwp-lv-pager').boundingBox()).toEqual(pagerBefore);
    expect(after.panel).toEqual(panelBefore);
    await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeInViewport();
  });

  test('moving to another route returns the body to the top', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installLayoutMock(page, new LayoutApi());
    await page.goto('/projects');
    await settle(page);
    await page.evaluate(() => {
      const body = document.getElementById('main-content');
      if (body) body.scrollTop = 400;
    });
    await page.getByRole('menuitem', { name: 'Ports' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Ports' })).toBeVisible();
    expect(
      await page.evaluate(() => document.getElementById('main-content')?.scrollTop ?? -1),
    ).toBe(0);
  });

  test('the skip link lands on the scroll area of a flow page and the description is a hint, not a line', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installLayoutMock(page, new LayoutApi());
    await page.goto('/environments');
    await settle(page);
    await expect(page.locator('#main-content')).toHaveAttribute('tabindex', '-1');
    expect(
      await page.evaluate(
        () => getComputedStyle(document.getElementById('main-content') as Element).overflowY,
      ),
    ).toBe('auto');
    await expect(page.getByRole('button', { name: 'Mô tả trang' })).toBeVisible();
    const bar = await page.locator('.dwp-page-bar').boundingBox();
    expect(Math.round(bar?.height ?? 0)).toBe(36);
  });

  test('the Design System gallery scrolls in the body too', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installLayoutMock(page, new LayoutApi());
    await page.goto('/_ds');
    await expect(page.getByRole('heading', { level: 1, name: 'Design System' })).toBeVisible();
    await page.waitForTimeout(500);
    const metrics = await measureLayout(page);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.innerHeight);
    expect(metrics.content?.scrollHeight ?? 0).toBeGreaterThan(metrics.content?.clientHeight ?? 0);
    // The layout examples are part of the gallery and the windowed list really windows.
    await page.getByRole('heading', { name: 'Khung trang và bố cục' }).scrollIntoViewIfNeeded();
    const rows = page.locator('[aria-label="Danh sách ảo hóa"] [role="row"]');
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeLessThan(40);
    await expect(page.getByRole('status').filter({ hasText: '10.000 hàng' })).toBeVisible();
  });
});
