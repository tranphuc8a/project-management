import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  alpha,
  beta,
  captureRuntimeErrors,
  entry,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  installMock,
  makeExecution,
  MockApi,
  viewports,
} from './support';

// FB-C: filter, search, copy, clear, wrap and download of the execution output (Text view), on
// the three screens that host the shared OutputViewer. Everything is mocked: the real-server
// journey is in executions-real.spec.ts.

const T0 = 1_700_000_000_000;

// The first page of a run waits for Vite to transform the app; a loaded machine needs more time.
test.setTimeout(90_000);

const mixed = makeExecution({
  id: 'exec-mixed',
  actionId: 'a-alpha-build',
  actionName: 'Build',
  state: 'failed',
  exitCode: 1,
  endedAt: T0 + 9000,
  durationMs: 8500,
  output: [
    entry(1, 'stdout', 'compiling…\n'),
    entry(2, 'stderr', 'ERROR first failure\n    at build (a.js:1:1)\n'),
    entry(3, 'stdout', 'WARN slow disk\nINFO done\n'),
    entry(4, 'stderr', 'error: boom again\n'),
  ],
});
const colored = makeExecution({
  id: 'exec-colored',
  state: 'succeeded',
  exitCode: 0,
  output: [
    entry(1, 'stdout', '\u001b[32mgreen\u001b[0m text\n'),
    entry(2, 'stdout', 'half a li'),
    entry(3, 'stdout', 'ne\nprogress 10%\rprogress 100%\n'),
  ],
});

function seeded(...executions: ReturnType<typeof makeExecution>[]) {
  const api = new MockApi(structuredClone([alpha, beta]));
  api.seed(...executions);
  return api;
}

const log = (page: Page) => page.getByRole('log', { name: 'Output' });
const lines = (page: Page) => log(page).locator('.dwp-output-line');

test.describe('output viewer: line model', () => {
  test('chunks become lines; escapes and carriage returns never reach the screen', async ({
    page,
  }) => {
    await installMock(page, seeded(colored));
    await page.goto('/executions/exec-colored');
    await expect(lines(page)).toHaveCount(3);
    await expect(lines(page).nth(0)).toContainText('green text');
    await expect(lines(page).nth(0)).not.toContainText('[32m');
    await expect(lines(page).nth(1)).toContainText('half a line');
    await expect(lines(page).nth(2)).toHaveText(/progress 100%$/);
    await expect(lines(page).nth(2)).not.toContainText('progress 10%');
  });
});

test.describe('output viewer: filter', () => {
  test('filters by level, by text, by regular expression, inverted, and clears', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    await installMock(page, seeded(mixed));
    await page.goto('/executions/exec-mixed');
    await expect(lines(page)).toHaveCount(6);

    await page.getByRole('button', { name: 'Lọc output' }).click();
    const bar = page.getByRole('group', { name: 'Bộ lọc output' });
    await expect(bar.getByRole('status')).toHaveText('6/6 dòng');

    // Levels: error also takes the indented stack frame that follows an error line.
    await bar.getByRole('button', { name: 'Error', exact: true }).click();
    await expect(lines(page)).toHaveCount(3);
    await expect(bar.getByRole('status')).toHaveText('3/6 dòng');
    await bar.getByRole('button', { name: 'Warn', exact: true }).click();
    await expect(lines(page)).toHaveCount(4);
    await bar.getByRole('button', { name: 'Error', exact: true }).click();
    await bar.getByRole('button', { name: 'Warn', exact: true }).click();
    await expect(lines(page)).toHaveCount(6);

    // Text (case-insensitive by default).
    const text = bar.getByRole('textbox', { name: 'Lọc theo nội dung dòng' });
    await text.fill('BOOM');
    await expect(lines(page)).toHaveCount(1);
    await expect(lines(page).first()).toContainText('error: boom again');
    await bar.getByRole('button', { name: 'Phân biệt hoa/thường' }).click();
    await expect(lines(page)).toHaveCount(0);
    await expect(log(page)).toContainText('không có dòng nào khớp bộ lọc');
    await bar.getByRole('button', { name: 'Phân biệt hoa/thường' }).click();

    // Regular expression, then inverted.
    await text.fill('^(WARN|INFO)');
    await expect(lines(page)).toHaveCount(0);
    await bar.getByRole('button', { name: 'Dùng biểu thức chính quy' }).click();
    await expect(lines(page)).toHaveCount(2);
    await bar.getByRole('button', { name: 'Đảo: ẩn các dòng khớp' }).click();
    await expect(lines(page)).toHaveCount(4);

    // A pattern that cannot run is explained and filters nothing.
    await bar.getByRole('button', { name: 'Đảo: ẩn các dòng khớp' }).click();
    await text.fill('(');
    await expect(bar.getByRole('alert')).toContainText('không hợp lệ');
    await expect(lines(page)).toHaveCount(6);
    await text.fill('(a+)+$');
    await expect(bar.getByRole('alert')).toContainText('lồng nhau');
    await expect(lines(page)).toHaveCount(6);

    await text.fill('boom');
    await bar.getByRole('button', { name: 'Bỏ bộ lọc' }).click();
    await expect(lines(page)).toHaveCount(6);
    await expect(text).toHaveValue('');
    expect(errors).toEqual([]);
  });

  test('the channel filter still works next to the new filters and counts lines', async ({
    page,
  }) => {
    await installMock(page, seeded(mixed));
    await page.goto('/executions/exec-mixed');
    await page.getByText('stderr (3)', { exact: true }).click();
    await expect(lines(page)).toHaveCount(3);
    await expect(log(page).locator('.is-stdout')).toHaveCount(0);
    await page.getByText('stdout (3)', { exact: true }).click();
    await expect(lines(page)).toHaveCount(3);
    await page.getByText(/^Tất cả \(6\)$/).click();
    await expect(lines(page)).toHaveCount(6);
  });
});

test.describe('output viewer: search', () => {
  test('Ctrl+Shift+S opens it; matches are marked and the current one moves', async ({ page }) => {
    await installMock(page, seeded(mixed));
    await page.goto('/executions/exec-mixed');
    await expect(lines(page)).toHaveCount(6);
    await log(page).focus();
    await page.keyboard.press('Control+Shift+S');
    const search = page.getByRole('search', { name: 'Tìm kiếm trong output' });
    await expect(search).toBeVisible();
    const input = search.getByRole('textbox', { name: 'Từ khóa tìm kiếm' });
    await expect(input).toBeFocused();

    await input.fill('error');
    await expect(search.getByRole('status')).toContainText('Kết quả 1/2');
    await expect(log(page).locator('mark.dwp-output-mark')).toHaveCount(2);
    await expect(log(page).locator('[data-current-match="true"]')).toHaveCount(1);
    await expect(log(page).locator('[data-current-match="true"]')).toHaveText('ERROR');

    await input.press('Enter');
    await expect(search.getByRole('status')).toContainText('Kết quả 2/2');
    await expect(log(page).locator('[data-current-match="true"]')).toHaveText('error');
    await input.press('Shift+Enter');
    await expect(search.getByRole('status')).toContainText('Kết quả 1/2');
    await search.getByRole('button', { name: 'Kết quả trước' }).click();
    await expect(search.getByRole('status')).toContainText('Kết quả 2/2');

    await search.getByRole('button', { name: 'Phân biệt hoa/thường khi tìm' }).click();
    await expect(search.getByRole('status')).toContainText('Kết quả 1/1');
    await input.fill('nothing like this');
    await expect(search.getByRole('status')).toContainText('Không có kết quả');
    await expect(log(page).locator('mark')).toHaveCount(0);

    await input.press('Escape');
    await expect(search).toBeHidden();
    await expect(log(page).locator('mark')).toHaveCount(0);
  });
});

test.describe('output viewer: clear screen', () => {
  test('clears only the view, survives a reload, and can be undone', async ({ page }) => {
    const api = seeded(mixed);
    await installMock(page, api);
    await page.goto('/executions/exec-mixed');
    await expect(lines(page)).toHaveCount(6);

    await page.getByRole('button', { name: 'Xóa màn hình' }).click();
    await expect(lines(page)).toHaveCount(0);
    const banner = page.getByRole('status').filter({ hasText: 'Đã xóa màn hình đến dòng #4' });
    await expect(banner).toBeVisible();
    // The server log is untouched and still offered.
    expect(api.requests.some((request) => request.method === 'DELETE')).toBe(false);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Hiện lại' })).toBeVisible();
    await expect(lines(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'Hiện lại' }).click();
    await expect(lines(page)).toHaveCount(6);
    await expect(page.getByRole('button', { name: 'Hiện lại' })).toHaveCount(0);
  });

  test('new output after a clear is shown', async ({ page }) => {
    const live = makeExecution({
      id: 'exec-live-clear',
      state: 'running',
      output: [entry(1, 'stdout', 'before\n')],
    });
    const api = seeded(live);
    await installMock(page, api);
    await page.goto('/executions/exec-live-clear');
    await expect(lines(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'Xóa màn hình' }).click();
    await expect(lines(page)).toHaveCount(0);
    api.executions.get('exec-live-clear')!.output.push(entry(2, 'stdout', 'after\n'));
    await expect(log(page)).toContainText('after', { timeout: 20_000 });
    await expect(lines(page)).toHaveCount(1);
  });
});

test.describe('output viewer: copy, wrap, download', () => {
  test('copies what is displayed (filtered) and everything in the buffer', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await installMock(page, seeded(mixed));
    await page.goto('/executions/exec-mixed');
    await expect(lines(page)).toHaveCount(6);

    await page.getByRole('button', { name: 'Lọc output' }).click();
    await page
      .getByRole('group', { name: 'Bộ lọc output' })
      .getByRole('textbox', { name: 'Lọc theo nội dung dòng' })
      .fill('boom');
    await page.getByRole('button', { name: 'Sao chép' }).click();
    await page.getByRole('menuitem', { name: 'Phần đang hiển thị (đã lọc)' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Đã sao chép 1 dòng' })).toBeAttached();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('error: boom again\n');

    await page.getByRole('button', { name: 'Sao chép' }).click();
    await page.getByRole('menuitem', { name: 'Toàn bộ trong bộ nhớ trình duyệt' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Đã sao chép 6 dòng' })).toBeAttached();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      [
        'compiling…',
        'ERROR first failure',
        '    at build (a.js:1:1)',
        'WARN slow disk',
        'INFO done',
        'error: boom again',
        '',
      ].join('\n'),
    );
  });

  test('wrap can be turned off and the choice is remembered', async ({ page }) => {
    await installMock(page, seeded(mixed));
    await page.goto('/executions/exec-mixed');
    await expect(log(page)).toHaveAttribute('data-wrap', 'true');
    await page.getByRole('button', { name: 'Ngắt dòng dài' }).click();
    await expect(log(page)).toHaveAttribute('data-wrap', 'false');
    await page.reload();
    await expect(log(page)).toHaveAttribute('data-wrap', 'false');
    await expect(page.getByRole('button', { name: 'Ngắt dòng dài' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  test('downloads the filtered lines as plain text, and offers the full server log', async ({
    page,
  }) => {
    await installMock(page, seeded(colored));
    await page.goto('/executions/exec-colored');
    await expect(lines(page)).toHaveCount(3);
    await page.getByRole('button', { name: 'Tải log' }).click();
    await expect(page.getByRole('menuitem', { name: 'Log gốc đầy đủ (từ server)' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Log gốc đầy đủ (từ server)' })).toHaveAttribute(
      'href',
      '/api/v1/executions/exec-colored/log',
    );
    const downloaded = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Phần đang hiển thị (văn bản thuần)' }).click();
    const download = await downloaded;
    expect(download.suggestedFilename()).toBe('execution-exec-colored-visible.txt');
    const path = await download.path();
    expect(await readFile(path, 'utf8')).toBe('green text\nhalf a line\nprogress 100%\n');
  });
});

test.describe('output viewer: layout and accessibility', () => {
  for (const viewport of viewports) {
    test(`filter and search rows fit at ${viewport.name}px and pass axe`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await installMock(page, seeded(mixed));
      await page.goto('/executions/exec-mixed');
      await expect(lines(page)).toHaveCount(6);
      await page.getByRole('button', { name: 'Lọc output' }).click();
      await page.getByRole('button', { name: 'Tìm trong output' }).click();
      await expect(page.getByRole('search', { name: 'Tìm kiếm trong output' })).toBeVisible();
      await expectNoHorizontalOverflow(page, `output toolbar ${viewport.name}`);
      await expectNoSeriousAxeViolations(page, `output toolbar ${viewport.name}`);
    });
  }
});
