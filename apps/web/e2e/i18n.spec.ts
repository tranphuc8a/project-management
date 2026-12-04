import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// Language switch (LR-I0): the shell, the menu, the page titles, the palette and the bottom panel
// follow the chosen language; the choice survives a reload and is shared between tabs. Screen
// bodies are not asserted here (they are migrated screen by screen, see docs/design/11).
const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;
const STORAGE_KEY = 'dwp.ui.language';

const SHELL_REGIONS = ['.dwp-topbar', '.dwp-sider', '.dwp-page-bar', '.dwp-statusbar'] as const;

async function shellText(page: Page): Promise<string> {
  const parts: string[] = [];
  for (const selector of SHELL_REGIONS) {
    parts.push(await page.locator(selector).first().innerText());
  }
  // The page description is a hidden sentence behind the "?" button.
  parts.push((await page.locator('.dwp-page-bar .dwp-visually-hidden').allInnerTexts()).join(' '));
  return parts.join('\n');
}

async function chooseLanguage(page: Page, name: string) {
  await page.getByRole('button', { name: /Tùy chọn giao diện|Appearance, density/ }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${name}( ✓)?$`) }).click();
}

test.describe('language', () => {
  test('defaults to Vietnamese with the glossary names in the menu', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
    await expect(page.getByRole('heading', { name: 'Tổng quan', level: 1 })).toBeVisible();
    const menu = page.getByRole('navigation', { name: 'Điều hướng chính' }).first();
    for (const label of ['Projects', 'Executions', 'Repositories', 'Thông báo']) {
      await expect(menu.getByRole('menuitem', { name: label })).toBeVisible();
    }
    await expect(page.getByRole('menuitem', { name: 'Cài đặt' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Settings' })).toHaveCount(0);
  });

  test('English leaves no Vietnamese in the shell, survives a reload and switches back', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await chooseLanguage(page, 'English');

    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY)).toBe('en');
    await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Notifications' })).toBeVisible();
    expect(await shellText(page)).not.toMatch(VIETNAMESE);

    // Page titles follow the route, in English too.
    const titles: Array<[string, string]> = [
      ['/projects', 'Projects'],
      ['/executions', 'Executions'],
      ['/repositories', 'Repositories'],
      ['/notifications', 'Notifications'],
      ['/settings/appearance', 'Settings · Appearance'],
    ];
    for (const [path, title] of titles) {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
      expect(await shellText(page), path).not.toMatch(VIETNAMESE);
    }

    // The choice is read before the first paint after a reload.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(
      page.getByRole('heading', { name: 'Settings · Appearance', level: 1 }),
    ).toBeVisible();

    // Settings has the same choice; antd's own strings follow it (modal "Close").
    await page.locator('label.ant-radio-button-wrapper').filter({ hasText: 'Tiếng Việt' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
    await expect(
      page.getByRole('heading', { name: 'Cài đặt · Giao diện', level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Cài đặt' })).toBeVisible();
    expect(await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY)).toBe('vi');
  });

  test('palette, bottom panel and antd strings are translated', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    // Only the first load: the test later switches back to Vietnamese and reloads.
    await page.addInitScript(
      ([key]) => {
        if (window.localStorage.getItem(key as string) === null) {
          window.localStorage.setItem(key as string, 'en');
        }
      },
      [STORAGE_KEY],
    );
    await page.goto('/');
    // English is a lazy chunk: the app mounts a moment after the load event.
    await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();

    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Navigation and commands');
    await expect(
      dialog.getByRole('combobox', { name: 'Search screens or commands' }),
    ).toBeVisible();
    await dialog.getByRole('combobox').fill('zzzz-no-such-command');
    await expect(dialog).toContainText('No results for');
    expect(await dialog.innerText()).not.toMatch(VIETNAMESE);
    // antd Modal: the close button is named by the locale ("Close"), not by us.
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /Bottom panel/ }).click();
    const panel = page.getByRole('region', { name: 'Bottom tools panel' });
    await expect(panel).toBeVisible();
    expect(await panel.innerText()).not.toMatch(VIETNAMESE);
    await panel.getByRole('tab', { name: 'Executions' }).click();
    expect(await panel.innerText()).not.toMatch(VIETNAMESE);
    await panel.getByRole('tab', { name: 'Tasks' }).click();
    expect(await panel.innerText()).not.toMatch(VIETNAMESE);

    // Vietnamese again: the antd modal close button is Vietnamese and no English leaks in.
    await page.evaluate(([key]) => window.localStorage.setItem(key as string, 'vi'), [STORAGE_KEY]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Tổng quan', level: 1 })).toBeVisible();
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Đóng' })).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Close' })).toHaveCount(0);
  });

  test('English leaves no Vietnamese on the migrated screens (data excluded)', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(
      ([key]) => window.localStorage.setItem(key as string, 'en'),
      [STORAGE_KEY],
    );
    const routes = [
      '/',
      '/projects',
      '/projects/import',
      '/executions',
      '/processes',
      '/ports',
      '/workspaces',
      '/notifications',
      '/workflows',
      '/workflows/new',
      '/environments',
      '/files',
      '/repositories',
      '/terminals',
      '/settings/appearance',
      '/settings/profiles',
      '/settings/editors',
      '/settings/backup',
    ];
    for (const path of routes) {
      await page.goto(path);
      await page.locator('#main-content').first().waitFor();
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await page.waitForTimeout(400);
      // User data (rows, paths, command output, code) is never translated: leave it out.
      const text = await page.evaluate(() => {
        const root = document.querySelector('#main-content') ?? document.body;
        const clone = root.cloneNode(true) as HTMLElement;
        for (const node of clone.querySelectorAll(
          'tbody, [role="row"], [role="gridcell"], pre, code, .xterm, textarea, input, [data-user-content], .ant-select-selection-item, .ant-tag',
        )) {
          node.remove();
        }
        return clone.innerText ?? clone.textContent ?? '';
      });
      // The language's own name stays in its language.
      expect(text.replaceAll('Tiếng Việt', ''), path).not.toMatch(VIETNAMESE);
    }
  });

  test('English leaves no Vietnamese on the repository workbench and its tabs', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(
      ([key]) => window.localStorage.setItem(key as string, 'en'),
      [STORAGE_KEY],
    );
    // A real repository with a change, so the Changes tab and the commit dock are populated.
    const dir = mkdtempSync(join(tmpdir(), 'dwp-i18n-repo-'));
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t.t', ...args]);
    git('init', '-q');
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'a.txt'), 'one\n');
    git('add', '.');
    git('commit', '-q', '-m', 'first');
    writeFileSync(join(dir, 'src', 'a.txt'), 'one\ntwo\n');

    await page.goto('/repositories');
    await page.locator('#main-content').first().waitFor();
    const response = await page.request.post('/api/v1/repos', {
      data: { path: dir, name: `i18n-fixture-${Date.now()}` },
    });
    expect(response.ok()).toBe(true);
    const id = ((await response.json()) as { data: { id: string } }).data.id;

    const visibleText = () =>
      page.evaluate(() => {
        const root = document.querySelector('#main-content') ?? document.body;
        const clone = root.cloneNode(true) as HTMLElement;
        for (const node of clone.querySelectorAll(
          'tbody, [role="row"], [role="gridcell"], pre, code, textarea, input, .ant-select-selection-item, .ant-tag, [data-user-content]',
        )) {
          node.remove();
        }
        return clone.innerText;
      });

    await page.goto(`/repositories/${id}`);
    await page.locator('#main-content').first().waitFor();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const tabs = page.locator('#main-content').getByRole('tab');
    await expect(tabs.first()).toBeVisible({ timeout: 20_000 });
    const count = await tabs.count();
    expect(count).toBeGreaterThanOrEqual(4);
    for (let index = 0; index < count; index += 1) {
      await tabs.nth(index).click();
      await page.waitForTimeout(700);
      expect(await visibleText(), `tab ${index}`).not.toMatch(VIETNAMESE);
    }

    // The sync drawer (remotes, fetch/pull/push) and the repository menu.
    const sync = page.getByRole('button', { name: /^Sync/ }).first();
    if ((await sync.count()) > 0) {
      await sync.click();
      const drawer = page.locator('.ant-drawer').last();
      await drawer.waitFor({ timeout: 8_000 });
      expect(await drawer.innerText(), 'sync drawer').not.toMatch(VIETNAMESE);
      await page.keyboard.press('Escape');
    }
  });

  test('English leaves no Vietnamese in the create dialogs and drawers', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(
      ([key]) => window.localStorage.setItem(key as string, 'en'),
      [STORAGE_KEY],
    );
    let opened = 0;
    for (const path of [
      '/workspaces',
      '/environments',
      '/ports',
      '/notifications',
      '/settings/profiles',
      '/settings/editors',
    ]) {
      await page.goto(path);
      await page.locator('#main-content').first().waitFor();
      await page.waitForLoadState('networkidle').catch(() => undefined);
      const opener = page
        .getByRole('button', {
          name: /^(Create (workspace|profile|workflow)|Add editor|Check port|View)$/,
        })
        .first();
      await opener.waitFor({ timeout: 8_000 }).catch(() => undefined);
      if ((await opener.count()) === 0) continue;
      await opener.click();
      const layer = page.locator('.ant-modal, .ant-drawer, .ant-popover').last();
      const shown = await layer
        .waitFor({ timeout: 6_000 })
        .then(() => true)
        .catch(() => false);
      if (!shown) continue;
      opened += 1;
      await page.waitForTimeout(300);
      const text = await layer.evaluate((node) => {
        const clone = node.cloneNode(true) as HTMLElement;
        for (const el of clone.querySelectorAll(
          'code, pre, input, textarea, .ant-select-selection-item',
        )) {
          el.remove();
        }
        return clone.innerText;
      });
      expect(text, path).not.toMatch(VIETNAMESE);
      await page.keyboard.press('Escape');
    }
    expect(opened).toBeGreaterThanOrEqual(3);
  });

  test('another tab follows the choice through the storage event', async ({ context, page }) => {
    await page.goto('/');
    const other = await context.newPage();
    await other.goto('/projects');
    await expect(other.locator('html')).toHaveAttribute('lang', 'vi');

    await chooseLanguage(page, 'English');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(other.locator('html')).toHaveAttribute('lang', 'en');
    await expect(other.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
    await expect(other.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  });

  test.describe('system language', () => {
    test.use({ locale: 'en-US' });

    test('"Follow system" resolves from the browser language, the default stays Vietnamese', async ({
      page,
    }) => {
      await page.goto('/');
      // No stored choice: fixed Vietnamese even though the browser is English.
      await expect(page.locator('html')).toHaveAttribute('lang', 'vi');

      await chooseLanguage(page, 'Theo hệ thống');
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      expect(await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY)).toBe(
        'system',
      );
      await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
    });
  });
});
