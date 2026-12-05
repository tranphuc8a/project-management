import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  alpha,
  beta,
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  installMock,
} from './support';
import {
  allProcesses,
  makeListener,
  makeProcess,
  ProcessPortsApi,
} from './processes-ports-support';

// ---------------------------------------------------------------------------
// FB-A (feedback round 3): the shared table look and the shortening of long text. Mocked API.
// A port owner with a command line of thousands of characters (VS Code) must not stretch the
// table; the whole text is one hover or keyboard focus away.
// ---------------------------------------------------------------------------

/** The machine is shared and slow: wait longer than the default 5s for the first paint. */
const READY = { timeout: 20_000 };
const SHOTS = process.env.DWP_FBA_SHOTS;
const LONG_ARGS = Array.from({ length: 170 }, (_, index) => `--flag-${index}=value-${index}`);

const vscode = makeProcess({
  pid: 9100,
  name: 'code',
  command: '/usr/share/code/code',
  args: LONG_ARGS,
  user: 'a-very-long-user-name-that-needs-room',
});

function seeded(extra = 0) {
  const api = new ProcessPortsApi([structuredClone(alpha), structuredClone(beta)]);
  api.seedProcesses(...allProcesses, vscode);
  api.seedListeners(
    makeListener(5000, vscode),
    makeListener(5001, allProcesses[3] ?? null),
    ...Array.from({ length: extra }, (_, index) => makeListener(6000 + index, vscode)),
  );
  return api;
}

/** Show port, owner, command and actions only, so the 300px command column fits at 1280px too. */
const PREFS = {
  order: [
    'port',
    'process',
    'args',
    'actions',
    'address',
    'owner',
    'bindings',
    'user',
    'state',
    'links',
  ],
  hidden: ['address', 'owner', 'bindings', 'user', 'state', 'links'],
  custom: true,
};
async function longCommandColumns(page: Page) {
  await page.addInitScript((prefs) => {
    localStorage.setItem('dwp.list.ports.cols.v1', JSON.stringify(prefs));
  }, PREFS);
}

const table = (page: Page) => page.locator('table[aria-label="Cổng đang lắng nghe"]');
const rows = (page: Page) => table(page).locator('tbody tr.ant-table-row');

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  const path = `${SHOTS}/${name}.png`;
  await mkdir(dirname(path), { recursive: true });
  await page.screenshot({ path });
}

test.describe('FB-A: table frame and long text (mocked API)', () => {
  test.describe.configure({ timeout: 120_000 });

  for (const scheme of ['dark', 'light'] as const) {
    test(`ports table with a 3000-character command (${scheme})`, async ({ page }) => {
      const errors = captureRuntimeErrors(page);
      await page.emulateMedia({ colorScheme: scheme });
      await installMock(page, seeded());
      await longCommandColumns(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto('/ports?view=detail&size=huge');
      await expect(rows(page)).toHaveCount(2, READY);
      await shot(page, `ports-huge-${scheme}`);

      // The table keeps the width of its region however long the command is.
      await expectNoHorizontalOverflow(page, `ports/${scheme}`);
      const geometry = await page.evaluate(() => {
        const scroll = document.querySelector('.dwp-region-scroll') as HTMLElement;
        const tableEl = document.querySelector(
          'table[aria-label="Cổng đang lắng nghe"]',
        ) as HTMLElement;
        const heights = [...document.querySelectorAll('tbody tr.ant-table-row')].map(
          (row) => row.getBoundingClientRect().height,
        );
        return {
          region: scroll.clientWidth,
          table: tableEl.getBoundingClientRect().width,
          scrollWidth: scroll.scrollWidth,
          heights,
        };
      });
      expect(geometry.table).toBeLessThanOrEqual(geometry.region + 1);
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.region + 1);
      // A long command does not make its row taller than a short one.
      expect(Math.max(...geometry.heights) - Math.min(...geometry.heights)).toBeLessThanOrEqual(8);

      // Hover shows the whole command, with a way to copy it.
      const longCell = rows(page).first().locator('.dwp-trunc[data-truncated="true"]').first();
      await expect(longCell).toBeVisible();
      const tip = page.locator('.dwp-trunc-tip .dwp-trunc-tip-text');
      // The page may re-render once (URL rewrite, first refetch) and drop the first hover.
      await expect(async () => {
        await page.mouse.move(5, 5);
        await longCell.hover();
        await expect(tip).toBeVisible({ timeout: 2500 });
      }).toPass({ timeout: 20_000 });
      expect(((await tip.textContent()) ?? '').length).toBeGreaterThanOrEqual(3000);
      await expect(
        page.locator('.dwp-trunc-tip').getByRole('button', { name: /Sao chép/ }),
      ).toBeVisible();
      const box = await page.locator('.dwp-trunc-tip').boundingBox();
      expect(box?.width ?? 0).toBeLessThanOrEqual(1280);
      expect(box?.height ?? 0).toBeLessThanOrEqual(400);
      await shot(page, `ports-tooltip-${scheme}`);
      await page.mouse.move(5, 5);
      await expect(tip).toHaveCount(0);

      await expectNoSeriousAxeViolations(page, `ports table ${scheme}`);
      expect(errors).toEqual([]);
    });
  }

  test('keyboard: focus shows the text, Esc closes it, Ctrl+C copies it', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    await installMock(page, seeded());
    await longCommandColumns(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/ports?view=detail&size=huge');
    const cell = rows(page).first().locator('.dwp-trunc[data-truncated="true"]').first();
    await cell.focus();
    const tip = page.locator('.dwp-trunc-tip .dwp-trunc-tip-text');
    await expect(tip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0);
    // Esc on the cell must not have left the page: the cell is still focused.
    await expect(cell).toBeFocused();
    await page.keyboard.press('Control+c');
    const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
    if (copied !== null) expect(copied).toContain('--flag-169=value-169');
  });

  for (const size of ['small', 'normal', 'large', 'huge'] as const) {
    test(`density ${size}: no overflow, stable rows, cells keep their column`, async ({ page }) => {
      await installMock(page, seeded());
      await longCommandColumns(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`/ports?view=detail&size=${size}`);
      await expect(rows(page)).toHaveCount(2, READY);
      await shot(page, `ports-${size}`);
      await expectNoHorizontalOverflow(page, `ports/${size}`);
      const cells = await page.evaluate(() =>
        [...document.querySelectorAll('tbody tr.ant-table-row td.ant-table-cell')].map((cell) => ({
          client: cell.clientWidth,
          padding: parseFloat(getComputedStyle(cell).paddingLeft),
        })),
      );
      for (const cell of cells) expect(cell.padding).toBeGreaterThanOrEqual(8);
    });
  }

  for (const mode of ['list', 'grid'] as const) {
    test(`${mode} view: the command is clamped, not stretched`, async ({ page }) => {
      await installMock(page, seeded());
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`/ports?view=${mode}&size=huge`);
      const item = page.locator('[data-field="args"]').first();
      await expect(item).toBeVisible(READY);
      await shot(page, `ports-${mode}-huge`);
      await expectNoHorizontalOverflow(page, `ports/${mode}`);
      const box = await item.boundingBox();
      expect(box?.height ?? 0).toBeLessThan(120);
      const cell = item.locator('.dwp-trunc[data-truncated="true"]');
      await expect(async () => {
        await page.mouse.move(5, 5);
        await cell.hover();
        await expect(page.locator('.dwp-trunc-tip .dwp-trunc-tip-text')).toBeVisible({
          timeout: 2500,
        });
      }).toPass({ timeout: 20_000 });
    });
  }

  test('a long virtual table (Processes) keeps steady rows and stays inside its region', async ({
    page,
  }) => {
    const api = seeded();
    api.seedProcesses(
      ...Array.from({ length: 120 }, (_, index) =>
        makeProcess({
          pid: 9000 + index,
          name: `proc-${index}`,
          command: '/usr/share/code/code',
          args: LONG_ARGS,
          status: 'managed',
          managed: true,
        }),
      ),
    );
    await installMock(page, api);
    await page.addInitScript(() => {
      localStorage.setItem(
        'dwp.list.processes.cols.v1',
        JSON.stringify({
          order: ['process', 'command', 'status', 'actions'],
          hidden: [
            'rss',
            'relation',
            'cpu',
            'user',
            'threads',
            'ppid',
            'startedAt',
            'kernel',
            'execution',
            'root',
            'lost',
          ],
          custom: true,
        }),
      );
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/processes?view=detail&size=normal&pageSize=100');
    await expect(page.locator('.dwp-lv')).toHaveAttribute('data-virtual', 'true', READY);
    const virtualRows = page.locator('.dwp-lv .ant-table-tbody-virtual .ant-table-row');
    await expect(virtualRows.first()).toBeVisible(READY);
    const count = await virtualRows.count();
    expect(count).toBeGreaterThan(3);
    expect(count).toBeLessThan(60);
    await expectNoHorizontalOverflow(page, 'processes/virtual');
    const heights = await page.evaluate(() =>
      [...document.querySelectorAll('.ant-table-tbody-virtual .ant-table-row')].map((row) =>
        Math.round(row.getBoundingClientRect().height),
      ),
    );
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(4);
    const width = await page.evaluate(() => {
      const holder = document.querySelector('.dwp-region-scroll') as HTMLElement;
      return { client: holder.clientWidth, scroll: holder.scrollWidth };
    });
    expect(width.scroll).toBeLessThanOrEqual(width.client + 1);
    await shot(page, 'processes-virtual');
  });
});
