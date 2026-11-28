import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  installLayoutMock,
  LayoutApi,
  layoutRoutes,
  measureLayout,
  presetBottomPanel,
  type LayoutMetrics,
} from './layout-support';

// ---------------------------------------------------------------------------
// LR-0: records the height of the page, of the content region and of the Terminal host at
// 1280x720 for the 13 routes with the bottom panel closed and open. It is a measurement, not a
// regression test, so it only runs when `LAYOUT_MEASURE=<name>` is set, e.g.
//   LAYOUT_MEASURE=baseline  -> docs/design/assets/layout-redesign/baseline.json (before LR-1)
//   LAYOUT_MEASURE=after-lr1 -> docs/design/assets/layout-redesign/after-lr1.json
// ---------------------------------------------------------------------------

const outputName = process.env.LAYOUT_MEASURE;
const outputDir = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'docs',
  'design',
  'assets',
  'layout-redesign',
);

test.describe.configure({ timeout: 180_000 });
test.skip(!outputName, 'set LAYOUT_MEASURE=<name> to record layout measurements');

type Row = { route: string; bottomPanel: 'closed' | 'open' } & LayoutMetrics & {
    pageScrolls: boolean;
  };

const rows: Row[] = [];

test.afterAll(async () => {
  if (!outputName || rows.length === 0) return;
  await mkdir(outputDir, { recursive: true });
  await writeFile(
    join(outputDir, `${outputName}.json`),
    `${JSON.stringify(
      {
        name: outputName,
        viewport: { width: 1280, height: 720 },
        note: 'scrollHeight/innerHeight: tài liệu; content: vùng #main-content; panel: hộp Bảng dưới; terminalHost: .dwp-terminal-host',
        measuredAt: new Date().toISOString(),
        rows,
      },
      null,
      2,
    )}\n`,
  );
});

for (const panel of ['closed', 'open'] as const) {
  for (const route of layoutRoutes) {
    test(`measure ${route.key} · bottom panel ${panel}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      await presetBottomPanel(page, panel === 'open');
      await installLayoutMock(page, new LayoutApi());
      await page.goto(route.path);
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      if (panel === 'open') await expect(page.locator('.dwp-bottom-panel')).toBeVisible();
      if (route.key === 'terminals') {
        await expect(page.locator('.dwp-terminal-host').first()).toBeVisible();
      }
      // Let lists and charts finish their first render before the geometry is read.
      await page.waitForTimeout(600);
      const metrics = await measureLayout(page);
      rows.push({
        route: route.key,
        bottomPanel: panel,
        ...metrics,
        pageScrolls: metrics.scrollHeight > metrics.innerHeight,
      });
    });
  }
}
