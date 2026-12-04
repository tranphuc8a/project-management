import { expect, test, type Page } from '@playwright/test';
import { makeGitFixture } from './environments-git-support';
import { BIG_FILE, HeavyReposApi } from './repos-heavy-support';
import { ReposApi } from './repos-support';
import { alpha, beta, gamma, installMock } from './support';

// LR-5c/5d of docs/design/10-layout-redesign.md for the Repository page: side-by-side diff, files
// marked with Space and staged together, the next diff fetched ahead, the conflict tab opening by
// itself, and Focus on the Git workbench. Mocked API.

test.describe.configure({ timeout: 180_000 });

function seeded() {
  const api = new ReposApi([structuredClone(alpha), structuredClone(beta), structuredClone(gamma)]);
  api.addRepo({ id: 'r-alpha', name: 'alpha-web', path: alpha.path });
  api.seedRepo('r-alpha', makeGitFixture());
  return api;
}

async function openRepo(page: Page, id = 'r-alpha') {
  await page.goto(`/repositories/${id}`);
  await expect(page.getByRole('tablist', { name: /^Git của / })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.dwp-repobar-name')).toBeVisible();
}

const grid = (page: Page) => page.getByRole('grid', { name: 'Danh sách file thay đổi' });
const fileRow = (page: Page, name: RegExp | string) =>
  grid(page).locator('.dwp-cfile-select').filter({ hasText: name });
const splitToggle = (page: Page) => page.getByRole('button', { name: 'Diff 2 cột (cũ | mới)' });
const gitCalls = (api: ReposApi, method: string, rest: string) =>
  api.calls(method, new RegExp(`^/repos/r-alpha/git/${rest}$`));

test.describe('diff layout', () => {
  test('the switch lays a diff out in two columns, old | new, and remembers the choice', async ({
    page,
  }) => {
    await installMock(page, seeded());
    await openRepo(page);
    await fileRow(page, /app\.ts/).click();
    await expect(page.locator('.dwp-diff-line.is-add').first()).toBeVisible();
    await expect(page.locator('.dwp-diff-split')).toHaveCount(0);

    await splitToggle(page).click();
    await expect(splitToggle(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.dwp-diff-split').first()).toBeVisible();
    // Removed on the left, added on the right of the same row.
    const changed = page.locator('.dwp-diff-split').filter({ has: page.locator('.is-del') });
    await expect(changed.first().locator('.dwp-diff-half.is-del')).toContainText('const a = 1;');
    await expect(changed.first().locator('.dwp-diff-half.is-add')).toContainText('const a = 2;');
    // The extra added line has an empty left half.
    await expect(page.locator('.dwp-diff-half.is-empty').first()).toBeAttached();

    await page.reload();
    await expect(splitToggle(page)).toHaveAttribute('aria-pressed', 'true');
    await splitToggle(page).click();
    await expect(page.locator('.dwp-diff-split')).toHaveCount(0);
  });
});

test.describe('marking files', () => {
  test('Space marks files, Stage N sends exactly those paths and the marks go away', async ({
    page,
  }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await fileRow(page, /app\.ts/).click();
    await page.keyboard.press('Space');
    await expect(page.getByRole('status').filter({ hasText: '1 file đã đánh dấu' })).toBeVisible();
    // Space marks; it does not "click" the row.
    await page.keyboard.press('ArrowDown');
    await expect(fileRow(page, /old\.ts/)).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.getByRole('status').filter({ hasText: '2 file đã đánh dấu' })).toBeVisible();
    await page.getByRole('button', { name: 'Stage 2', exact: true }).click();
    await expect.poll(() => gitCalls(api, 'POST', 'stage').length).toBe(1);
    expect(gitCalls(api, 'POST', 'stage')[0]?.body).toEqual({
      paths: ['src/app.ts', 'src/old.ts'],
    });
    await expect(page.getByText(/file đã đánh dấu/)).toHaveCount(0);
  });

  test('Shift+arrows mark a range, Esc clears, Ctrl+click toggles one', async ({ page }) => {
    await installMock(page, seeded());
    await openRepo(page);
    await fileRow(page, /app\.ts/).click();
    await page.keyboard.press('Shift+ArrowDown');
    await expect(page.getByRole('status').filter({ hasText: '2 file đã đánh dấu' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText(/file đã đánh dấu/)).toHaveCount(0);
    await fileRow(page, /notes\.txt/).click({ modifiers: ['Control'] });
    await expect(page.getByRole('status').filter({ hasText: '1 file đã đánh dấu' })).toBeVisible();
    await page.getByRole('button', { name: 'Bỏ chọn' }).click();
    await expect(page.getByText(/file đã đánh dấu/)).toHaveCount(0);
  });
});

test.describe('prefetch', () => {
  test('the diff of the next file is requested before it is selected', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await fileRow(page, /app\.ts/).click();
    await expect
      .poll(() => gitCalls(api, 'GET', 'diff').map((call) => call.search))
      .toEqual(expect.arrayContaining([expect.stringContaining('path=src%2Fold.ts')]));
  });
});

test.describe('conflicts', () => {
  test('the conflict tab opens by itself when conflicts appear, once', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await page.getByRole('tab', { name: 'Lịch sử', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Lịch sử', selected: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Xung đột', exact: true })).toHaveCount(0);

    api.repo('r-alpha').conflicts = [{ path: 'src/clash.ts', code: 'UU' }];
    api.touchRepo('r-alpha');
    await page.getByRole('button', { name: /^Làm mới/ }).click();
    await expect(page.getByRole('tab', { name: 'Xung đột', selected: true })).toBeVisible();
    await expect(page.getByText(/đã mở tab Xung đột/)).toBeVisible();

    // The user can leave the tab and it does not jump back while the conflicts stay.
    await page.getByRole('tab', { name: 'Thay đổi', exact: true }).click();
    await page.getByRole('button', { name: /^Làm mới/ }).click();
    await expect(page.getByRole('tab', { name: 'Thay đổi', selected: true })).toBeVisible();
  });
});

test.describe('Focus on the Git workbench', () => {
  async function focusOn(page: Page) {
    await page.keyboard.press('Control+Shift+F');
    await expect(page.locator('.dwp-app-layout')).toHaveAttribute('data-view', 'focus');
  }

  test('the panes fill the window and the page does not scroll', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const api = new HeavyReposApi();
    await installMock(page, api);
    await openRepo(page, api.heavyRepo);
    await page
      .getByRole('grid', { name: 'Danh sách file thay đổi' })
      .locator('.dwp-cfile-select')
      .filter({ hasText: BIG_FILE.split('/').at(-1) ?? '' })
      .click();
    const before = await page.locator('.dwp-diff.is-fill').first().boundingBox();
    await focusOn(page);
    await expect(page.locator('.dwp-topbar')).toBeHidden();
    const measure = await page.evaluate(() => {
      const box = document.querySelector('.dwp-changes-tab')?.getBoundingClientRect();
      const diff = document.querySelector('.dwp-diff.is-fill')?.getBoundingClientRect();
      return {
        scroll: document.documentElement.scrollHeight,
        inner: window.innerHeight,
        tabBottom: box?.bottom ?? 0,
        diffHeight: diff?.height ?? 0,
      };
    });
    console.log(
      `Focus @1280x720: diff body ${Math.round(before?.height ?? 0)}px -> ${Math.round(measure.diffHeight)}px, workbench bottom ${Math.round(measure.tabBottom)}px of ${measure.inner}px`,
    );
    expect(measure.scroll).toBeLessThanOrEqual(measure.inner);
    expect(measure.tabBottom).toBeGreaterThanOrEqual(measure.inner - 8);
    expect(measure.diffHeight).toBeGreaterThan((before?.height ?? 0) + 40);
    await page.keyboard.press('Escape');
    await expect(page.locator('.dwp-app-layout')).toHaveAttribute('data-view', 'normal');
  });

  test('History and Stash also fill the window in Focus', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const api = seeded();
    await installMock(page, api);
    await openRepo(page);
    await focusOn(page);
    for (const name of ['Lịch sử', 'Stash']) {
      await page.getByRole('tab', { name, exact: true }).click();
      await expect(page.getByRole('tab', { name, selected: true })).toBeVisible();
      const measure = await page.evaluate(() => ({
        scroll: document.documentElement.scrollHeight,
        inner: window.innerHeight,
        bottom: document.querySelector('.dwp-repo-tabs')?.getBoundingClientRect().bottom ?? 0,
      }));
      expect(measure.scroll, name).toBeLessThanOrEqual(measure.inner);
      expect(measure.bottom, name).toBeGreaterThanOrEqual(measure.inner - 8);
    }
  });
});
