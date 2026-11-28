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
