import { expect as baseExpect, test, type Page } from '@playwright/test';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
} from './support';
import { installLayoutMock, LayoutApi } from './layout-support';
import { makeTerminal } from './terminals-support';

// LR-6 (docs/design/10-layout-redesign.md §E1, AC-8): the terminal host takes the height the page
// has (no clamp, no min-height), one TermBar row instead of toolbar + session strip, key chords
// that work from inside xterm, and a host that is never refitted while it is hidden. Mocked API
// (LayoutApi) with its scripted terminal socket.

const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 180_000 });

const PANEL_KEY = 'dwp.bottomPanel.v2';
const view = (page: Page) => page.locator('.dwp-app-layout');
const host = (page: Page) => page.locator('.dwp-terminal-host').first();
const rows = (page: Page) => page.locator('.dwp-terminal-host .xterm-rows').first();
const input = (page: Page) => page.getByRole('textbox', { name: 'Nhập lệnh cho terminal' }).first();

async function presetPanel(page: Page, panel: Record<string, unknown>) {
  await page.addInitScript(
    ([key, value]) => {
      try {
        window.localStorage.setItem(key as string, value as string);
      } catch {
        // Defaults apply.
      }
    },
    [PANEL_KEY, JSON.stringify(panel)] as const,
  );
}

const closedPanel = { open: false, tab: 'output', ratio: 0.3, maximized: false, autoFollow: true };
const dockedPanel = { ...closedPanel, open: true };

async function boot(page: Page, api = new LayoutApi()) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installLayoutMock(page, api);
  await page.goto('/terminals');
  await expect(rows(page)).toContainText('$');
  // Let the layout settle (the refit is debounced) before geometry is read.
  await page.waitForTimeout(500);
  return api;
}

const height = async (page: Page) => Math.round((await host(page).boundingBox())?.height ?? 0);

test.describe('Terminals v2 layout', () => {
  test('AC-8: the host is >= 560px without the bottom panel and >= 660px in Focus at 1280x720', async ({
    page,
  }, testInfo) => {
    await presetPanel(page, closedPanel);
    await boot(page);
    const closed = await height(page);
    expect(closed, 'no bottom panel').toBeGreaterThanOrEqual(560);

    // The page itself never scrolls (AC-1) and the screen has no scroller of its own.
    expect(
      await page.evaluate(
        () => (document.scrollingElement?.scrollHeight ?? 0) <= window.innerHeight,
      ),
    ).toBe(true);

    // Focus: the chrome is gone, the TermBar stays (36px) and the host grows.
    await page.getByRole('button', { name: 'Chế độ Focus' }).click();
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    await page.waitForTimeout(400);
    const focus = await height(page);
    expect(focus, 'Focus').toBeGreaterThanOrEqual(660);
    expect(focus).toBeGreaterThan(closed);

    // The exit pill (top right) must not cover a TermBar button.
    const pill = (await page.locator('.dwp-view-pill').boundingBox())!;
    const buttons = await page.locator('.dwp-termbar-actions button').all();
    for (const button of buttons) {
      const box = (await button.boundingBox())!;
      const overlaps =
        box.x < pill.x + pill.width &&
        box.x + box.width > pill.x &&
        box.y < pill.y + pill.height &&
        box.y + box.height > pill.y;
      expect(overlaps, 'TermBar button under the Focus pill').toBe(false);
    }

    const description = `host height @1280x720: closed ${closed}px, Focus ${focus}px`;
    testInfo.annotations.push({ type: 'AC-8', description });
    console.log(`AC-8 ${description}`);
  });

  test('AC-8: the host is >= 360px with the default docked bottom panel at 1280x720', async ({
    page,
  }, testInfo) => {
    await presetPanel(page, dockedPanel);
    await boot(page);
    await expect(page.locator('.dwp-bottom-panel')).toBeVisible();
    const docked = await height(page);
    expect(docked, 'bottom panel open').toBeGreaterThanOrEqual(360);
    const description = `host height @1280x720 with the bottom panel: ${docked}px`;
    testInfo.annotations.push({ type: 'AC-8', description });
    console.log(`AC-8 ${description}`);
  });

  test('the terminal fills its pane: no min-height or clamp, only the one-line footer below it', async ({
    page,
  }) => {
    await presetPanel(page, closedPanel);
    await boot(page);
    const metrics = await page.evaluate(() => {
      const element = document.querySelector('.dwp-terminal-host') as HTMLElement;
      const pane = document.querySelector('.dwp-terminal-pane') as HTMLElement;
      const footer = document.querySelector('.dwp-terminal-footer') as HTMLElement;
      const stage = document.querySelector('.dwp-terminal-stage') as HTMLElement;
      const style = getComputedStyle(element);
      return {
        minHeight: style.minHeight,
        host: element.getBoundingClientRect().height,
        stage: stage.getBoundingClientRect().height,
        footer: footer.getBoundingClientRect().height,
        pane: pane.getBoundingClientRect().height,
      };
    });
    expect(metrics.minHeight).toBe('0px');
    expect(metrics.footer).toBeLessThanOrEqual(21);
    // The host is the whole stage; stage + footer + borders are the pane.
    expect(Math.abs(metrics.host - metrics.stage)).toBeLessThanOrEqual(1);
    expect(Math.abs(metrics.pane - (metrics.stage + metrics.footer))).toBeLessThanOrEqual(3);
  });

  test('one bar: tabs and actions share a single 36px row; panes have no toolbar row of their own', async ({
    page,
  }) => {
    const api = new LayoutApi();
    api.terminals.seedTerminal(
      makeTerminal({ id: 'term-2', name: 'tests', createdAt: 1_700_000_000_100 }),
    );
    await presetPanel(page, closedPanel);
    await boot(page, api);
    const bar = (await page.locator('.dwp-termbar').boundingBox())!;
    expect(Math.round(bar.height)).toBe(36);
    for (const name of ['Mở terminal mới', 'Profile', 'Hiển thị']) {
      const box = (await page.getByRole('button', { name, exact: true }).first().boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(bar.y - 1);
      expect(box.y + box.height).toBeLessThanOrEqual(bar.y + bar.height + 1);
    }
    const tab = (await page.locator('.dwp-term-tab').first().boundingBox())!;
    expect(tab.y).toBeGreaterThanOrEqual(bar.y - 1);
    expect(tab.y + tab.height).toBeLessThanOrEqual(bar.y + bar.height + 1);
    // The pane's toolbar floats over the terminal instead of taking a row above it.
    const toolbar = (await page.locator('.dwp-terminal-toolbar').first().boundingBox())!;
    const hostBox = (await host(page).boundingBox())!;
    expect(toolbar.y).toBeGreaterThanOrEqual(hostBox.y);
    expect(toolbar.y + toolbar.height).toBeLessThanOrEqual(hostBox.y + hostBox.height);
  });

  test('the pane toolbar appears on hover and on keyboard focus, and the footer names the session', async ({
    page,
  }) => {
    await presetPanel(page, closedPanel);
    await boot(page);
    const toolbar = page.locator('.dwp-terminal-toolbar').first();
    await page.mouse.move(5, 5);
    await expect(toolbar).toHaveCSS('opacity', '0');
    await host(page).hover();
    await expect(toolbar).toHaveCSS('opacity', '1');
    // Keyboard: leaving the terminal lands on the toolbar, which shows itself.
    await page.mouse.move(5, 5);
    await input(page).focus();
    await page.keyboard.press('Control+Shift+M');
    await expect(toolbar).toHaveCSS('opacity', '1');
    const footer = page.locator('.dwp-terminal-footer').first();
    await expect(footer).toContainText('Đang chạy');
    await expect(footer).toContainText(/\d+×\d+/);
    await expect(footer.locator('.dwp-term-meta')).toHaveAttribute('title', /\/work\//);
  });

  test('Ctrl+Shift+F in the terminal is Focus (not the shell, not search); Ctrl+Shift+S searches; Ctrl+Shift+Enter is not a line feed', async ({
    page,
  }) => {
    await presetPanel(page, closedPanel);
    const api = await boot(page);
    await input(page).focus();
    const before = api.terminals.inputs.length;

    await page.keyboard.press('Control+Shift+F');
    await expect(view(page)).toHaveAttribute('data-view', 'focus');
    await expect(page.getByRole('search')).toHaveCount(0);
    await page.keyboard.press('Control+Shift+F');
    await expect(view(page)).toHaveAttribute('data-view', 'normal');

    await input(page).focus();
    await page.keyboard.press('Control+Shift+S');
    await expect(page.getByRole('textbox', { name: 'Từ khóa tìm trong output' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('search')).toHaveCount(0);

    // Fullscreen chord: no LF (or anything else) reaches the shell. The fullscreen request itself
    // may be refused headless; the terminal still must not have received input.
    await input(page).focus();
    await page.keyboard.press('Control+Shift+Enter');
    await page.waitForTimeout(300);
    expect(api.terminals.inputs.slice(before)).toEqual([]);
  });

  test('a hidden host is never refitted to 2x1: maximised panel hides the page, restoring refits', async ({
    page,
  }) => {
    await presetPanel(page, { ...dockedPanel, maximized: true });
    const api = new LayoutApi();
    await page.setViewportSize({ width: 1280, height: 720 });
    await installLayoutMock(page, api);
    await page.goto('/terminals');
    await expect(page.locator('.dwp-bottom-panel')).toBeVisible();
    await page.waitForTimeout(1200);
    // The page (and its terminal) is display:none: nothing may have been sent, certainly not 2x1.
    expect(api.terminals.resizes.filter((size) => size.cols < 10 || size.rows < 3)).toEqual([]);

    await page.getByRole('button', { name: 'Khôi phục kích thước bảng công cụ' }).click();
    await expect(rows(page)).toContainText('$');
    await expect.poll(() => api.terminals.resizes.at(-1)?.cols ?? 0).toBeGreaterThan(40);
    expect(api.terminals.resizes.filter((size) => size.cols < 10 || size.rows < 3)).toEqual([]);
    const lastRows = api.terminals.resizes.at(-1)?.rows ?? 0;
    expect(lastRows).toBeGreaterThan(8);
  });

  test('the terminal refits when Focus changes its height and the PTY learns the new rows', async ({
    page,
  }) => {
    await presetPanel(page, closedPanel);
    const api = await boot(page);
    const normal = api.terminals.resizes.at(-1)!;
    await page.getByRole('button', { name: 'Chế độ Focus' }).click();
    await expect
      .poll(() => api.terminals.resizes.at(-1)?.rows ?? 0, { timeout: 10_000 })
      .toBeGreaterThan(normal.rows);
    await page.keyboard.press('Escape');
    await expect
      .poll(() => api.terminals.resizes.at(-1)?.rows ?? 0, { timeout: 10_000 })
      .toBe(normal.rows);
  });
});

const sizes = [
  { name: '1280', width: 1280, height: 720 },
  { name: '1024', width: 1024, height: 768 },
  { name: '768', width: 768, height: 1024 },
  { name: '390', width: 390, height: 844 },
] as const;

test.describe('Terminals v2 on small windows', () => {
  for (const colorScheme of ['dark', 'light'] as const) {
    for (const size of sizes) {
      test(`no overflow, axe clean: Terminals, overlay menu, search and exited banner (${colorScheme} ${size.name})`, async ({
        page,
      }) => {
        const errors = captureRuntimeErrors(page);
        await page.emulateMedia({ colorScheme });
        const api = new LayoutApi();
        api.terminals.seedTerminal(
          makeTerminal({
            id: 'term-x',
            name: 'old',
            state: 'exited',
            exitCode: 0,
            createdAt: 1_700_000_000_100,
          }),
        );
        await presetPanel(page, closedPanel);
        await installLayoutMock(page, api);
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto('/terminals/term-1');
        await expect(rows(page)).toContainText('$');
        await page.waitForTimeout(400);
        const label = `terminals-v2/${colorScheme}/${size.name}`;
        await expectNoHorizontalOverflow(page, label);
        expect(
          await page.evaluate(() => document.documentElement.scrollHeight),
        ).toBeLessThanOrEqual(size.height);
        await expectNoSeriousAxeViolations(page, label);

        // The overlay menu open.
        const pane = page.locator('.dwp-terminal-pane').first();
        await pane.hover();
        await pane.getByRole('button', { name: 'Thao tác khác' }).click();
        await expect(page.getByRole('menuitem', { name: 'Sao chép' })).toBeVisible();
        await expectNoSeriousAxeViolations(page, `${label}/menu`);
        await page.keyboard.press('Escape');

        // The search widget floating over the terminal.
        await input(page).focus();
        await page.keyboard.press('Control+Shift+S');
        await page.getByRole('textbox', { name: 'Từ khóa tìm trong output' }).fill('$');
        await expectNoHorizontalOverflow(page, `${label}/search`);
        await expectNoSeriousAxeViolations(page, `${label}/search`);

        // The exited session: a banner over the terminal.
        await page.goto('/terminals/term-x');
        await expect(page.getByText('Shell đã thoát (mã 0)')).toBeVisible();
        await expectNoHorizontalOverflow(page, `${label}/exited`);
        await expectNoSeriousAxeViolations(page, `${label}/exited`);
        expect(errors).toEqual([]);
      });
    }
  }
});
