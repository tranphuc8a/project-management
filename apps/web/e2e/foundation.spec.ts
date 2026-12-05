import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { waitForMotionToSettle } from './support';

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
    // A fresh browser has no local session yet; the API client's first request gets one 401
    // and then bootstraps the session. Chrome logs that expected response as a console error.
    if (message.type() === 'error' && !message.text().includes('401 (Unauthorized)')) {
      errors.push(message.text());
    }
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
      const navigationButtonName =
        viewport.width <= 768
          ? 'Mở điều hướng'
          : viewport.width <= 1024
            ? 'Mở rộng thanh điều hướng'
            : 'Thu gọn thanh điều hướng';
      await expect(page.getByRole('button', { name: navigationButtonName })).toBeVisible();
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
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();

  await page.keyboard.press('g');
  await page.keyboard.press('p');
  await expect(page).toHaveURL(/\/projects$/);

  await page.getByRole('button', { name: /Bảng dưới/ }).click();
  await expect(page.getByRole('region', { name: 'Bảng công cụ dưới' })).toBeVisible();
  // The panel is wired to real data (T072): four tabs, the active one has its tabpanel.
  await expect(page.getByRole('tablist', { name: 'Công cụ' }).getByRole('tab')).toHaveText([
    'Terminals',
    'Output',
    'Executions',
    'Tasks',
  ]);
  await expect(page.getByRole('tabpanel')).toBeVisible();
  await page.getByRole('tab', { name: 'Tasks' }).click();
  await expect(page.getByRole('tab', { name: 'Tasks' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Đóng bảng công cụ' }).click();
  await expect(page.getByRole('region', { name: 'Bảng công cụ dưới' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Tùy chọn giao diện, mật độ và ngôn ngữ' }).click();
  await page.getByRole('menuitem', { name: /Giao diện tối/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(runtimeErrors).toEqual([]);
});

test('captures cold shell navigation timing', async ({ browser }, testInfo) => {
  const samples: Array<{
    responseEndMs: number;
    firstContentfulPaintMs: number;
    domContentLoadedMs: number;
    loadEventEndMs: number;
  }> = [];

  for (let index = 0; index < 5; index += 1) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const response = await page.goto('/');
    expect(response?.ok()).toBe(true);
    await expect(page.getByRole('main')).toBeVisible();
    samples.push(
      await page.evaluate(() => {
        const navigation = performance.getEntriesByType(
          'navigation',
        )[0] as PerformanceNavigationTiming;
        const firstContentfulPaint = performance
          .getEntriesByType('paint')
          .find(({ name }) => name === 'first-contentful-paint');
        return {
          responseEndMs: Math.round(navigation.responseEnd),
          firstContentfulPaintMs: Math.round(firstContentfulPaint?.startTime ?? 0),
          domContentLoadedMs: Math.round(navigation.domContentLoadedEventEnd),
          loadEventEndMs: Math.round(navigation.loadEventEnd),
        };
      }),
    );
    await context.close();
  }

  const orderedFcp = samples
    .map(({ firstContentfulPaintMs }) => firstContentfulPaintMs)
    .sort((left, right) => left - right);
  const report = {
    context: 'Ubuntu system Chrome + Vite production preview (VITE_DS=1)',
    samples,
    medianFirstContentfulPaintMs: orderedFcp[Math.floor(orderedFcp.length / 2)],
  };
  await testInfo.attach('foundation-load-timing.json', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });
  console.info(`Foundation cold-load timing: ${JSON.stringify(report)}`);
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
  const galleryScreenshot = testInfo.outputPath('screenshots/gallery-dark-1280.png');
  await mkdir(dirname(galleryScreenshot), { recursive: true });
  await page.screenshot({ path: galleryScreenshot, fullPage: true });

  // Colors fade on theme switch and after the full-page screenshot; axe must not read them mid-transition.
  await waitForMotionToSettle(page);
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

  await page.getByRole('button', { name: 'Mô phỏng thao tác cần xác nhận' }).click();
  const dialog = page.getByRole('dialog', { name: 'Xác nhận ví dụ' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Hủy' })).toBeFocused();
  const dialogResults = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  const dialogReportPath = testInfo.outputPath('axe/confirmation-modal.json');
  await mkdir(dirname(dialogReportPath), { recursive: true });
  await writeFile(
    dialogReportPath,
    JSON.stringify(
      {
        viewport: { width: 1280, height: 900 },
        violations: dialogResults.violations.map(({ id, impact, help, nodes }) => ({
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
  expect(
    dialogResults.violations.filter(({ impact }) => impact === 'critical' || impact === 'serious'),
  ).toEqual([]);
  await dialog.getByRole('button', { name: 'Hủy' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Mô phỏng thao tác cần xác nhận' }).click();
  await page
    .getByRole('dialog', { name: 'Xác nhận ví dụ' })
    .getByRole('button', { name: 'Xác nhận' })
    .click();
  await expect(
    page.getByText('Ví dụ đã xác nhận; có thể hoàn tác trạng thái minh họa.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Hoàn tác' }).click();
  await expect(
    page.getByText('Ví dụ đã xác nhận; có thể hoàn tác trạng thái minh họa.'),
  ).toHaveCount(0);
  expect(runtimeErrors).toEqual([]);
});
