import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  advancedUrl,
  conflictFile,
  GitAdvancedApi,
  idleState,
  REPO_ID,
  sha,
} from './git-advanced-support';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  installMock,
  viewports,
} from './support';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Several flows here drive many steps (dialogs, forms, reloads) against a dev server.
test.describe.configure({ timeout: 120_000 });

const MERGE = sha('a3c0de1');
const FEATURE_TIP = sha('b2f00d2');

async function open(page: Page, api: GitAdvancedApi, tab?: string) {
  await installMock(page, api);
  await page.goto(advancedUrl());
  if (tab) await page.getByRole('tab', { name: tab, exact: true }).click();
}

async function openGraph(page: Page, api: GitAdvancedApi) {
  await open(page, api);
  await expect(page.getByRole('grid', { name: 'Đồ thị lịch sử commit' })).toBeVisible();
}

const rows = (page: Page) => page.getByRole('row').filter({ has: page.locator('svg') });
const rowOf = (page: Page, text: string | RegExp) =>
  page.getByRole('grid', { name: 'Đồ thị lịch sử commit' }).getByRole('row', { name: text });

async function chooseSelect(scope: Locator, page: Page, option: string | RegExp) {
  await scope.click();
  // The newest open dropdown: a previous one may still be fading out.
  await page
    .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
    .last()
    .locator('.ant-select-item-option')
    .filter({ hasText: option })
    .first()
    .click();
}

/** The operation switcher is a group of radio *buttons*: click the label, not the hidden input. */
async function pickSection(page: Page, name: string) {
  await page
    .locator('.dwp-adv-sections label')
    .filter({ hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
    .click();
}

const executeCalls = (api: GitAdvancedApi) =>
  api.calls('POST', new RegExp(`^/repos/${REPO_ID}/git/operations/execute$`));
const describeCalls = (api: GitAdvancedApi) =>
  api.calls('POST', new RegExp(`^/repos/${REPO_ID}/git/operations/describe$`));
const post = (api: GitAdvancedApi, route: string) =>
  api.calls('POST', new RegExp(`^/repos/${REPO_ID}/git/${route}$`));

async function openCommitMenu(page: Page, item: string) {
  await page.getByRole('button', { name: /^Hành động với commit/ }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------

test.describe('history graph', () => {
  test('draws lanes, ref chips with words, and the legend for a branching history', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new GitAdvancedApi([]);
    await openGraph(page, api);

    await expect(rows(page)).toHaveCount(6);
    // Ref chips name their kind in words: HEAD, branch, remote, "tag: …".
    const top = rowOf(page, /Merge branch feature/);
    await expect(top.locator('[data-ref-kind="head"]')).toHaveText('HEAD');
    await expect(top.locator('[data-ref-kind="branch"]')).toHaveText('main');
    await expect(rowOf(page, /dựng khung/)).toHaveCount(1);
    await expect(page.locator('[data-ref-kind="tag"]')).toHaveText('tag: v1.0');
    await expect(page.locator('[data-ref-kind="remote"]')).toHaveText('origin/main');

    // Lane 0 is a circle, lane 1 a square (a path); the merge commit has a second, outer ring.
    await expect(top.locator('svg circle')).toHaveCount(2);
    const feature = rowOf(page, /thêm ô tìm kiếm/);
    await expect(feature).toHaveAttribute('data-lane', '1');
    await expect(feature.locator('svg path').last()).toHaveAttribute('d', /h\d/);
    // Every row's accessible name carries lane, merge and ref information (not only colour).
    await expect(top).toHaveAccessibleName(/làn A.*commit gộp 2 cha.*nhãn HEAD, main/);

    // The lane key lives behind a button (a popover) so it takes no room in the list.
    await page.getByRole('button', { name: 'Chú thích làn' }).click();
    const legend = page.getByRole('list', { name: 'Chú thích làn của đồ thị' });
    await expect(legend).toContainText('Làn A');
    await expect(legend).toContainText('Làn B');
    await expect(legend).toContainText('Vòng đôi = commit merge');
    expect(errors).toEqual([]);
  });

  test('selecting a commit shows metadata, changed files with letters and words, and the diff', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    await openGraph(page, api);
    await rowOf(page, /thêm ô tìm kiếm/).click();

    // The middle pane: subject, sha, then the files the commit changed (the answer to "what changed").
    const detail = page.getByRole('region', { name: /^Chi tiết commit b2f00d2/ });
    await expect(
      detail.getByRole('heading', { level: 3, name: 'feat: thêm ô tìm kiếm' }),
    ).toBeVisible();
    await expect(detail.getByText('b2f00d2', { exact: true })).toBeVisible();
    // Author, full hash and parents are one fold away.
    await detail.getByRole('button', { name: 'Thông tin commit' }).click();
    await expect(detail.getByText(FEATURE_TIP)).toBeVisible();
    await expect(detail.getByText('Dev Two <dev@example.com>')).toBeVisible();

    const files = detail.getByRole('grid', { name: 'File thay đổi của commit' });
    await expect(files.getByRole('row')).toHaveCount(4);
    // Status is text as well as a letter.
    await expect(files.getByRole('button', { name: /^Thêm: src\/search.ts/ })).toBeVisible();
    await expect(files.getByRole('button', { name: /^Sửa: README.md/ })).toBeVisible();
    await expect(
      files.getByRole('button', { name: /^Đổi tên: old\/legacy.ts → old\/name.ts/ }),
    ).toBeVisible();
    await expect(detail.getByText('4 file', { exact: false }).first()).toBeVisible();

    // The first file is selected and its diff (a pane of its own) shows added lines with a "+" sign.
    await expect(files.locator('[aria-current="true"]')).toHaveCount(1);
    await expect(page.locator('.dwp-diff-line.is-add').first()).toContainText(
      'export function search',
    );
    await expect(page.locator('.dwp-diff-line.is-add .dwp-diff-sym').first()).toHaveText('+');
    await files.getByRole('button', { name: /^Sửa: README.md/ }).click();
    await expect(page.locator('.dwp-diff-line.is-del .dwp-diff-sym').first()).toHaveText('-');
    await files.getByRole('button', { name: /logo.png/ }).click();
    await expect(page.getByText('File nhị phân').first()).toBeVisible();
  });

  test('a truncated diff is announced', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.truncatedSha = FEATURE_TIP;
    await openGraph(page, api);
    await rowOf(page, /thêm ô tìm kiếm/).click();
    await expect(page.getByText('Diff quá lớn nên đã bị cắt')).toBeVisible();
  });

  test('keyboard: roving tabindex, arrows move, Enter opens the commit', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    await openGraph(page, api);
    const grid = page.getByRole('grid', { name: 'Đồ thị lịch sử commit' });
    // Exactly one row is in the tab order.
    await expect(grid.locator('[role="row"][tabindex="0"]')).toHaveCount(1);
    await expect(grid.locator('[role="row"][tabindex="-1"]')).toHaveCount(5);

    await grid.getByRole('row').first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(rowOf(page, /thêm ô tìm kiếm/)).toBeFocused();
    await expect(rowOf(page, /thêm ô tìm kiếm/)).toHaveAttribute('tabindex', '0');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('region', { name: /^Chi tiết commit b2f00d2/ })).toBeVisible();
    await expect(rowOf(page, /thêm ô tìm kiếm/)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(rowOf(page, /khởi tạo dự án/)).toBeFocused();
    await page.keyboard.press('Home');
    await expect(rowOf(page, /Merge branch feature/)).toBeFocused();
  });

  test('searching highlights matches on the loaded commits and steps through them', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    await openGraph(page, api);
    await page.getByLabel('Tìm commit theo nội dung, tác giả hoặc sha').fill('dev two');
    await expect(page.getByText('2 commit khớp trong 6 commit đã tải.')).toBeVisible();
    await expect(page.locator('.dwp-adv-row.is-match')).toHaveCount(2);
    await page.getByRole('button', { name: 'Sau', exact: true }).click();
    await page.getByLabel('Tìm commit theo nội dung, tác giả hoặc sha').fill('zzz');
    await expect(page.getByText('Không có commit nào khớp trong 6 commit đã tải.')).toBeVisible();
  });

  test('pages with a cursor and loads more on demand', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.seedLong(130);
    await openGraph(page, api);
    const grid = page.getByRole('grid', { name: 'Đồ thị lịch sử commit' });
    await expect(grid).toHaveAttribute('aria-rowcount', '60');
    await expect(page.getByText('Đã tải 60 commit.')).toBeVisible();
    // The list is windowed: a screenful of rows is in the DOM, not all 60.
    expect(await rows(page).count()).toBeLessThan(60);

    await page.getByRole('button', { name: 'Tải thêm commit' }).click();
    await expect(grid).toHaveAttribute('aria-rowcount', '120');
    await page.getByRole('button', { name: 'Tải thêm commit' }).click();
    await expect(grid).toHaveAttribute('aria-rowcount', '130');
    await expect(page.getByText('Đã tải toàn bộ 130 commit.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tải thêm commit' })).toHaveCount(0);

    const graphCalls = api.calls('GET', new RegExp(`^/repos/${REPO_ID}/git/graph$`));
    expect(graphCalls[0]?.search).not.toContain('cursor');
    expect(graphCalls[1]?.search).toContain('cursor=o%3A60');
    expect(graphCalls[2]?.search).toContain('cursor=o%3A120');
  });

  test('a stale cursor offers to reload from the first page', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.seedLong(130);
    api.staleGraph = true;
    await openGraph(page, api);
    await page.getByRole('button', { name: 'Tải thêm commit' }).click();
    await expect(page.getByText(/đã thay đổi kể từ khi tải trang đầu/)).toBeVisible();
    await page.getByRole('button', { name: 'Tải lại từ đầu' }).click();
    await expect(page.getByRole('grid', { name: 'Đồ thị lịch sử commit' })).toHaveAttribute(
      'aria-rowcount',
      '60',
    );
  });

  test('compares two commits through the action menu', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    await openGraph(page, api);
    await rowOf(page, /chore: cập nhật phụ thuộc/).click();
    await openCommitMenu(page, 'Đặt làm điểm so sánh');
    await expect(rowOf(page, /chore: cập nhật phụ thuộc.*điểm so sánh/)).toBeVisible();

    await rowOf(page, /Merge branch feature/).click();
    await page.getByRole('button', { name: /^So sánh với a1c0de1/ }).click();
    const panel = page.getByRole('region', { name: 'So sánh hai commit hoặc ref' });
    await expect(panel.getByText(/hơn .* 2 commit và kém 1 commit/)).toBeVisible();
    await expect(panel.getByText('Điểm chung:', { exact: false })).toBeVisible();
    await expect(
      panel.getByRole('list', { name: 'Commit chỉ có ở head' }).getByRole('listitem'),
    ).toHaveCount(2);
    await expect(panel.getByRole('grid', { name: 'File khác biệt giữa hai bên' })).toBeVisible();
    const compare = api.calls('GET', new RegExp(`^/repos/${REPO_ID}/git/compare$`));
    expect(compare.at(-1)?.search).toContain(`base=${sha('a1c0de1')}`);
    expect(compare.at(-1)?.search).toContain(`head=${MERGE}`);
    await page.getByRole('button', { name: 'Quay lại chi tiết commit' }).click();
    await expect(page.getByRole('region', { name: /^Chi tiết commit a3c0de1/ })).toBeVisible();
  });

  test('checkout, branch, tag, cherry-pick and revert from a commit', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    await openGraph(page, api);
    await rowOf(page, /sửa lỗi chính tả/).click();

    await openCommitMenu(page, 'Checkout commit này (detached HEAD)');
    await expect(page.getByText(/Đã chuyển sang a2c0de2/).first()).toBeVisible();
    expect(executeCalls(api).at(-1)?.body).toEqual({ operation: 'checkout', ref: sha('a2c0de2') });

    await openCommitMenu(page, 'Tạo nhánh tại đây…');
    const branchDialog = page.getByRole('dialog', { name: 'Tạo nhánh tại a2c0de2' });
    await branchDialog.getByLabel('Tên nhánh').fill('hotfix');
    await branchDialog.getByRole('checkbox').check();
    await branchDialog.getByRole('button', { name: 'Tạo nhánh', exact: true }).click();
    await expect(branchDialog).toBeHidden();
    expect(executeCalls(api).at(-1)?.body).toEqual({
      operation: 'createBranch',
      name: 'hotfix',
      from: sha('a2c0de2'),
      checkout: true,
    });

    await openCommitMenu(page, 'Tạo tag tại đây…');
    const tagDialog = page.getByRole('dialog', { name: 'Tạo tag tại a2c0de2' });
    await tagDialog.getByLabel('Tên tag').fill('v1.1');
    await tagDialog.getByRole('button', { name: 'Tạo tag', exact: true }).click();
    expect(executeCalls(api).at(-1)?.body).toEqual({
      operation: 'tagCreate',
      name: 'v1.1',
      ref: sha('a2c0de2'),
    });

    await openCommitMenu(page, 'Cherry-pick vào nhánh hiện tại');
    expect(post(api, 'cherry-pick').at(-1)?.body).toEqual({
      shas: [sha('a2c0de2')],
      noCommit: false,
    });
    await openCommitMenu(page, 'Revert commit này');
    expect(post(api, 'revert').at(-1)?.body).toEqual({ sha: sha('a2c0de2'), noCommit: false });
    // The graph reloads: the new commits sit on top.
    await expect(rowOf(page, /Revert a2c0de2/)).toBeVisible();
  });

  test('a merge commit asks which parent is the mainline', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    await openGraph(page, api);
    await rowOf(page, /Merge branch feature/).click();
    await openCommitMenu(page, 'Cherry-pick vào nhánh hiện tại');
    const dialog = page.getByRole('dialog', { name: 'Cherry-pick commit merge a3c0de1' });
    await expect(dialog).toContainText('2 cha');
    await dialog.getByRole('spinbutton').fill('2');
    await dialog.getByRole('button', { name: 'Cherry-pick', exact: true }).click();
    expect(post(api, 'cherry-pick').at(-1)?.body).toEqual({
      shas: [MERGE],
      noCommit: false,
      mainline: 2,
    });
  });

  test('reset from a commit is destructive: describe, consequences, token, then execute', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    await openGraph(page, api);
    await rowOf(page, /sửa lỗi chính tả/).click();
    await page.getByRole('button', { name: /^Hành động với commit/ }).click();
    await page.getByRole('menuitem', { name: /Reset nhánh hiện tại về đây/ }).click();
    await page.getByRole('menuitem', { name: /^Hard:/ }).click();

    const dialog = page.getByRole('dialog', { name: /Xác nhận: Reset cứng/ });
    // The server says all of this in English; the dialog must read Vietnamese.
    await expect(dialog).toContainText('Reset cứng (--hard) nhánh hiện tại về');
    await expect(dialog).toContainText('(a2c0de2)');
    await expect(dialog).toContainText(
      '2 commit sẽ không còn nằm trên nhánh hiện tại (chỉ cứu lại được qua reflog):',
    );
    await expect(dialog).toContainText(
      'File chưa theo dõi được giữ nguyên, trừ khi commit đích có chứa chúng.',
    );
    await expect(dialog).not.toContainText(/will no longer|Hard-reset|recoverable only/);
    // The dialog does not promise an undo button it does not have.
    await expect(dialog).toContainText('Portal không có nút hoàn tác. Xem phần Hậu quả');
    // No execute until the user confirms.
    expect(executeCalls(api)).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Reset cứng (reset --hard)' }).click();
    await expect(dialog).toBeHidden();
    const call = executeCalls(api).at(-1);
    expect(call?.body).toMatchObject({
      operation: 'resetHard',
      ref: sha('a2c0de2'),
      confirmation: { token: 'tok-1' },
    });
    // The graph now starts at the reset target.
    await expect(rowOf(page, /Merge branch feature/)).toHaveCount(0);
  });

  test('loading, error with retry, and empty states', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.graphLatencyMs = 700;
    api.graphFailures = 1;
    await open(page, api);
    await expect(page.getByText('Đang tải đồ thị commit')).toBeVisible();
    await expect(page.getByText('Không tải được đồ thị commit')).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(rows(page)).toHaveCount(6);

    const empty = new GitAdvancedApi([]);
    empty.commits = [];
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await installMock(page, empty);
    await page.goto(advancedUrl());
    await expect(page.getByText('Chưa có commit nào')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Repository state banner, merge and conflicts
// ---------------------------------------------------------------------------

test.describe('merge conflict flow', () => {
  test('a conflicting merge leaves the repository merging, locks writes and offers a way out', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    await open(page, api, 'Thao tác');
    await page.getByLabel('Nhánh nguồn').fill(api.conflictRef);
    await page.getByRole('button', { name: 'Merge', exact: true }).last().click();

    // The failure says what happened; the banner shows the state and the way out.
    await expect(page.getByText('Thao tác dừng vì xung đột')).toBeVisible();
    const banner = page.getByRole('region', { name: 'Trạng thái repository' });
    await expect(banner).toContainText('Repository đang merge');
    await expect(banner).toContainText('Còn file xung đột');
    await expect(banner.getByRole('button', { name: 'Tiếp tục merge' })).toBeDisabled();
    await expect(banner.getByRole('button', { name: 'Hủy merge' })).toBeEnabled();
    // Writes are locked with the reason in words, not hidden.
    await expect(page.getByText('Thao tác ghi đang bị khóa')).toBeVisible();
    // While the whole repository refreshes the submit button shows a spinner, and antd then adds
    // "loading" to its accessible name; wait for the settled state instead of racing it.
    await expect(page.getByRole('button', { name: 'Merge', exact: true }).last()).toBeDisabled({
      timeout: 30_000,
    });

    // Nothing aborted by itself.
    expect(post(api, 'abort')).toHaveLength(0);

    await banner.getByRole('button', { name: 'Mở tab Xung đột' }).click();
    await expect(page.getByRole('tab', { name: 'Xung đột', selected: true })).toBeVisible();
    await expect(page.getByText('Còn 1 file xung đột')).toBeVisible();
  });

  test('resolve ours, theirs and by hand, then continue', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.startMerge([
      conflictFile('src/a.ts'),
      conflictFile('src/b.ts'),
      conflictFile('src/c.ts', { kind: 'deleted-by-us', code: 'DU' }),
    ]);
    await open(page, api, 'Xung đột');

    await expect(page.getByText('Còn 3 file xung đột')).toBeVisible();
    await expect(page.getByText(/“ours” = main \(nhánh hiện tại\)/).first()).toBeVisible();
    // Three sides side by side.
    const resolver = page.getByRole('region', { name: 'Giải quyết xung đột src/a.ts' });
    await expect(resolver.getByLabel('Nội dung Ours của src/a.ts')).toContainText('reduce');
    await expect(resolver.getByLabel('Nội dung Theirs của src/a.ts')).toContainText('map');
    await expect(resolver.getByLabel('Nội dung Base (tổ tiên chung) của src/a.ts')).toContainText(
      'return 0',
    );

    await resolver.getByRole('button', { name: 'Lấy ours' }).click();
    expect(post(api, 'resolve').at(-1)?.body).toEqual({
      path: 'src/a.ts',
      resolution: 'ours',
      markResolved: true,
    });
    await expect(page.getByText('Còn 2 file xung đột')).toBeVisible();

    const second = page.getByRole('region', { name: 'Giải quyết xung đột src/b.ts' });
    await second.getByRole('button', { name: 'Lấy theirs' }).click();
    expect(post(api, 'resolve').at(-1)?.body).toEqual({
      path: 'src/b.ts',
      resolution: 'theirs',
      markResolved: true,
    });

    // By hand: markers are flagged and "resolved" stays disabled until they are gone.
    const third = page.getByRole('region', { name: 'Giải quyết xung đột src/c.ts' });
    await expect(
      third.getByRole('button', { name: 'Lấy ours (chấp nhận xóa file)' }),
    ).toBeVisible();
    await third.getByRole('button', { name: 'Sửa tay' }).click();
    const editor = third.getByLabel('Kết quả (sửa tay)');
    await expect(editor).toHaveValue(/<<<<<<< HEAD/);
    await expect(third.getByText('Còn 3 dòng đánh dấu xung đột')).toBeVisible();
    await expect(third.getByText(/Dòng 2, 4, 6/)).toBeVisible();
    const mark = third.getByRole('button', { name: 'Đánh dấu đã giải quyết' });
    await expect(mark).toBeDisabled();
    await editor.fill('export function total(items) {\n  return 42;\n}\n');
    await expect(third.getByText('Không còn dấu xung đột trong kết quả.')).toBeVisible();
    await expect(mark).toBeEnabled();
    await mark.click();
    expect(post(api, 'resolve').at(-1)?.body).toEqual({
      path: 'src/c.ts',
      resolution: 'manual',
      content: 'export function total(items) {\n  return 42;\n}\n',
      markResolved: true,
    });

    await expect(page.getByText('Không có xung đột')).toBeVisible();
    const banner = page.getByRole('region', { name: 'Trạng thái repository' });
    await banner.getByRole('button', { name: 'Tiếp tục merge' }).click();
    await expect(banner).toBeHidden();
    expect(post(api, 'continue')).toHaveLength(1);
    expect(post(api, 'abort')).toHaveLength(0);
  });

  test('leftover markers block "resolved" and point to "save only"', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.startMerge([conflictFile('src/a.ts')]);
    await open(page, api, 'Xung đột');
    const resolver = page.getByRole('region', { name: 'Giải quyết xung đột src/a.ts' });
    await resolver.getByRole('button', { name: 'Sửa tay' }).click();
    const mark = resolver.getByRole('button', { name: 'Đánh dấu đã giải quyết' });
    await expect(mark).toBeDisabled();
    // There is no way to keep markers: the server answers 422 CONFLICT_MARKERS_REMAIN anyway.
    await expect(resolver.getByRole('checkbox')).toHaveCount(0);
    await expect(resolver.getByText('Còn 3 dòng đánh dấu xung đột')).toBeVisible();
    await expect(resolver.getByText(/dùng “Chỉ lưu vào file \(chưa đánh dấu\)”/)).toBeVisible();
    expect(post(api, 'resolve')).toHaveLength(0);
    // The preview paints the marker lines with a text cue.
    await resolver.getByText('Xem trước với dấu xung đột được đánh dấu').click();
    await expect(
      resolver.getByLabel('Xem trước kết quả với dấu xung đột được đánh dấu'),
    ).toContainText('Dấu xung đột');
  });

  test('taking a side with a manual draft open asks first and never drops the draft silently', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    api.startMerge([conflictFile('src/a.ts')]);
    await open(page, api, 'Xung đột');
    const resolver = page.getByRole('region', { name: 'Giải quyết xung đột src/a.ts' });
    await resolver.getByRole('button', { name: 'Sửa tay' }).click();
    const editor = resolver.getByLabel('Kết quả (sửa tay)');
    await editor.fill('bản nháp quý giá của tôi');

    await resolver.getByRole('button', { name: 'Lấy ours' }).click();
    const dialog = page.getByRole('dialog', {
      name: 'Bỏ bản nháp chưa đánh dấu của src/a.ts và lấy ours?',
    });
    await expect(dialog).toContainText('Bản nháp sửa tay chưa đánh dấu đã giải quyết sẽ mất.');
    await expect(dialog).toContainText('kể cả phần đã lưu bằng “Chỉ lưu vào file”');
    await expect(dialog.getByRole('button', { name: 'Giữ nguyên' })).toBeFocused();
    // Nothing has been sent, and the draft is intact.
    expect(post(api, 'resolve')).toHaveLength(0);

    await dialog.getByRole('button', { name: 'Giữ nguyên' }).click();
    await expect(dialog).toBeHidden();
    expect(post(api, 'resolve')).toHaveLength(0);
    await expect(editor).toHaveValue('bản nháp quý giá của tôi');

    // Same for theirs; confirming names the action and then (only then) calls the API.
    await resolver.getByRole('button', { name: 'Lấy theirs' }).click();
    const theirs = page.getByRole('dialog', {
      name: 'Bỏ bản nháp chưa đánh dấu của src/a.ts và lấy theirs?',
    });
    await theirs.getByRole('button', { name: 'Bỏ bản nháp và lấy theirs' }).click();
    await expect(theirs).toBeHidden();
    expect(post(api, 'resolve').at(-1)?.body).toEqual({
      path: 'src/a.ts',
      resolution: 'theirs',
      markResolved: true,
    });
    await expect(page.getByText('Không có xung đột')).toBeVisible();
  });

  test('taking a side without a draft stays one click', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.startMerge([conflictFile('src/a.ts')]);
    await open(page, api, 'Xung đột');
    await page
      .getByRole('region', { name: 'Giải quyết xung đột src/a.ts' })
      .getByRole('button', { name: 'Lấy ours' })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(post(api, 'resolve')).toHaveLength(1);
  });

  test('"save only" stores the draft without marking it resolved', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.startMerge([conflictFile('src/a.ts')]);
    await open(page, api, 'Xung đột');
    const resolver = page.getByRole('region', { name: 'Giải quyết xung đột src/a.ts' });
    await resolver.getByRole('button', { name: 'Sửa tay' }).click();
    await resolver.getByLabel('Kết quả (sửa tay)').fill('<<<<<<< x\nwip\n');
    await resolver.getByRole('button', { name: 'Chỉ lưu vào file (chưa đánh dấu)' }).click();
    expect(post(api, 'resolve').at(-1)?.body).toMatchObject({
      resolution: 'manual',
      markResolved: false,
    });
    await expect(page.getByText('Còn 1 file xung đột')).toBeVisible();
  });

  test('abort states what is lost, defaults to keep, and only then runs', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.startMerge();
    await open(page, api, 'Xung đột');
    const banner = page.getByRole('region', { name: 'Trạng thái repository' });
    await banner.getByRole('button', { name: 'Hủy merge' }).click();
    const dialog = page.getByRole('dialog', { name: 'Hủy merge?' });
    await expect(dialog).toContainText('Phần xung đột bạn đã giải quyết trong lần này sẽ mất.');
    await expect(dialog.getByRole('button', { name: 'Giữ nguyên' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Giữ nguyên' }).click();
    expect(post(api, 'abort')).toHaveLength(0);

    await banner.getByRole('button', { name: 'Hủy merge' }).click();
    await page
      .getByRole('dialog', { name: 'Hủy merge?' })
      .getByRole('button', { name: 'Hủy merge' })
      .click();
    await expect(banner).toBeHidden();
    expect(post(api, 'abort')).toHaveLength(1);
  });

  test('leaving with an unsaved draft asks first', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.startMerge([conflictFile('src/a.ts')]);
    await open(page, api, 'Xung đột');
    const resolver = page.getByRole('region', { name: 'Giải quyết xung đột src/a.ts' });
    await resolver.getByRole('button', { name: 'Sửa tay' }).click();
    await resolver.getByLabel('Kết quả (sửa tay)').fill('bản nháp của tôi');
    await expect(page.getByText('có bản nháp chưa lưu')).toBeVisible();

    await page.getByRole('menuitem', { name: /Tổng quan/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Rời khỏi và bỏ bản nháp?' });
    await expect(dialog).toContainText('src/a.ts');
    await dialog.getByRole('button', { name: 'Ở lại' }).click();
    await expect(page).toHaveURL(/_git-advanced/);
    await expect(resolver.getByLabel('Kết quả (sửa tay)')).toHaveValue('bản nháp của tôi');
  });

  test('a repository mid-operation locks stash and operations with the reason', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    api.startRebase(2, 4);
    await open(page, api, 'Stash');
    await expect(page.getByText('Thao tác ghi đang bị khóa')).toBeVisible();
    await expect(page.getByText(/Repository đang rebase \(bước 2\/4\)/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tạo stash' })).toBeDisabled();
    const banner = page.getByRole('region', { name: 'Trạng thái repository' });
    await expect(banner).toContainText('bước 2/4');
    await expect(banner).toContainText('rebase tương tác');
    await expect(banner).toContainText('ours” = main (nhánh đích)');
    await expect(banner.getByRole('button', { name: 'Bỏ qua commit này' })).toBeEnabled();

    await page.getByRole('tab', { name: 'Thao tác', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Merge', exact: true }).last()).toBeDisabled();
    await banner.getByRole('button', { name: 'Bỏ qua commit này' }).click();
    const dialog = page.getByRole('dialog', { name: 'Bỏ qua commit này?' });
    await expect(dialog).toContainText('thay đổi của nó không có trong kết quả');
    await dialog.getByRole('button', { name: 'Bỏ qua commit', exact: true }).click();
    await expect(banner).toBeHidden();
    expect(post(api, 'skip')).toHaveLength(1);
  });

  test('operations: cherry-pick several shas, revert, commit with sign-off', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    await open(page, api, 'Thao tác');
    await pickSection(page, 'Cherry-pick');
    await page.getByLabel('Commit (mỗi dòng một sha)').fill('abc1234\ndef5678, abc1234');
    await page.getByRole('checkbox', { name: /chưa commit/ }).check();
    await page.getByRole('button', { name: 'Cherry-pick 2 commit' }).click();
    expect(post(api, 'cherry-pick').at(-1)?.body).toEqual({
      shas: ['abc1234', 'def5678'],
      noCommit: true,
    });

    await pickSection(page, 'Revert');
    await page.getByLabel('Commit cần revert').fill('abc1234');
    await page.getByRole('button', { name: 'Revert', exact: true }).last().click();
    expect(post(api, 'revert').at(-1)?.body).toEqual({ sha: 'abc1234', noCommit: false });

    await pickSection(page, 'Commit');
    await page.getByLabel('Message').fill('chore: thử');
    await page.getByRole('checkbox', { name: /Signed-off-by/ }).check();
    await page.getByRole('button', { name: 'Commit', exact: true }).last().click();
    expect(post(api, 'commit').at(-1)?.body).toEqual({ message: 'chore: thử', signoff: true });

    await pickSection(page, 'Merge');
    await page.getByLabel('Nhánh nguồn').fill('feature');
    await page.getByRole('radio', { name: /Chỉ fast-forward/ }).check();
    await page.getByRole('button', { name: 'Merge', exact: true }).last().click();
    await expect(page.getByText(/Không thể fast-forward|Git báo lỗi/).first()).toBeVisible();
  });

  test('amend and reset go through the destructive dialog', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    await open(page, api, 'Thao tác');
    await pickSection(page, 'Amend');
    await page.getByLabel('Message mới (để trống = giữ nguyên)').fill('Thông điệp mới');
    await page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();
    const dialog = page.getByRole('dialog', { name: /Xác nhận: Sửa commit cuối/ });
    await expect(dialog).toContainText('sẽ được thay bằng một commit mới có mã (sha) khác');
    await expect(dialog).toContainText('Sửa commit cuối (amend)');
    await expect(dialog).not.toContainText(/will be replaced|Amend the last/);
    await dialog.getByRole('button', { name: 'Sửa commit cuối (amend)' }).click();
    expect(executeCalls(api).at(-1)?.body).toMatchObject({
      operation: 'amend',
      message: 'Thông điệp mới',
      confirmation: { token: 'tok-1' },
    });

    await pickSection(page, 'Reset');
    await page.getByLabel('Reset về (nhánh, tag hoặc sha)').fill('HEAD~1');
    await page.getByRole('radio', { name: /^Soft/ }).check();
    await page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();
    const reset = page.getByRole('dialog', { name: /Xác nhận: Reset mềm/ });
    await reset.getByRole('button', { name: 'Reset mềm (reset --soft)' }).click();
    expect(executeCalls(api).at(-1)?.body).toMatchObject({ operation: 'resetSoft', ref: 'HEAD~1' });
  });

  test('a stale token makes the user read the new description and confirm again', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    api.expireNextToken = true;
    await open(page, api, 'Thao tác');
    await pickSection(page, 'Reset');
    await page.getByLabel('Reset về (nhánh, tag hoặc sha)').fill('HEAD~1');
    await page.getByRole('radio', { name: /^Hard/ }).check();
    await page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();
    const dialog = page.getByRole('dialog', { name: /Xác nhận: Reset cứng/ });
    await dialog.getByRole('button', { name: 'Reset cứng (reset --hard)' }).click();
    await expect(dialog.getByText('Mô tả đã thay đổi')).toBeVisible();
    await expect(dialog).toContainText('Trạng thái repository đã thay đổi');
    // Not executed, not retried by itself.
    expect(
      executeCalls(api).filter(
        (call) => (call.body as { operation: string }).operation === 'resetHard',
      ),
    ).toHaveLength(1);
    await dialog.getByRole('button', { name: 'Reset cứng (reset --hard)' }).click();
    await expect(dialog).toBeHidden();
    expect(executeCalls(api)).toHaveLength(2);
    expect(
      (executeCalls(api).at(-1)?.body as { confirmation: { token: string } }).confirmation.token,
    ).toBe('tok-2');
  });
});

// ---------------------------------------------------------------------------
// Interactive rebase
// ---------------------------------------------------------------------------

async function openRebaseEditor(page: Page, api: GitAdvancedApi) {
  await open(page, api, 'Thao tác');
  await pickSection(page, 'Rebase -i');
  await page.getByLabel('Rebase lên (onto)').fill('main');
  await page.keyboard.press('Escape'); // close the suggestions so they do not cover the next button
  await page.getByRole('button', { name: 'Tải danh sách commit' }).click();
  await expect(
    page.getByRole('list', { name: 'Danh sách commit của rebase tương tác' }),
  ).toBeVisible();
}

const todoRow = (page: Page, shortSha: string) =>
  page
    .getByRole('list', { name: 'Danh sách commit của rebase tương tác' })
    .getByRole('listitem')
    .filter({ hasText: shortSha });

test.describe('interactive rebase', () => {
  test('lists onto..HEAD oldest first; plain rebase has nothing to describe', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    await openRebaseEditor(page, api);
    const items = page
      .getByRole('list', { name: 'Danh sách commit của rebase tương tác' })
      .getByRole('listitem');
    await expect(items).toHaveCount(4);
    await expect(items.nth(0)).toContainText('A: thêm tính năng');
    await expect(items.nth(3)).toContainText('D: dọn dẹp');
    await expect(page.getByText('Chưa có thay đổi nào so với rebase thường')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' })).toBeDisabled();
  });

  test('reorder, squash and drop: the dialog lists exactly what is dropped, merged and moved', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    await openRebaseEditor(page, api);
    const b = sha('b2b0002');
    const c = sha('c3c0003');
    const d = sha('d4d0004');
    const a = sha('a1a0001');

    // B -> squash, C -> drop, D moves up above B: so B is squashed into D, not into A.
    await chooseSelect(
      todoRow(page, 'b2b0002').getByRole('combobox', { name: 'Hành động của commit b2b0002' }),
      page,
      'squash',
    );
    await chooseSelect(
      todoRow(page, 'c3c0003').getByRole('combobox', { name: 'Hành động của commit c3c0003' }),
      page,
      'drop',
    );
    await todoRow(page, 'd4d0004')
      .getByRole('button', { name: /Đưa commit d4d0004 lên/ })
      .click();
    await todoRow(page, 'd4d0004')
      .getByRole('button', { name: /Đưa commit d4d0004 lên/ })
      .click();

    const items = page
      .getByRole('list', { name: 'Danh sách commit của rebase tương tác' })
      .getByRole('listitem');
    await expect(items.nth(1)).toContainText('D: dọn dẹp');
    await page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();

    const dialog = page.getByRole('dialog', { name: /Xác nhận: Rebase tương tác/ });
    const summary = dialog.getByLabel('Tóm tắt thay đổi lịch sử');
    await expect(summary.getByLabel('Commit bị bỏ')).toContainText('c3c0003');
    await expect(summary.getByLabel('Commit bị bỏ')).toContainText('C: thêm kiểm thử');
    await expect(summary.getByLabel('Commit gộp vào d4d0004')).toContainText('b2b0002');
    await expect(summary).toContainText('Đổi thứ tự');
    await expect(summary).toContainText('mã (sha) mới');
    // The server's own description is shown as well.
    await expect(dialog).toContainText(
      '1 commit sẽ bị bỏ và biến mất khỏi nhánh (chỉ cứu lại được qua reflog):',
    );
    await expect(dialog).toContainText(
      'Rebase tương tác 4 commit lên main: 1 bỏ (drop), 1 gộp (squash/fixup)',
    );
    await expect(dialog).toContainText('1 commit sẽ được gộp vào d4d0004');
    await expect(dialog).toContainText('Thứ tự các commit thay đổi.');
    await expect(dialog).not.toContainText(/will be|Interactive rebase of|commit\(s\)/);
    // The squashed member names its action in Vietnamese, not the bare keyword.
    await expect(summary.getByLabel('Commit gộp vào d4d0004')).toContainText(
      '(squash: gộp cả message)',
    );
    expect(executeCalls(api)).toHaveLength(0);
    expect(describeCalls(api).at(-1)?.body).toMatchObject({
      operation: 'rebaseInteractive',
      onto: 'main',
      onConflict: 'stop',
      todo: [
        { action: 'pick', sha: a },
        { action: 'pick', sha: d },
        { action: 'squash', sha: b },
        { action: 'drop', sha: c },
      ],
    });

    await dialog.getByRole('button', { name: 'Rebase tương tác (rebase -i)' }).click();
    await expect(dialog).toBeHidden();
    expect(executeCalls(api).at(-1)?.body).toMatchObject({
      operation: 'rebaseInteractive',
      confirmation: { token: 'tok-1' },
    });
    await expect(page.getByRole('alert').getByText('Đã rebase tương tác')).toBeVisible();
  });

  test('reword needs a message and the message is sent', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    await openRebaseEditor(page, api);
    await chooseSelect(
      todoRow(page, 'b2b0002').getByRole('combobox', { name: 'Hành động của commit b2b0002' }),
      page,
      'reword',
    );
    const message = todoRow(page, 'b2b0002').getByLabel('Message mới của b2b0002');
    await expect(message).toHaveValue('B: sửa lỗi nhỏ');
    await message.fill('');
    await expect(page.getByText('Commit b2b0002: reword cần message mới.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' })).toBeDisabled();
    await message.fill('B: sửa lỗi rất nhỏ');
    await page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();
    const dialog = page.getByRole('dialog', { name: /Xác nhận: Rebase tương tác/ });
    await expect(dialog.getByLabel('Commit đổi message')).toContainText(
      '“B: sửa lỗi nhỏ” → “B: sửa lỗi rất nhỏ”',
    );
    expect(describeCalls(api).at(-1)?.body).toMatchObject({
      todo: [
        { action: 'pick' },
        { action: 'reword', message: 'B: sửa lỗi rất nhỏ' },
        { action: 'pick' },
        { action: 'pick' },
      ],
    });
  });

  test('squash or fixup as the first commit is refused on the client; keyboard reorders with Alt+Arrow', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    await openRebaseEditor(page, api);
    await chooseSelect(
      todoRow(page, 'a1a0001').getByRole('combobox', { name: 'Hành động của commit a1a0001' }),
      page,
      'fixup',
    );
    await expect(page.getByText(/không được là fixup/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' })).toBeDisabled();
    await page.getByRole('button', { name: 'Đặt lại danh sách' }).click();

    const up = todoRow(page, 'c3c0003').getByRole('button', { name: /Đưa commit c3c0003 lên/ });
    await up.focus();
    await page.keyboard.press('Alt+ArrowUp');
    const items = page
      .getByRole('list', { name: 'Danh sách commit của rebase tương tác' })
      .getByRole('listitem');
    await expect(items.nth(1)).toContainText('C: thêm kiểm thử');
    await expect(items.nth(2)).toContainText('B: sửa lỗi nhỏ');
  });

  test('moving a commit keeps focus on the moved row, announces it, and Alt+Arrow stays on the buttons', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    await openRebaseEditor(page, api);
    const items = page
      .getByRole('list', { name: 'Danh sách commit của rebase tương tác' })
      .getByRole('listitem');

    // Click "down" on the oldest commit: focus follows the commit to its new place.
    const down = todoRow(page, 'a1a0001').getByRole('button', { name: /Đưa commit a1a0001 xuống/ });
    await down.click();
    await expect(items.nth(1)).toContainText('A: thêm tính năng');
    await expect(
      todoRow(page, 'a1a0001').getByRole('button', { name: /Đưa commit a1a0001 xuống/ }),
    ).toBeFocused();
    await expect(
      page.getByRole('status').filter({ hasText: 'Đã chuyển a1a0001 lên vị trí 2/4' }),
    ).toHaveCount(1);

    // Keyboard on the move button: Alt+ArrowDown again, then up to the very top.
    await page.keyboard.press('Alt+ArrowUp');
    await page.keyboard.press('Alt+ArrowUp');
    await expect(items.nth(0)).toContainText('A: thêm tính năng');
    // At the top the "up" button is disabled, so focus lands on its "down" sibling.
    await expect(
      todoRow(page, 'a1a0001').getByRole('button', { name: /Đưa commit a1a0001 xuống/ }),
    ).toBeFocused();

    // Alt+Arrow inside the message textarea or the action Select must not move the row.
    await chooseSelect(
      todoRow(page, 'b2b0002').getByRole('combobox', { name: 'Hành động của commit b2b0002' }),
      page,
      'reword',
    );
    const message = todoRow(page, 'b2b0002').getByLabel('Message mới của b2b0002');
    await message.focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(items.nth(1)).toContainText('B: sửa lỗi nhỏ');
    await todoRow(page, 'b2b0002')
      .getByRole('combobox', { name: 'Hành động của commit b2b0002' })
      .focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(items.nth(1)).toContainText('B: sửa lỗi nhỏ');
  });

  test('a server-side REBASE_TODO_INVALID shows its problems and changes nothing', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    api.todoProblems = ['Commit d4d0004 bị lặp lại', 'Thiếu commit b2b0002'];
    await openRebaseEditor(page, api);
    await chooseSelect(
      todoRow(page, 'c3c0003').getByRole('combobox', { name: 'Hành động của commit c3c0003' }),
      page,
      'drop',
    );
    await page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();
    const dialog = page.getByRole('dialog', { name: /Xác nhận: Rebase tương tác/ });
    await expect(dialog.getByText('Danh sách rebase không hợp lệ')).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'Các điểm không hợp lệ' })).toContainText(
      'Commit d4d0004 bị lặp lại',
    );
    await expect(
      dialog.getByRole('button', { name: 'Rebase tương tác (rebase -i)' }),
    ).toBeDisabled();
    expect(executeCalls(api)).toHaveLength(0);
  });

  test('a rebase that stops on a conflict closes the dialog and hands over to the banner', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    api.rebaseConflicts = true;
    await openRebaseEditor(page, api);
    await chooseSelect(
      todoRow(page, 'c3c0003').getByRole('combobox', { name: 'Hành động của commit c3c0003' }),
      page,
      'drop',
    );
    await page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();
    await page
      .getByRole('dialog', { name: /Xác nhận: Rebase tương tác/ })
      .getByRole('button', { name: 'Rebase tương tác (rebase -i)' })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const banner = page.getByRole('region', { name: 'Trạng thái repository' });
    await expect(banner).toContainText('Repository đang rebase (bước 2/4) · rebase tương tác');
    await expect(page.getByText('Thao tác dừng vì xung đột')).toBeVisible();
    expect(post(api, 'abort')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Stash and reflog
// ---------------------------------------------------------------------------

test.describe('stash', () => {
  test('create, view, apply, pop, branch and drop', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    await open(page, api, 'Stash');
    await expect(page.getByText('Chưa có stash nào')).toBeVisible();

    await page.getByLabel('Mô tả (không bắt buộc)').fill('thử nghiệm A');
    await page.getByRole('checkbox', { name: /file chưa theo dõi/ }).check();
    await page.getByRole('checkbox', { name: /keep index/ }).check();
    await page.getByRole('button', { name: 'Tạo stash' }).click();
    expect(post(api, 'stash').at(-1)?.body).toEqual({
      includeUntracked: true,
      keepIndex: true,
      message: 'thử nghiệm A',
    });
    const list = page.getByRole('list', { name: 'Các stash' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('stash@{0}');
    await expect(list).toContainText('thử nghiệm A');

    await page.getByLabel('Mô tả (không bắt buộc)').fill('thử nghiệm B');
    await page.getByRole('button', { name: 'Tạo stash' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(list.getByRole('listitem').first()).toContainText('thử nghiệm B');

    // Contents: files and the diff.
    const item = (n: number) => list.getByRole('listitem').nth(n);
    const openItem = (n: number) =>
      item(n)
        .getByRole('button', { name: /^Xem nội dung/ })
        .click();
    const content = (selector: string) =>
      page.getByRole('region', { name: `Nội dung ${selector}` });
    await openItem(1);
    await expect(
      content('stash@{1}').getByRole('grid', { name: 'File trong stash' }),
    ).toBeVisible();
    await expect(page.locator('.dwp-diff-line.is-add').first()).toBeVisible();
    await expect(content('stash@{1}').getByLabel('File chưa theo dõi trong stash')).toContainText(
      'notes.txt',
    );

    await openItem(0);
    await content('stash@{0}').getByRole('button', { name: 'Apply', exact: true }).click();
    expect(post(api, 'stash/apply').at(-1)?.body).toEqual({ index: 0 });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await content('stash@{0}').getByRole('button', { name: 'Pop', exact: true }).click();
    expect(post(api, 'stash/pop').at(-1)?.body).toEqual({ index: 0 });
    await expect(list.getByRole('listitem')).toHaveCount(1);

    await content('stash@{0}').getByRole('button', { name: 'Tạo nhánh', exact: true }).click();
    const branchDialog = page.getByRole('dialog', { name: 'Tạo nhánh từ stash@{0}' });
    await branchDialog.getByLabel('Tên nhánh').fill('from-stash');
    await branchDialog.getByRole('button', { name: 'Tạo nhánh', exact: true }).click();
    expect(post(api, 'stash/branch').at(-1)?.body).toEqual({ index: 0, name: 'from-stash' });
    await expect(page.getByText('Chưa có stash nào')).toBeVisible();
  });

  test('drop is destructive: the dialog states the content that is lost, then needs the token', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    api.stashes = [{ sha: sha('f000001'), message: 'công việc dở', branch: 'main', untracked: [] }];
    await open(page, api, 'Stash');
    await page
      .getByRole('region', { name: 'Nội dung stash@{0}' })
      .getByRole('button', { name: 'Xóa', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Xóa stash' });
    await expect(dialog).toContainText(
      'Stash stash@{0} "công việc dở" chứa 4 file thay đổi (+4 -1); chúng sẽ bị xóa.',
    );
    await expect(dialog).toContainText('Các stash phía sau được đánh số lại.');
    await expect(dialog).not.toContainText(/will be deleted|renumbered|holds/);
    expect(executeCalls(api)).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Xóa stash' }).click();
    expect(executeCalls(api).at(-1)?.body).toMatchObject({
      operation: 'stashDrop',
      index: 0,
      confirmation: { token: 'tok-1' },
    });
    await expect(page.getByText('Chưa có stash nào')).toBeVisible();
  });

  test('nothing to stash is explained', async ({ page }) => {
    const api = new GitAdvancedApi([]);
    api.hasChanges = false;
    await open(page, api, 'Stash');
    await page.getByRole('button', { name: 'Tạo stash' }).click();
    await expect(page.getByText('Không có gì để cất vào stash')).toBeVisible();
  });
});

test.describe('reflog', () => {
  test('lists entries and rescues a commit: branch here, or reset (destructive)', async ({
    page,
  }) => {
    const api = new GitAdvancedApi([]);
    await open(page, api, 'Reflog');
    await expect(page.getByText('Reflog là lưới an toàn của Git')).toBeVisible();
    const table = page.getByRole('table', { name: 'Reflog của HEAD' });
    await expect(table.getByRole('columnheader')).toHaveCount(6);
    await expect(table.getByRole('row')).toHaveCount(5);
    await expect(table).toContainText('HEAD@{2}');
    // Raw git actions are shown as Vietnamese labels.
    await expect(table).toContainText('Rebase (hoàn tất)');
    await expect(table.getByRole('cell', { name: 'rebase (finish)', exact: true })).toHaveCount(0);
    await expect(table).toContainText('moving to HEAD~1');

    const lost = table.getByRole('row').filter({ hasText: 'moving to HEAD~1' });
    await lost.getByRole('button', { name: /^Hành động với commit/ }).click();
    await page.getByRole('menuitem', { name: 'Tạo nhánh tại đây…' }).click();
    const branchDialog = page.getByRole('dialog', { name: /^Tạo nhánh tại dead001/ });
    await branchDialog.getByLabel('Tên nhánh').fill('rescue');
    await branchDialog.getByRole('button', { name: 'Tạo nhánh', exact: true }).click();
    expect(executeCalls(api).at(-1)?.body).toEqual({
      operation: 'createBranch',
      name: 'rescue',
      from: sha('dead001'),
      checkout: false,
    });

    await lost.getByRole('button', { name: /^Hành động với commit/ }).click();
    await page.getByRole('menuitem', { name: /Reset nhánh hiện tại về đây/ }).click();
    // The submenu closes when the pointer leaves it on the way to the item (flaky under load):
    // dispatch the click on the item itself.
    await page.getByRole('menuitem', { name: /^Mixed:/ }).dispatchEvent('click');
    const dialog = page.getByRole('dialog', { name: /Xác nhận: Reset \(reset --mixed\)/ });
    await expect(dialog).toContainText('rời khỏi nhánh');
    await dialog.getByRole('button', { name: 'Reset (reset --mixed)' }).click();
    expect(executeCalls(api).at(-1)?.body).toMatchObject({
      operation: 'resetMixed',
      ref: sha('dead001'),
      confirmation: { token: 'tok-1' },
    });
  });
});

// ---------------------------------------------------------------------------
// Visual + a11y matrix
// ---------------------------------------------------------------------------

const matrixScreens = [
  'graph',
  'compare',
  'rebase-i',
  'rebase-dialog',
  'stash',
  'reflog',
  'conflicts',
] as const;

for (const colorScheme of ['dark', 'light'] as const)
  for (const screenName of matrixScreens) {
    test(`advanced git ${screenName}: ${colorScheme} across viewports (overflow + axe)`, async ({
      page,
    }, testInfo) => {
      // 4 viewports, each with a screenshot and an axe scan.
      test.setTimeout(420_000);
      const errors = captureRuntimeErrors(page);
      const api = new GitAdvancedApi([]);
      api.stashes = [
        {
          sha: sha('f000001'),
          message: 'công việc dở dang',
          branch: 'main',
          untracked: ['notes.txt'],
        },
      ];
      await installMock(page, api);
      await page.emulateMedia({ colorScheme });

      const screens: Array<{ name: string; ready: () => Promise<void>; before?: () => void }> = [
        {
          name: 'graph',
          ready: async () => {
            await rowOf(page, /thêm ô tìm kiếm/).click();
            await expect(page.getByRole('region', { name: /^Chi tiết commit/ })).toBeVisible();
            // The files the commit changed are in view (below 900px the diff is one tap further).
            await expect(
              page.getByRole('grid', { name: 'File thay đổi của commit' }).getByRole('row').first(),
            ).toBeVisible();
          },
        },
        {
          name: 'compare',
          ready: async () => {
            // Below 900px the filters fold into one "Bộ lọc" button.
            const filters = page.getByRole('button', { name: 'Bộ lọc' });
            if (await filters.isVisible()) await filters.click();
            await page.getByRole('button', { name: 'So sánh ref…' }).click();
            await page.getByLabel('Gốc (base)').fill('main');
            await page.getByLabel('Đích (head)').fill('feature');
            await page.getByRole('button', { name: 'So sánh', exact: true }).click();
            await expect(page.getByText(/hơn .* commit và kém/)).toBeVisible();
          },
        },
        {
          name: 'rebase-i',
          ready: async () => {
            await page.getByRole('tab', { name: 'Thao tác', exact: true }).click();
            await pickSection(page, 'Rebase -i');
            await page.getByLabel('Rebase lên (onto)').fill('main');
            await page.keyboard.press('Escape'); // close the suggestions so they do not cover the next button
            await page.getByRole('button', { name: 'Tải danh sách commit' }).click();
            await chooseSelect(
              todoRow(page, 'c3c0003').getByRole('combobox', {
                name: 'Hành động của commit c3c0003',
              }),
              page,
              'drop',
            );
            await expect(
              page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' }),
            ).toBeEnabled();
          },
        },
        {
          name: 'rebase-dialog',
          ready: async () => {
            await page.getByRole('tab', { name: 'Thao tác', exact: true }).click();
            await pickSection(page, 'Rebase -i');
            await page.getByLabel('Rebase lên (onto)').fill('main');
            await page.keyboard.press('Escape'); // close the suggestions so they do not cover the next button
            await page.getByRole('button', { name: 'Tải danh sách commit' }).click();
            await chooseSelect(
              todoRow(page, 'b2b0002').getByRole('combobox', {
                name: 'Hành động của commit b2b0002',
              }),
              page,
              'squash',
            );
            await page.getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();
            await expect(
              page.getByRole('dialog', { name: /Xác nhận: Rebase tương tác/ }),
            ).toBeVisible();
            await expect(page.getByLabel('Tóm tắt thay đổi lịch sử')).toBeVisible();
          },
        },
        {
          name: 'stash',
          ready: async () => {
            await page.getByRole('tab', { name: 'Stash', exact: true }).click();
            await page
              .getByRole('listitem')
              .filter({ hasText: 'công việc dở dang' })
              .getByRole('button', { name: /^Xem nội dung/ })
              .click();
            await expect(page.getByRole('region', { name: 'Nội dung stash@{0}' })).toBeVisible();
          },
        },
        {
          name: 'reflog',
          ready: async () => {
            await page.getByRole('tab', { name: 'Reflog', exact: true }).click();
            await expect(page.getByRole('table', { name: 'Reflog của HEAD' })).toBeVisible();
          },
        },
        {
          name: 'conflicts',
          before: () => api.startRebase(2, 4),
          ready: async () => {
            await page.getByRole('tab', { name: 'Xung đột', exact: true }).click();
            const resolver = page.getByRole('region', { name: 'Giải quyết xung đột src/total.ts' });
            await resolver.getByRole('button', { name: 'Sửa tay' }).click();
            await expect(resolver.getByText('Còn 3 dòng đánh dấu xung đột')).toBeVisible();
          },
        },
      ];

      for (const screen of screens.filter((item) => item.name === screenName)) {
        for (const viewport of viewports) {
          api.conflicts = [];
          api.repoState = idleState();
          screen.before?.();
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto(advancedUrl());
          // The first load of a lazy chunk can be slow while Vite compiles on demand.
          await expect(page.getByRole('grid', { name: 'Đồ thị lịch sử commit' })).toBeVisible({
            timeout: 30_000,
          });
          await screen.ready();
          const label = `${screen.name}/${colorScheme}/${viewport.name}`;
          await expectNoHorizontalOverflow(page, label);
          const fileName = `${label.replaceAll('/', '-')}.png`;
          // UX_EVIDENCE_DIR stores review evidence in the repository; otherwise keep it in test output.
          const shot = process.env.UX_EVIDENCE_DIR
            ? join(process.env.UX_EVIDENCE_DIR, fileName)
            : testInfo.outputPath(fileName);
          await mkdir(dirname(shot), { recursive: true });
          await page.screenshot({ path: shot, fullPage: true });
          await expectNoSeriousAxeViolations(page, label);
        }
      }
      expect(errors).toEqual([]);
    });
  }
