import { expect, test, type Locator, type Page } from '@playwright/test';
import { BIG_FILE, HEAVY_COMMITS, HeavyReposApi, WIDE_COMMIT_FILES } from './repos-heavy-support';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  installMock,
  viewports,
} from './support';

// AC-6 / AC-7 / AC-10 / AC-13 of docs/design/10-layout-redesign.md for the Repository page, against a
// mocked API with 10,000 commits, 3,000 changed files and a 20,000-line diff.

test.describe.configure({ timeout: 180_000 });

async function openHeavy(page: Page, query = '') {
  const api = new HeavyReposApi();
  await installMock(page, api);
  await page.goto(`/repositories/${api.heavyRepo}${query}`);
  await expect(page.getByRole('tablist', { name: /^Git của / })).toBeVisible({ timeout: 30_000 });
  return api;
}

const changesGrid = (page: Page) => page.getByRole('grid', { name: 'Danh sách file thay đổi' });
const historyGrid = (page: Page) => page.getByRole('grid', { name: 'Đồ thị lịch sử commit' });
const filesGrid = (page: Page) => page.getByRole('grid', { name: 'File thay đổi của commit' });
const fileRow = (grid: Locator, name: RegExp) =>
  grid.locator('.dwp-cfile-select').filter({ hasText: name });
const diffRegion = (page: Page) => page.locator('.dwp-diff.is-fill').first();

async function height(locator: Locator): Promise<number> {
  const found = await locator.boundingBox();
  if (!found) throw new Error('no box');
  return found.height;
}

async function expectNoPageScroll(page: Page, label: string) {
  const measure = await page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    inner: window.innerHeight,
  }));
  expect(measure.scroll, `${label}: document scrollHeight`).toBeLessThanOrEqual(measure.inner);
}

async function scrollToEnd(locator: Locator) {
  await locator.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
}

test.describe('Changes with 3,000 files and a 20,000-line diff (AC-7)', () => {
  test('the file list and the diff are windowed, fill the height and never scroll the page', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await openHeavy(page);
    const grid = changesGrid(page);
    await expect(grid).toBeVisible();

    // 3,000 files + 2 group headers, a few dozen rows in the DOM.
    expect(await grid.getByRole('row').count()).toBeLessThanOrEqual(60);
    await expect(grid).toHaveAttribute('aria-rowcount', '3003');
    await expectNoPageScroll(page, 'changes');

    // The big diff: windowed lines, a body that fills the pane.
    await fileRow(grid, /big\.ts/).click();
    const diff = diffRegion(page);
    await expect(diff).toHaveAccessibleName('Diff của src/generated/big.ts');
    const lines = await page.locator('.dwp-diff-line').count();
    expect(lines).toBeGreaterThan(10);
    expect(lines).toBeLessThanOrEqual(120);
    const closedHeight = await height(diff);
    console.log(
      `AC-7 @1280x720 bottom panel closed: file rows in DOM ${await grid.getByRole('row').count()}, diff lines in DOM ${lines}, diff body ${Math.round(closedHeight)}px`,
    );
    expect(closedHeight, 'diff body, bottom panel closed').toBeGreaterThanOrEqual(480);
    await expectNoPageScroll(page, 'changes with a diff');

    // Scrolling the diff to its end shows the last line and keeps the DOM small.
    await scrollToEnd(diff);
    await expect(page.getByText('context line 19999', { exact: true })).toBeVisible();
    expect(await page.locator('.dwp-diff-line').count()).toBeLessThanOrEqual(120);

    // Scrolling the list reaches the last file.
    await scrollToEnd(grid);
    await expect(grid.getByText('file-2999.ts', { exact: true })).toBeVisible();
    expect(await grid.getByRole('row').count()).toBeLessThanOrEqual(60);
    expect(errors).toEqual([]);
  });

  test('with the bottom panel open the diff body stays above 320px', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openHeavy(page);
    await fileRow(changesGrid(page), /big\.ts/).click();
    await expect(diffRegion(page)).toBeVisible();
    await page.keyboard.press('Control+Backquote');
    await expect(page.getByRole('region', { name: 'Bảng công cụ' })).toBeVisible();
    await expect.poll(() => height(diffRegion(page))).toBeGreaterThanOrEqual(320);
    console.log(
      `AC-7 @1280x720 bottom panel open: diff body ${Math.round(await height(diffRegion(page)))}px`,
    );
    await expectNoPageScroll(page, 'changes with the bottom panel');
  });

  test('"Phóng to diff" gives the diff the whole width and Esc brings the list back', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openHeavy(page);
    await fileRow(changesGrid(page), /big\.ts/).click();
    const before = await diffRegion(page).boundingBox();
    await page.getByRole('button', { name: 'Phóng to diff' }).click();
    await expect(changesGrid(page)).toBeHidden();
    const wide = await diffRegion(page).boundingBox();
    console.log(
      `AC-7 files pane hidden: diff ${Math.round(before?.width ?? 0)}px -> ${Math.round(wide?.width ?? 0)}px wide`,
    );
    expect(wide?.width ?? 0).toBeGreaterThanOrEqual(900);
    expect(wide?.width ?? 0).toBeGreaterThan((before?.width ?? 0) + 200);
    // The state is remembered across a reload.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Thu nhỏ diff' })).toBeVisible();
    await page.getByRole('button', { name: 'Thu nhỏ diff' }).click();
    await expect(changesGrid(page)).toBeVisible();
  });

  test('keyboard: arrows move the selection and the diff follows; "[" and "]" jump between hunks', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openHeavy(page);
    const grid = changesGrid(page);
    const first = fileRow(grid, /README\.md/).first();
    await first.focus();
    await page.keyboard.press('ArrowDown');
    await expect(fileRow(grid, /big\.ts/)).toBeFocused();
    await expect(diffRegion(page)).toHaveAccessibleName('Diff của src/generated/big.ts');
    await expect(page.locator('.dwp-diff-line.is-hunk').first()).toBeVisible();
    await diffRegion(page).focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.press(']');
    await expect(diffRegion(page)).toBeFocused();
  });
});

test.describe('History with 10,000 commits (AC-6)', () => {
  test('the list is windowed, pages in as it scrolls, and a commit shows its files at once', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    const api = await openHeavy(page, '?tab=history');
    const grid = historyGrid(page);
    await expect(grid).toBeVisible();
    console.log(
      `AC-6 history rows in DOM: ${await grid.getByRole('row').count()} of ${HEAVY_COMMITS} commits`,
    );
    expect(await grid.getByRole('row').count()).toBeLessThanOrEqual(60);
    // The server's "N file +a -d" chip is on the rows.
    await expect(grid.getByRole('row').first()).toContainText(/\d+ file \+\d+ −\d+/);
    await expectNoPageScroll(page, 'history');

    // Scrolling to the end of what is loaded asks for the next page.
    const before = api.graphRequests.length;
    await scrollToEnd(grid);
    await expect.poll(() => api.graphRequests.length).toBeGreaterThan(before);
    expect(await grid.getByRole('row').count()).toBeLessThanOrEqual(60);
    expect(api.graphRequests[0]).toContain('stats=true');

    // Clicking a commit: its files are in view without scrolling, the first one is selected.
    await grid.evaluate((element) => {
      element.scrollTop = 0;
    });
    // The first commit opens the panes for the first time (code and styles warm up on the dev
    // server: about a second); the measure below is the next one, which is what a user feels.
    await grid.getByRole('row').nth(3).click();
    await expect(filesGrid(page)).toBeVisible();
    await page.waitForTimeout(300);
    // Measured inside the page so the test's own polling does not count: click → a file selected.
    const elapsed = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const row = document.querySelectorAll<HTMLElement>(
            '[aria-label="Đồ thị lịch sử commit"] [role="row"]',
          )[0];
          const started = performance.now();
          const done = () => {
            if (
              document.querySelector(
                '[aria-label="File thay đổi của commit"] [aria-current="true"]',
              )
            ) {
              observer.disconnect();
              resolve(performance.now() - started);
            }
          };
          const observer = new MutationObserver(done);
          observer.observe(document.body, { subtree: true, childList: true, attributes: true });
          row?.click();
        }),
    );
    console.log(`commit click -> file selected: ${Math.round(elapsed)} ms`);
    expect(elapsed, 'commit → file list').toBeLessThan(500);
    const files = filesGrid(page);
    await expect(files).toBeVisible();
    const box = await files.boundingBox();
    expect(box && box.y + box.height <= 720, 'file list inside the window').toBe(true);
    // 120 files in the commit, a few dozen rows in the DOM.
    expect(await files.getByRole('row').count()).toBeLessThanOrEqual(60);
    await expect(
      page.getByRole('status').filter({ hasText: `${WIDE_COMMIT_FILES} file` }),
    ).toBeVisible();
    await expect(page.locator('.dwp-diff-line').first()).toBeVisible();
    await expectNoPageScroll(page, 'history with a commit');

    // Another file: its diff replaces the first one.
    await files.getByRole('button', { name: /file-3\.ts/ }).click();
    await expect(diffRegion(page)).toHaveAccessibleName(/file-3\.ts/);
    expect(await page.locator('.dwp-adv-row[aria-selected="true"]').count()).toBe(1);
    expect(HEAVY_COMMITS).toBe(10_000);
    expect(errors).toEqual([]);
  });

  test('arrow keys walk the list; Enter opens the commit', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openHeavy(page, '?tab=history');
    const grid = historyGrid(page);
    await grid.getByRole('row').first().focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(grid.getByRole('row').nth(2)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(filesGrid(page)).toBeVisible();
    await page.keyboard.press('End');
    const focused = grid.locator('[role="row"]:focus');
    await expect(focused).toHaveCount(1);
    // "End" goes to the last row loaded so far (one page of 60), not to the 10,000th.
    expect(Number(await focused.getAttribute('aria-rowindex'))).toBeGreaterThanOrEqual(60);
  });
});

test.describe('Layout follows the container (AC-10)', () => {
  test('1280: three panes; 1024: two; 768: one with a Back button', async ({ page }) => {
    await openHeavy(page, '?tab=history');
    const panes = (root = page) => root.locator('.dwp-history-body .dwp-split-pane');

    await page.setViewportSize({ width: 1280, height: 720 });
    await historyGrid(page).getByRole('row').first().click();
    await expect(filesGrid(page)).toBeVisible();
    await expect(panes()).toHaveCount(3);

    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(page.locator('.dwp-history-body .dwp-split-pane[data-pane="list"]')).toBeVisible();
    await expect(
      page.locator('.dwp-history-body .dwp-split-pane[data-pane="detail"]'),
    ).toBeVisible();

    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page.locator('.dwp-history-body .dwp-split')).toHaveCount(0);
    // The commit chosen above is still open: the detail has its own Back button.
    await expect(page.getByRole('button', { name: 'Danh sách commit' })).toBeVisible();
    await expect(filesGrid(page)).toBeVisible();
    await page.locator('label.ant-radio-button-wrapper', { hasText: 'Diff' }).click();
    await expect(diffRegion(page).or(page.locator('.dwp-diff').first())).toBeVisible();
    await page.getByRole('button', { name: 'Danh sách commit' }).click();
    await expect(historyGrid(page)).toBeVisible();
    await historyGrid(page).getByRole('row').nth(1).click();
    await expect(filesGrid(page)).toBeVisible();
    await expectNoHorizontalOverflow(page, 'history at 768');
  });

  test('every pane can be hidden and shown again; the choice is remembered', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openHeavy(page, '?tab=history');
    await historyGrid(page).getByRole('row').first().click();
    await expect(filesGrid(page)).toBeVisible();
    const toggles = page.getByRole('group', { name: 'Ẩn hoặc hiện các khung' });
    await toggles.getByRole('button', { name: 'Ẩn / hiện danh sách file' }).click();
    await expect(filesGrid(page)).toBeHidden();
    await page.reload();
    await historyGrid(page).getByRole('row').first().click();
    await expect(filesGrid(page)).toBeHidden();
    await page
      .getByRole('group', { name: 'Ẩn hoặc hiện các khung' })
      .getByRole('button', { name: 'Ẩn / hiện danh sách file' })
      .click();
    await expect(filesGrid(page)).toBeVisible();
    // The divider moves with the arrow keys and reports its position.
    const divider = page.getByRole('separator', { name: /Đổi cỡ: Danh sách commit/ });
    const now = Number(await divider.getAttribute('aria-valuenow'));
    await divider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(divider).toHaveAttribute('aria-valuenow', String(now + 2));
  });
});

// ---------------------------------------------------------------------------
// Responsive + accessibility matrix: the main tabs, dark/light, 1280/1024/768/390.
// ---------------------------------------------------------------------------

const matrixTabs = [
  { name: 'Thay đổi', query: '' },
  { name: 'Lịch sử', query: '?tab=history' },
  { name: 'Nhánh', query: '?tab=branches' },
  { name: 'Stash', query: '?tab=stash' },
  { name: 'Nâng cao', query: '?tab=advanced' },
];

for (const colorScheme of ['dark', 'light'] as const) {
  test(`repository tabs: ${colorScheme} across viewports have no overflow, page scroll or serious axe violations`, async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const errors = captureRuntimeErrors(page);
    const api = new HeavyReposApi();
    await installMock(page, api);
    await page.emulateMedia({ colorScheme });
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      for (const item of matrixTabs) {
        await page.goto(`/repositories/${api.heavyRepo}${item.query}`);
        await expect(page.getByRole('tab', { name: item.name, exact: true })).toHaveAttribute(
          'aria-selected',
          'true',
        );
        await expect(page.getByRole('main')).toBeVisible();
        // Let the tab's first request settle so the checks see data, not a spinner.
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 10_000 });
        const label = `${item.name} ${colorScheme} ${viewport.name}`;
        await expectNoHorizontalOverflow(page, label);
        await expectNoPageScroll(page, label);
        await expectNoSeriousAxeViolations(page, label);
      }
    }
    expect(BIG_FILE).toBeTruthy();
    expect(errors.filter((text) => !/Failed to load resource|404/.test(text))).toEqual([]);
  });
}
