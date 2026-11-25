import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const viewports = [
  { name: '1280', width: 1280, height: 900 },
  { name: '1024', width: 1024, height: 768 },
  { name: '768', width: 768, height: 900 },
  { name: '390', width: 390, height: 844 },
] as const;

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

function captureRuntimeErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

for (const colorScheme of ['dark', 'light'] as const) {
  test(`shell: ${colorScheme} appearance across supported viewports`, async ({
    page,
  }, testInfo) => {
    const runtimeErrors = captureRuntimeErrors(page);
    await page.emulateMedia({ colorScheme });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);

    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await expect(page.getByRole('main')).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
        `unexpected horizontal overflow at ${viewport.width}px`,
      ).toBe(false);

      const screenshotPath = testInfo.outputPath(`screenshots/${colorScheme}-${viewport.name}.png`);
      await mkdir(dirname(screenshotPath), { recursive: true });
      await page.screenshot({ path: screenshotPath, fullPage: true });

      const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
      const axeReportPath = testInfo.outputPath(`axe/${colorScheme}-${viewport.name}.json`);
      await mkdir(dirname(axeReportPath), { recursive: true });
      await writeFile(
        axeReportPath,
        JSON.stringify(
          {
            colorScheme,
            viewport: { width: viewport.width, height: viewport.height },
            violations: results.violations.map(({ id, impact, help, nodes }) => ({
              id,
              impact,
              help,
              targets: nodes.map(({ target }) => target),
            })),
          },
          null,
          2,
        ),
      );
      const seriousViolations = results.violations.filter(
        ({ impact }) => impact === 'critical' || impact === 'serious',
      );
      expect(
        seriousViolations,
        `${colorScheme}/${viewport.name}: ${seriousViolations.map(({ id }) => id).join(', ')}`,
      ).toEqual([]);
    }
    expect(runtimeErrors).toEqual([]);
  });
}

test('shell keyboard navigation, command palette, theme, and bottom panel', async ({ page }) => {
  const runtimeErrors = captureRuntimeErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');

  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Tìm màn hình hoặc lệnh' });
  await search.fill('projects');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByText('Màn hình chưa được triển khai')).toBeVisible();

  await page.keyboard.press('g');
  await page.keyboard.press('p');
  await expect(page).toHaveURL(/\/projects$/);

  await page.getByRole('button', { name: /Bảng dưới/ }).click();
  await expect(page.getByRole('region', { name: 'Bảng công cụ dưới' })).toBeVisible();

  await page.getByRole('button', { name: 'Tùy chọn giao diện và mật độ' }).click();
  await page.getByRole('menuitem', { name: /Giao diện tối/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(runtimeErrors).toEqual([]);
});

test('mobile navigation opens and selects a route', async ({ page }) => {
  const runtimeErrors = captureRuntimeErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  await page.getByRole('button', { name: 'Mở điều hướng' }).click();
  const drawer = page.getByRole('dialog', { name: 'Điều hướng' });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('menuitem', { name: 'Projects' }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(drawer).toBeHidden();
  expect(runtimeErrors).toEqual([]);
});

test('design-system gallery has no critical or serious accessibility violations', async ({
  page,
}, testInfo) => {
  const runtimeErrors = captureRuntimeErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/_ds');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('heading', { name: 'Design System' })).toBeVisible();

  const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  const axeReportPath = testInfo.outputPath('axe/design-system-gallery.json');
  await mkdir(dirname(axeReportPath), { recursive: true });
  await writeFile(
    axeReportPath,
    JSON.stringify(
      {
        viewport: { width: 1280, height: 900 },
        violations: results.violations.map(({ id, impact, help, nodes }) => ({
          id,
          impact,
          help,
          targets: nodes.map(({ target }) => target),
        })),
      },
      null,
      2,
    ),
  );
  const seriousViolations = results.violations.filter(
    ({ impact }) => impact === 'critical' || impact === 'serious',
  );
  expect(seriousViolations, seriousViolations.map(({ id }) => id).join(', ')).toEqual([]);
  expect(runtimeErrors).toEqual([]);
});
