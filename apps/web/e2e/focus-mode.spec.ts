import { expect as baseExpect, test, type Page } from '@playwright/test';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
} from './support';
import { installLayoutMock, LayoutApi, measureLayout } from './layout-support';

// ---------------------------------------------------------------------------
// LR-3 (docs/design/10-layout-redesign.md §B5, AC-9): Focus hides the chrome by CSS only, Fullscreen
// is the browser's Fullscreen API on documentElement. Mocked API (LayoutApi), including the
// scripted terminal socket; the real Fullscreen API is replaced by a recording fake because a
// headless browser may refuse it.
// ---------------------------------------------------------------------------

const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 180_000 });

const PANEL_KEY = 'dwp.bottomPanel.v2';
const VIEW_KEY = 'dwp.view.v1';

const chromeSelectors = ['.dwp-topbar', '.dwp-sider', '.dwp-statusbar', '.dwp-bottom-panel'];

async function presetPanel(page: Page, panel: Record<string, unknown>) {
  await page.addInitScript(
    ([key, value]) => {
      try {
        if (!window.localStorage.getItem(key as string)) {
          window.localStorage.setItem(key as string, value as string);
        }
      } catch {
        // Defaults apply.
      }
    },
    [PANEL_KEY, JSON.stringify(panel)] as const,
  );
}

const dockedPanel = { open: true, tab: 'output', ratio: 0.3, maximized: false, autoFollow: true };

/** A Fullscreen API that records its calls and reports like a browser (or refuses). */
async function fakeFullscreen(page: Page, mode: 'works' | 'denied' | 'absent' = 'works') {
  await page.addInitScript((behaviour) => {
    const w = window as unknown as { __fs: string[] };
    w.__fs = [];
    if (behaviour === 'absent') {
      Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: false });
      return;
    }
    let current: Element | null = null;
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => current,
    });
    // On the prototype: init scripts run before <html> exists. `this` is what the app asked for.
    Element.prototype.requestFullscreen = async function (this: Element) {
      // Which element the app asked for: it must be <html> so portals stay inside.
      w.__fs.push(`request:${this.tagName}`);
      if (behaviour === 'denied') throw new TypeError('Permissions check failed');
      current = document.documentElement;
      document.dispatchEvent(new Event('fullscreenchange'));
    };
    document.exitFullscreen = async () => {
      w.__fs.push('exit');
      current = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    };
  }, mode);
}

const fullscreenCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __fs: string[] }).__fs);

async function boot(page: Page, path: string, size = { width: 1280, height: 720 }) {
  await page.setViewportSize(size);
  await installLayoutMock(page, new LayoutApi());
  await page.goto(path);
  await expect(page.getByRole('main')).toBeVisible();
  // Lists and charts finish their first render.
  await page.waitForTimeout(400);
}

const paletteInput = (page: Page) => page.getByRole('combobox', { name: 'Tìm màn hình hoặc lệnh' });
const pill = (page: Page) => page.locator('.dwp-view-pill');
const view = (page: Page) => page.locator('.dwp-app-layout');

async function expectChromeHidden(page: Page, hidden: boolean) {
  for (const selector of chromeSelectors) {
    const locator = page.locator(selector);
    if (hidden) {
      // Still in the DOM (nothing unmounts), only out of sight.
      await expect(locator.first(), selector).not.toBeVisible();
    } else if (selector !== '.dwp-bottom-panel') {
      await expect(locator.first(), selector).toBeVisible();
    }
  }
}

async function mainBox(page: Page) {
  const box = await page.locator('#main-content').boundingBox();
  if (!box) throw new Error('#main-content has no box');
  return box;
}

test.describe('Focus mode', () => {
  test('Ctrl+Shift+F hides the chrome and leaves the main content the whole window; Esc returns', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    await presetPanel(page, dockedPanel);
    await boot(page, '/');
    await expect(page.locator('.dwp-bottom-panel')).toBeVisible();
    const before = await mainBox(page);
    const panelBefore = await page.locator('.dwp-bottom-panel').boundingBox();
    const itemsBefore = await page.locator('#main-content *').count();

    await page.keyboard.press('Control+Shift+F');
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    await expectChromeHidden(page, true);
    await expect(pill(page)).toBeVisible();
    await expect(pill(page)).toContainText('Thoát Focus');

    // AC-9: the main area is at least 98% of the window, and bigger than before.
    const metrics = await measureLayout(page);
    const focused = await mainBox(page);
    expect(focused.height / metrics.innerHeight).toBeGreaterThanOrEqual(0.98);
    expect(focused.width / metrics.innerWidth).toBeGreaterThanOrEqual(0.98);
    expect(focused.height).toBeGreaterThan(before.height + 100);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.innerHeight);
    // Not unmounted: the list is still in the page, the page title is still the (hidden) h1.
    expect(await page.locator('#main-content *').count()).toBeGreaterThanOrEqual(itemsBefore - 5);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.locator('[role="status"][aria-live="polite"]').last()).toContainText(
      'Đã vào chế độ Focus',
    );

    // Leaving restores exactly what was there, and never touched the saved panel state.
    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
    await expectChromeHidden(page, false);
    await expect(page.locator('.dwp-bottom-panel')).toBeVisible();
    const after = await mainBox(page);
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(1);
    const panelAfter = await page.locator('.dwp-bottom-panel').boundingBox();
    expect(Math.abs((panelAfter?.height ?? 0) - (panelBefore?.height ?? 0))).toBeLessThanOrEqual(1);
    const saved = await page.evaluate((key) => window.localStorage.getItem(key), PANEL_KEY);
    expect(JSON.parse(saved ?? '{}')).toMatchObject({ open: true, maximized: false });
    expect(errors).toEqual([]);
  });

  test('a maximized bottom panel is restored as it was, and Focus shows the page', async ({
    page,
  }) => {
    await presetPanel(page, { ...dockedPanel, maximized: true });
    await boot(page, '/');
    await expect(page.locator('.dwp-content-column')).toHaveAttribute(
      'data-panel-state',
      'maximized',
    );
    await page.keyboard.press('Control+Shift+F');
    // One way to hide the page: Focus overrides maximize without writing to it.
    await expect(page.locator('.dwp-content-column')).not.toHaveAttribute(
      'data-panel-state',
      'maximized',
    );
    await expect(page.locator('#main-content')).toBeVisible();
    await page.keyboard.press('Control+Shift+F');
    await expect(page.locator('.dwp-content-column')).toHaveAttribute(
      'data-panel-state',
      'maximized',
    );
    const saved = await page.evaluate((key) => window.localStorage.getItem(key), PANEL_KEY);
    expect(JSON.parse(saved ?? '{}')).toMatchObject({ open: true, maximized: true });
  });

  test('buttons: PageBar button and floating pill (focus returns to the button)', async ({
    page,
  }) => {
    await boot(page, '/');
    const button = page.getByRole('button', { name: 'Chế độ Focus' });
    await button.click();
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    // Keyboard: the pill comes right after the skip link, so Shift+Tab from the content reaches
    // it, and Enter leaves.
    await page.keyboard.press('Shift+Tab');
    await expect(pill(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
    await expect(button).toBeFocused();

    await button.click();
    await pill(page).click();
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
  });

  test('command palette and the shortcut sheet list Focus and Fullscreen', async ({ page }) => {
    await fakeFullscreen(page);
    await boot(page, '/');
    await page.keyboard.press('Control+k');
    await paletteInput(page).fill('focus');
    await expect(page.getByText('Bật chế độ Focus')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(view(page)).toHaveAttribute('data-view', 'focus');

    // The palette still works in Focus (Ctrl+K), and Esc closes it without leaving Focus.
    await page.keyboard.press('Control+k');
    await expect(page.getByText('Thoát chế độ Focus')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Thoát chế độ Focus')).toHaveCount(0);
    await expect(view(page)).toHaveAttribute('data-view', 'focus');

    await page.keyboard.press('Shift+?');
    const dialog = page.getByRole('dialog', { name: 'Phím tắt' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Bật / thoát chế độ Focus');
    await expect(dialog).toContainText('Bật / thoát chế độ toàn màn hình');
    await expect(dialog.getByText('Enter', { exact: true })).toBeVisible();
    // Esc belongs to the dialog; Focus stays.
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
  });

  test('Esc stays with a text field', async ({ page }) => {
    await boot(page, '/');
    await page.keyboard.press('Control+Shift+F');
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    // Any text field of the page: add one that the page does not know about.
    await page.evaluate(() => {
      const field = document.createElement('input');
      field.id = 'probe-field';
      field.setAttribute('aria-label', 'probe');
      document.querySelector('#main-content')?.prepend(field);
      field.focus();
    });
    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    // The chord works from inside the field (it is not a typed character).
    await page.keyboard.press('Control+Shift+F');
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
  });

  test('Focus on a screen that does not remember it ends with a reload; the chord works at once', async ({
    page,
  }) => {
    await boot(page, '/');
    await page.keyboard.press('Control+Shift+F');
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    expect(await page.evaluate((key) => window.localStorage.getItem(key), VIEW_KEY)).toBeNull();
    await page.reload();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
  });
});

test.describe('Focus is remembered per screen', () => {
  test('Terminals and Repositories come back in Focus; other screens start normal', async ({
    page,
  }) => {
    await boot(page, '/terminals');
    await page.keyboard.press('Control+Shift+F');
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    await page.reload();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    await expectChromeHidden(page, true);

    // Moving to a screen that does not remember Focus shows its chrome again...
    await page.keyboard.press('Control+k');
    await paletteInput(page).fill('tổng quan');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/$/);
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
    await expect(page.locator('.dwp-sider')).toBeVisible();

    // ...and coming back to Terminals restores it.
    await page.keyboard.press('Control+k');
    await paletteInput(page).fill('terminals');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/terminals(\/|$)/);
    await expect(view(page)).toHaveAttribute('data-view', 'focus');

    // Turning it off is remembered as well.
    await page.keyboard.press('Control+Shift+F');
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
    await page.reload();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
  });

  test('Repositories remembers Focus too', async ({ page }) => {
    await boot(page, '/repositories');
    await page.keyboard.press('Control+Shift+F');
    await page.reload();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
  });
});

test.describe('Focus with a terminal', () => {
  test('the session survives hide/show and the terminal refits to its new container', async ({
    page,
  }) => {
    const api = new LayoutApi();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.route('**/api/v1/**', (route) => api.handle(route));
    await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => api.terminals.attachSocket(ws));
    await presetPanel(page, { ...dockedPanel, open: false });
    await page.goto('/terminals');
    const rows = page.locator('.dwp-terminal-host .xterm-rows').first();
    await expect(rows).toContainText('$');
    await expect.poll(() => api.terminals.resizes.length).toBeGreaterThan(0);

    const host = page.locator('.dwp-terminal-host').first();
    const normalWidth = (await host.boundingBox())?.width ?? 0;
    const normalSize = api.terminals.resizes.at(-1)!;
    const attaches = api.terminals.attaches.length;

    // Type something so the session has state of its own.
    await page.getByRole('textbox', { name: 'Nhập lệnh cho terminal' }).first().focus();
    await page.keyboard.type('echo giu-phien');
    await page.keyboard.press('Enter');
    await expect(rows).toContainText('giu-phien');

    // Focus straight from the terminal: Ctrl+Shift+F is no longer xterm's search (that moved to
    // Ctrl+Shift+S in LR-6), so the chord reaches the shell chrome and nothing reaches the shell.
    const typed = api.terminals.inputs.length;
    await page.keyboard.press('Control+Shift+F');
    expect(api.terminals.inputs.length).toBe(typed);
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    await expect
      .poll(async () => (await host.boundingBox())?.width ?? 0)
      .toBeGreaterThan(normalWidth + 100);
    // Refit: the PTY was told about the larger size.
    await expect
      .poll(() => api.terminals.resizes.at(-1)?.cols ?? 0, { timeout: 10_000 })
      .toBeGreaterThan(normalSize.cols);
    await expect(rows).toContainText('giu-phien');

    // Esc belongs to the shell while the cursor is in xterm: leave with the same chord.
    await page.keyboard.press('Control+Shift+F');
    expect(api.terminals.inputs.length).toBe(typed);
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
    await expect
      .poll(() => api.terminals.resizes.at(-1)?.cols ?? 0, { timeout: 10_000 })
      .toBe(normalSize.cols);
    await expect(rows).toContainText('giu-phien');
    expect(Math.abs(((await host.boundingBox())?.width ?? 0) - normalWidth)).toBeLessThanOrEqual(1);
    // Same pane, same socket subscription: nothing was re-attached.
    expect(api.terminals.attaches.length).toBe(attaches);
  });

  test('Esc inside the terminal belongs to the shell; the pill and the chord (outside it) leave', async ({
    page,
  }) => {
    const api = new LayoutApi();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.route('**/api/v1/**', (route) => api.handle(route));
    await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => api.terminals.attachSocket(ws));
    await page.addInitScript(
      ([key]) => window.localStorage.setItem(key as string, '{"focus":{"terminals":true}}'),
      [VIEW_KEY],
    );
    await page.goto('/terminals');
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    await expect(page.locator('.dwp-terminal-host .xterm-rows').first()).toContainText('$');

    const input = page.getByRole('textbox', { name: 'Nhập lệnh cho terminal' }).first();
    await input.focus();
    await page.keyboard.press('Escape');
    expect(api.terminals.inputs.at(-1)?.data).toBe('\u001b');
    await expect(view(page)).toHaveAttribute('data-view', 'focus');

    await pill(page).click();
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
  });
});

test.describe('Fullscreen', () => {
  test('calls requestFullscreen on the document element and follows fullscreenchange', async ({
    page,
  }) => {
    await fakeFullscreen(page);
    await presetPanel(page, dockedPanel);
    await boot(page, '/');
    await page.keyboard.press('Control+Shift+Enter');
    await expect(view(page)).toHaveAttribute('data-view', 'fullscreen');
    // documentElement, so antd's portals (modal, dropdown) stay inside the fullscreen element.
    expect(await fullscreenCalls(page)).toEqual(['request:HTML']);
    await expectChromeHidden(page, true);
    await expect(pill(page)).toContainText('Thoát toàn màn hình');

    // A modal still shows in fullscreen (it is inside <html>).
    await page.keyboard.press('Shift+?');
    await expect(page.getByRole('dialog', { name: 'Phím tắt' })).toBeVisible();
    await page.keyboard.press('Escape');

    // The browser leaves fullscreen on its own (its Esc): the app follows and shows the chrome.
    await page.evaluate(() => document.exitFullscreen());
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
    await expectChromeHidden(page, false);
    await expect(page.locator('.dwp-bottom-panel')).toBeVisible();
    // Fullscreen is never remembered.
    expect(await page.evaluate((key) => window.localStorage.getItem(key), VIEW_KEY)).toBeNull();
  });

  test('from Focus, leaving fullscreen returns to Focus; the pill leaves fullscreen', async ({
    page,
  }) => {
    await fakeFullscreen(page);
    await boot(page, '/');
    await page.keyboard.press('Control+Shift+F');
    await page.getByRole('button', { name: /Thoát Focus/ }).waitFor();
    await page.keyboard.press('Control+Shift+Enter');
    await expect(view(page)).toHaveAttribute('data-view', 'fullscreen');
    await page.evaluate(() => document.exitFullscreen());
    await expect(view(page)).toHaveAttribute('data-view', 'focus');

    await page.keyboard.press('Control+Shift+Enter');
    await expect(view(page)).toHaveAttribute('data-view', 'fullscreen');
    await pill(page).click();
    await expect(view(page)).toHaveAttribute('data-view', 'normal');
    expect(await fullscreenCalls(page)).toEqual(['request:HTML', 'exit', 'request:HTML', 'exit']);
  });

  test('the PageBar button works; a refused request falls back to Focus and says so', async ({
    page,
  }) => {
    await fakeFullscreen(page, 'denied');
    await boot(page, '/');
    await page.getByRole('button', { name: 'Chế độ toàn màn hình' }).click();
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    await expect(page.locator('[role="status"][aria-live="polite"]').last()).toContainText(
      'không cho vào toàn màn hình',
    );
  });

  test('without a Fullscreen API the button and palette command are gone, Focus remains', async ({
    page,
  }) => {
    await fakeFullscreen(page, 'absent');
    await boot(page, '/');
    await expect(page.getByRole('button', { name: 'Chế độ Focus' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chế độ toàn màn hình' })).toHaveCount(0);
    await page.keyboard.press('Control+k');
    await paletteInput(page).fill('toàn màn hình');
    await expect(page.getByText('Bật chế độ toàn màn hình')).toHaveCount(0);
  });
});

test.describe('Focus UX matrix', () => {
  const sizes = [
    { name: '1280', width: 1280, height: 720 },
    { name: '768', width: 768, height: 1024 },
    { name: '390', width: 390, height: 844 },
  ] as const;
  test.setTimeout(420_000);

  for (const colorScheme of ['dark', 'light'] as const) {
    for (const size of sizes) {
      test(`overview: overflow and accessibility, ${size.name} ${colorScheme}`, async ({
        page,
      }) => {
        const errors = captureRuntimeErrors(page);
        await page.emulateMedia({ colorScheme });
        await boot(page, '/', size);
        const label = `${size.name} ${colorScheme}`;

        // The new PageBar buttons must not break the bar in normal mode.
        await expectNoHorizontalOverflow(page, `normal ${label}`);
        await expect(page.getByRole('button', { name: 'Chế độ Focus' })).toBeVisible();

        await page.keyboard.press('Control+Shift+F');
        await expect(view(page)).toHaveAttribute('data-view', 'focus');
        await expect(pill(page)).toBeVisible();
        await expectNoHorizontalOverflow(page, `focus ${label}`);
        const metrics = await measureLayout(page);
        expect(metrics.scrollHeight, `page scrolls: ${label}`).toBeLessThanOrEqual(
          metrics.innerHeight,
        );
        const main = await mainBox(page);
        expect(main.height / metrics.innerHeight, label).toBeGreaterThanOrEqual(0.98);
        // The pill stays inside the window.
        const pillBox = await pill(page).boundingBox();
        expect((pillBox?.x ?? 0) + (pillBox?.width ?? 0), label).toBeLessThanOrEqual(
          metrics.innerWidth,
        );
        await expectNoSeriousAxeViolations(page, `focus ${label}`);
        await page.keyboard.press('Escape');
        await expect(view(page)).toHaveAttribute('data-view', 'normal');
        expect(errors).toEqual([]);
      });
    }
  }

  test('terminals in Focus: overflow and accessibility at 1280 dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await boot(page, '/terminals');
    await expect(page.locator('.dwp-terminal-host .xterm-rows').first()).toContainText('$');
    await page.getByRole('button', { name: 'Chế độ Focus' }).click();
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    await expectNoHorizontalOverflow(page, 'terminals focus');
    await expectNoSeriousAxeViolations(page, 'terminals focus');
  });
});
