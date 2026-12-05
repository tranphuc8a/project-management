import { existsSync } from 'node:fs';
import { mkdir, readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type Locator, type Page } from '@playwright/test';
import {
  chooseOption,
  cloneWithGit,
  commitFile,
  createSession,
  dataOf,
  expect,
  failureOf,
  git,
  head,
  identify,
  makeWorkspace,
  newBare,
  newRepo,
  openRepo,
  panel,
  purge,
  registerRepo,
  repoByPath,
  seededRemote,
  selectTab,
  subjects,
  tab,
  write,
  type Api,
  type Workspace,
} from './repos-git-real-support';

// Real API + real `git` + real temporary directories (T080, Phase 9). Remotes are BARE repositories
// inside each test's own temporary directory; nothing touches the network or the developer's own
// Git configuration. Names are unique per run because the e2e database is shared; every record,
// directory and process a test creates is removed in afterEach.

test.describe.configure({ timeout: 180_000 });
test.skip(process.platform === 'win32', 'These tests drive real git on Linux/macOS.');

let api: Api | null = null;
let ws: Workspace;

test.beforeEach(async () => {
  api = null;
  ws = await makeWorkspace('repos');
});

test.afterEach(async () => {
  await purge(api, ws);
});

test.describe('registry: plain folder -> git init -> first commit -> remote -> push', () => {
  test('a folder that is not git is initialised, committed and pushed with explicit choices', async ({
    page,
  }) => {
    api = await createSession(page);
    const dir = join(ws.root, `plain-${ws.suffix}`);
    await mkdir(dir);
    await write(dir, 'hello.txt', 'xin chào\n');
    const bare = newBare(join(ws.root, 'origin.git'));
    const name = `reg-${ws.suffix}`;

    // --- Register a plain folder through the UI.
    await page.goto('/repositories');
    await page.getByRole('button', { name: 'Thêm repository' }).first().click();
    const add = page.getByRole('dialog', { name: 'Thêm repository' });
    await add.locator('#repo-add-path').fill(dir);
    await add.locator('#repo-add-name').fill(name);
    await add.getByRole('button', { name: 'Thêm vào danh sách' }).click();
    const added = page.getByRole('dialog', { name: 'Đã thêm repository' });
    await expect(added.getByText('Thư mục này chưa phải repository Git')).toBeVisible();
    await added.getByRole('button', { name: 'Xong' }).click();

    // --- The list says it is not a git folder (in words), and a git init is offered.
    await page.getByRole('searchbox', { name: 'Tìm repository' }).fill(name);
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    await expect(page.getByText('Không phải git').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^Khởi tạo git/ }).first()).toBeVisible();
    const record = await repoByPath(api, dir, ws.suffix);
    expect(record).toMatchObject({ name });

    // --- Detail: not a git repository, nothing is initialised without the explicit confirmation.
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/repositories/${record.id}$`));
    await expect(page.getByText('Thư mục này chưa phải repository Git').first()).toBeVisible();
    await page.getByRole('button', { name: /^Khởi tạo git/ }).click();
    const init = page.getByRole('dialog', { name: `Khởi tạo git cho ${name}` });
    const effects = init.getByRole('list', { name: 'Tác dụng của git init' });
    await expect(effects).toContainText('.git');
    await expect(effects).toContainText(dir);
    await expect(effects).toContainText('Không sửa, không xóa, không commit');
    expect(existsSync(join(dir, '.git'))).toBe(false);
    // Cancel keeps the folder untouched.
    await init.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();
    await expect(init).toBeHidden();
    expect(existsSync(join(dir, '.git'))).toBe(false);

    await page.getByRole('button', { name: /^Khởi tạo git/ }).click();
    await init.locator('#repo-init-branch').fill('main');
    await init.getByRole('button', { name: 'Khởi tạo git (git init)', exact: true }).click();
    await expect(init).toBeHidden();
    await expect(page.getByRole('tablist', { name: /^Git của / })).toBeVisible();
    expect(existsSync(join(dir, '.git'))).toBe(true);
    expect(git(dir, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('main');
    // Nothing was committed or touched by git init.
    expect(await readFile(join(dir, 'hello.txt'), 'utf8')).toBe('xin chào\n');
    identify(dir);

    // --- First commit through the UI: stage all + message.
    await page.getByRole('button', { name: 'Làm mới', exact: true }).click();
    await expect(page.getByTestId('changes-count')).toHaveText('1 thay đổi');
    await page.getByRole('button', { name: /^Stage tất cả.*\(1\)$/ }).click();
    await expect(page.getByRole('button', { name: 'Bỏ stage tất cả (1)' })).toBeEnabled();
    await page.getByLabel('Thông điệp commit').fill('feat: thêm lời chào');
    await page.getByRole('button', { name: 'Commit (1 file)' }).click();
    await expect(page.getByText('Working tree sạch: không có thay đổi nào.')).toBeVisible();
    expect(subjects(dir)).toEqual(['feat: thêm lời chào']);
    expect(git(dir, 'status', '--porcelain').trim()).toBe('');

    // --- Add the (bare) remote.
    await selectTab(page, 'Remote');
    await expect(page.getByText('Chưa cấu hình remote')).toBeVisible();
    await panel(page).locator('#remote-add-name').fill('origin');
    await panel(page).locator('#remote-add-url').fill(bare);
    await panel(page).getByRole('button', { name: 'Thêm remote' }).click();
    await expect(panel(page).locator('code', { hasText: /^origin$/ })).toBeVisible();
    expect(git(dir, 'remote', 'get-url', 'origin').trim()).toBe(bare);

    // --- Sync: no "fetch all", no bare pull/push, buttons locked until remote and branch chosen.
    await selectTab(page, 'Đồng bộ');
    const sync = panel(page);
    await expect(sync.getByText('Chọn remote và nhánh trước khi chạy')).toBeVisible();
    await expect(sync.getByRole('button', { name: /tất cả|--all/i })).toHaveCount(0);
    const fetch = sync.getByRole('button', { name: 'Fetch', exact: true });
    const pull = sync.getByRole('button', { name: 'Pull', exact: true });
    const push = sync.getByRole('button', { name: 'Push', exact: true });
    for (const button of [fetch, pull, push]) await expect(button).toBeDisabled();
    await expect(sync.getByText('Chọn remote.')).toHaveCount(3);

    await chooseOption(page, sync.locator('#sync-remote'), 'origin');
    // A remote alone is enough to fetch; pull and push still need an explicit branch.
    await expect(fetch).toBeEnabled();
    await expect(pull).toBeDisabled();
    await expect(push).toBeDisabled();
    await expect(sync.getByText('Chọn nhánh.')).toHaveCount(2);

    await chooseOption(page, sync.locator('#sync-push-branch'), 'main');
    await expect(push).toBeEnabled();
    await expect(pull).toBeDisabled();
    await sync.getByRole('checkbox', { name: 'Đặt upstream' }).check();
    await push.click();
    await expect(page.getByText(/Đồng bộ với origin\/main/).first()).toBeVisible();
    expect(git(bare, 'rev-parse', 'refs/heads/main').trim()).toBe(head(dir));
    expect(git(dir, 'rev-parse', '--abbrev-ref', 'main@{upstream}').trim()).toBe('origin/main');

    // The record can be dropped from the list without touching the folder.
    // The sync drawer is still open from the step above: close it to reach the page bar.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Đồng bộ' })).toBeHidden();
    await page.getByRole('button', { name: 'Thao tác với repository' }).click();
    await page.getByRole('menuitem', { name: /^Xóa khỏi danh sách/ }).click();
    const remove = page.getByRole('dialog', { name: `Xóa ${name} khỏi danh sách?` });
    await expect(remove.getByRole('list', { name: 'Hậu quả' })).toContainText('được giữ nguyên');
    await remove.getByRole('button', { name: 'Xóa khỏi danh sách' }).click();
    await expect(page).toHaveURL(/\/repositories$/);
    expect(existsSync(join(dir, '.git'))).toBe(true);
    const left = await api.get(`/api/v1/repos/${record.id}`);
    expect(left.status()).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------
// Clone from a local bare remote
// ---------------------------------------------------------------------------------------------

async function openCloneDialog(page: Page) {
  await page.goto('/repositories');
  await page.getByRole('button', { name: 'Clone từ remote' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Clone từ remote' });
  await expect(dialog.getByText('Portal không hỏi và không lưu mật khẩu')).toBeVisible();
  return dialog;
}

async function fillClone(
  dialog: Locator,
  form: { url: string; parent: string; directory?: string; name?: string },
) {
  await dialog.locator('#clone-url').fill(form.url);
  await dialog.locator('#clone-parent').fill(form.parent);
  if (form.directory) await dialog.locator('#clone-dir').fill(form.directory);
  if (form.name) await dialog.locator('#clone-name').fill(form.name);
}

test.describe('clone from a bare remote', () => {
  const commits = [
    { file: 'a.txt', content: 'một\n', message: 'feat: một' },
    { file: 'b.txt', content: 'hai\n', message: 'feat: hai' },
  ];

  test('clones through the UI, shows the job result, lists the repo and refuses an existing target', async ({
    page,
  }) => {
    api = await createSession(page);
    const { bare } = await seededRemote(ws.root, 'upstream', commits);
    const parent = join(ws.root, 'clones');
    await mkdir(parent);
    const name = `cloned-${ws.suffix}`;
    const target = join(parent, `copy-${ws.suffix}`);

    const dialog = await openCloneDialog(page);
    await fillClone(dialog, {
      url: bare,
      parent,
      directory: `copy-${ws.suffix}`,
      name,
    });
    await expect(dialog.getByText('Sẽ clone vào:')).toContainText(target);
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();

    // The job card: URL, target, a progress bar and, at the end, the result and its actions.
    const card = dialog.getByRole('group', { name: `Clone ${bare}` });
    await expect(card).toContainText(target);
    await expect(card.getByText('Đã clone xong')).toBeVisible({ timeout: 60_000 });
    await expect(card.getByRole('progressbar', { name: 'Tiến độ clone' })).toHaveAttribute(
      'aria-valuenow',
      '100',
    );
    await expect(card.getByRole('button', { name: 'Hủy clone' })).toHaveCount(0);

    // The job is on the API too, with the repository it registered.
    const jobs = await dataOf<
      Array<{ state: string; targetPath: string; repo: { id: string; isGit: boolean } | null }>
    >(await api.get('/api/v1/repos/clone'));
    const job = jobs.find((item) => item.targetPath === target);
    expect(job).toMatchObject({ state: 'succeeded', repo: { isGit: true } });

    // On disk: a real clone of the remote, with origin pointing at the bare repository.
    expect(subjects(target)).toEqual(['feat: hai', 'feat: một']);
    expect(git(target, 'remote', 'get-url', 'origin').trim()).toBe(bare);
    expect(git(target, 'rev-parse', '--abbrev-ref', '@{upstream}').trim()).toBe('origin/main');

    // The repository appears in the list (the page refreshes by itself once the job succeeded).
    await dialog.locator('.ant-modal-footer').getByRole('button', { name: 'Đóng' }).click();
    await page.getByRole('searchbox', { name: 'Tìm repository' }).fill(name);
    const row = page.getByRole('button', { name, exact: true });
    await expect(row).toBeVisible();
    await expect(page.getByText('Không phải git')).toHaveCount(0);

    // A target that exists and is not empty is refused up front, with no job created.
    const before = (await dataOf<unknown[]>(await api.get('/api/v1/repos/clone'))).length;
    await page.getByRole('button', { name: 'Clone từ remote' }).first().click();
    const again = page.getByRole('dialog', { name: 'Clone từ remote' });
    await fillClone(again, { url: bare, parent, directory: `copy-${ws.suffix}` });
    await again.getByRole('button', { name: 'Bắt đầu clone' }).click();
    const refused = again.getByRole('alert').filter({ hasText: 'Thư mục đích đã tồn tại' });
    await expect(refused).toBeVisible();
    await expect(refused).toContainText('không rỗng');
    await expect(refused).toContainText('Đổi tên thư mục đích');
    expect((await dataOf<unknown[]>(await api.get('/api/v1/repos/clone'))).length).toBe(before);
    await again.getByRole('button', { name: 'Hủy' }).click();
    expect(subjects(target)).toEqual(['feat: hai', 'feat: một']);
  });

  test('clone with "register as project" creates the project and opens it', async ({ page }) => {
    api = await createSession(page);
    const { bare } = await seededRemote(ws.root, 'upstream', commits);
    const parent = join(ws.root, 'clones');
    await mkdir(parent);
    const name = `asproj-${ws.suffix}`;
    const target = join(parent, `proj-${ws.suffix}`);

    const dialog = await openCloneDialog(page);
    await fillClone(dialog, { url: bare, parent, directory: `proj-${ws.suffix}`, name });
    await dialog.getByRole('checkbox', { name: 'Đăng ký thành project sau khi clone' }).check();
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();

    const card = dialog.getByRole('group', { name: `Clone ${bare}` });
    await expect(card.getByText('Đã clone xong')).toBeVisible({ timeout: 60_000 });
    await card.getByRole('button', { name: 'Mở project' }).click();
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);
    await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible({
      timeout: 30_000,
    });

    const projectId = /\/projects\/([^/?]+)/.exec(page.url())?.[1] ?? '';
    const project = await dataOf<{ name: string; path: string }>(
      await api.get(`/api/v1/projects/${projectId}`),
    );
    expect(project).toMatchObject({ name, path: target });
    // The repository record knows which project shares its folder.
    const record = await repoByPath(api, target, ws.suffix);
    const detail = await dataOf<{ isGit: boolean; projects: Array<{ id: string }> }>(
      await api.get(`/api/v1/repos/${record.id}`),
    );
    expect(detail.isGit).toBe(true);
    expect(detail.projects.map((item) => item.id)).toEqual([projectId]);
    expect(subjects(target)).toEqual(['feat: hai', 'feat: một']);
  });

  test('an unreachable ssh remote fails in words, within the timeout, and leaves no folder', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    api = await createSession(page);
    const parent = join(ws.root, 'clones');
    await mkdir(parent);
    const url = `ssh://git@no-such-host-${ws.suffix}.invalid/team/app.git`;
    const target = join(parent, 'app');
    const started = Date.now();

    const dialog = await openCloneDialog(page);
    await fillClone(dialog, { url, parent });
    await dialog.getByRole('button', { name: 'Bắt đầu clone' }).click();

    const card = dialog.getByRole('group', { name: `Clone ${url}` });
    await expect(card.getByText('Clone thất bại')).toBeVisible({ timeout: 90_000 });
    // Never hangs: ssh runs in BatchMode with a connect timeout, well under the clone limit.
    expect(Date.now() - started).toBeLessThan(90_000);

    // The failure is in Vietnamese, says what to do, and shows git's own (masked) output.
    const failure = card.getByRole('alert');
    await expect(failure).toContainText(/Không kết nối được remote|Remote từ chối xác thực/);
    await expect(failure).toContainText(/Kiểm tra URL|ssh key hoặc credential helper/);
    await expect(failure.locator('pre')).toContainText(/\.invalid|Could not resolve|resolve/i);
    expect(existsSync(target)).toBe(false);
    const jobs = await dataOf<
      Array<{ state: string; targetPath: string; error: { code: string } }>
    >(await api.get('/api/v1/repos/clone'));
    const job = jobs.find((item) => item.targetPath === target);
    expect(job?.state).toBe('failed');
    expect(['REMOTE_UNREACHABLE', 'AUTH_FAILED', 'TIMEOUT']).toContain(job?.error.code);

    // Back to the form: the machine-side authentication notice (ssh key / credential helper).
    await dialog.getByRole('button', { name: 'Quay lại biểu mẫu' }).click();
    await expect(dialog.getByText(/ssh key hoặc credential helper/)).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------
// Sync, tags, branches, remotes (a clone of a bare remote, plus "someone else" pushing to it)
// ---------------------------------------------------------------------------------------------

async function syncedRepo() {
  const { bare, seed } = await seededRemote(ws.root, 'up', [
    { file: 'a.txt', content: 'một\n', message: 'feat: một' },
    { file: 'b.txt', content: 'hai\n', message: 'feat: hai' },
  ]);
  const dir = cloneWithGit(bare, join(ws.root, 'work'));
  const name = `sync-${ws.suffix}`;
  const repo = await registerRepo(api as Api, dir, name);
  return { bare, seed, dir, name, repo };
}

/** Another developer pushes a commit to the remote from their own clone. */
async function elsePushes(seed: string, file: string, message: string): Promise<string> {
  git(seed, 'fetch', '-q', 'origin');
  git(seed, 'reset', '-q', '--hard', 'origin/main');
  const sha = await commitFile(seed, file, `${message}\n`, message);
  git(seed, 'push', '-q', 'origin', 'main');
  return sha;
}

test.describe('sync: fetch, pull (ff-only and rebase), push', () => {
  test('fetch shows ahead/behind, ff-only pulls, rebase goes through the token dialog, push works and never forces', async ({
    page,
  }) => {
    api = await createSession(page);
    const { bare, seed, dir, name, repo } = await syncedRepo();
    await openRepo(page, repo.id, name, 'Đồng bộ');
    const sync = panel(page);
    // The repository bar (page header): branch, ahead/behind and the change summary.
    const header = page.locator('.dwp-repobar');
    await expect(page.getByText('Đồng bộ với origin/main').first()).toBeVisible();

    // Someone else pushes; nothing changes locally until we fetch with an explicit remote+branch.
    const s3 = await elsePushes(seed, 'c.txt', 'feat: ba');
    await chooseOption(page, sync.locator('#sync-remote'), 'origin');
    await chooseOption(page, sync.locator('#sync-fetch-branch'), 'main');
    await sync.getByRole('button', { name: 'Fetch', exact: true }).click();
    await expect(page.getByText('phía sau 1 commit so với origin/main').first()).toBeVisible();
    await expect(header.getByText('↓ 1')).toBeVisible();
    expect(git(dir, 'rev-list', '--count', 'main..origin/main').trim()).toBe('1');
    expect(head(dir)).not.toBe(s3);

    // Pull: ff-only is the default mode; the working tree moves to the remote commit.
    await chooseOption(page, sync.locator('#sync-pull-branch'), 'main');
    await expect(sync.getByRole('radio', { name: /^Chỉ fast-forward/ })).toBeChecked();
    await sync.getByRole('button', { name: 'Pull', exact: true }).click();
    await expect(page.getByText('Đồng bộ với origin/main').first()).toBeVisible();
    expect(head(dir)).toBe(s3);

    // Diverge: a local commit and a remote one.
    await commitFile(dir, 'local.txt', 'cục bộ\n', 'feat: cục bộ');
    const s4 = await elsePushes(seed, 'd.txt', 'feat: bốn');
    // The refresh button is in the page bar, behind the drawer: close it, refresh, open it again.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Đồng bộ' })).toBeHidden();
    await page.getByRole('button', { name: 'Làm mới', exact: true }).click();
    await selectTab(page, 'Đồng bộ');
    // Local commit alone: ahead 1. After an explicit fetch the remote one shows up: ahead 1, behind 1.
    await expect(
      page.getByText('đi trước 1 commit so với origin/main', { exact: true }).first(),
    ).toBeVisible();
    await sync.getByRole('button', { name: 'Fetch', exact: true }).click();
    await expect(
      page.getByText('đi trước 1 commit, phía sau 1 commit so với origin/main').first(),
    ).toBeVisible();
    await expect(header.getByText('↑ 1')).toBeVisible();
    await expect(header.getByText('↓ 1')).toBeVisible();
    expect(git(dir, 'rev-list', '--left-right', '--count', 'main...origin/main').trim()).toBe(
      '1\t1',
    );
    // ff-only refuses to pull a diverged branch and says so; nothing moves.
    await sync.getByRole('button', { name: 'Pull', exact: true }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    expect(subjects(dir)[0]).toBe('feat: cục bộ');
    expect(git(dir, 'rev-list', '--merges', '--count', 'HEAD').trim()).toBe('0');

    // Pull by rebase rewrites local commits, so it opens the describe -> confirm dialog first.
    await sync.getByRole('radio', { name: /^Rebase/ }).check();
    await sync.getByRole('button', { name: 'Pull (rebase)…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Pull bằng rebase' });
    await expect(dialog.getByText(/Mã xác nhận dùng một lần, hết hạn sau \d+ giây/)).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'Hậu quả' })).toBeVisible();
    expect(subjects(dir)[0]).toBe('feat: cục bộ');
    // "Giữ nguyên" really changes nothing.
    await dialog.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();
    await expect(dialog).toBeHidden();
    expect(head(dir, 'HEAD~1')).not.toBe(s4);

    await sync.getByRole('button', { name: 'Pull (rebase)…' }).click();
    await dialog.getByRole('button', { name: 'Pull bằng rebase', exact: true }).click();
    await expect(dialog).toBeHidden();
    // History is linear: the local commit now sits on top of the remote one.
    await expect.poll(() => head(dir, 'HEAD~1')).toBe(s4);
    expect(subjects(dir)).toEqual([
      'feat: cục bộ',
      'feat: bốn',
      'feat: ba',
      'feat: hai',
      'feat: một',
    ]);
    expect(git(dir, 'rev-list', '--merges', '--count', 'HEAD').trim()).toBe('0');
    expect(git(dir, 'status', '--porcelain').trim()).toBe('');

    // Push the rebased commit to the chosen branch.
    await chooseOption(page, sync.locator('#sync-push-branch'), 'main');
    await sync.getByRole('button', { name: 'Push', exact: true }).click();
    await expect.poll(() => git(bare, 'rev-parse', 'refs/heads/main').trim()).toBe(head(dir));

    // A push that is not a fast-forward is refused (the portal never forces); the remote is intact.
    const s6 = await elsePushes(seed, 'e.txt', 'feat: sáu');
    await commitFile(dir, 'late.txt', 'muộn\n', 'feat: muộn');
    await sync.getByRole('button', { name: 'Push', exact: true }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    expect(git(bare, 'rev-parse', 'refs/heads/main').trim()).toBe(s6);
  });
});

test.describe('tags', () => {
  test('lightweight and annotated tags are created, pushed to a chosen remote and deleted', async ({
    page,
  }) => {
    api = await createSession(page);
    const { bare, dir, name, repo } = await syncedRepo();
    await openRepo(page, repo.id, name, 'Tag');
    const tags = panel(page);
    await expect(tags.getByText('Chưa có tag nào')).toBeVisible();

    await tags.locator('#tag-name').fill('v1.0');
    await tags.getByRole('button', { name: 'Tạo tag', exact: true }).click();
    await expect(
      tags.getByRole('list', { name: /^Tag \(/ }).getByText('Nhẹ (lightweight)'),
    ).toBeVisible();
    await tags.locator('#tag-name').fill('v1.1');
    await tags.getByRole('checkbox', { name: /^Tag annotated/ }).check();
    await tags.locator('#tag-message').fill('Bản phát hành 1.1');
    await tags.getByRole('button', { name: 'Tạo tag', exact: true }).click();
    await expect(tags.getByText('Annotated', { exact: true })).toBeVisible();
    expect(git(dir, 'cat-file', '-t', 'v1.0').trim()).toBe('commit');
    expect(git(dir, 'cat-file', '-t', 'v1.1').trim()).toBe('tag');
    expect(git(dir, 'tag', '-n1', '--list', 'v1.1').trim()).toContain('Bản phát hành 1.1');

    // A duplicate name is explained and creates nothing new.
    await tags.locator('#tag-name').fill('v1.0');
    await tags.getByRole('button', { name: 'Tạo tag', exact: true }).click();
    await expect(tags.getByText('Đã có tag tên này.')).toBeVisible();

    // No default remote: the push buttons stay locked until one is chosen.
    const pushOne = tags.getByRole('button', { name: 'Push tag v1.0' });
    await expect(pushOne).toBeDisabled();
    await chooseOption(page, tags.locator('#tag-push-remote'), 'origin');
    await pushOne.click();
    await expect.poll(() => git(bare, 'tag', '--list').trim().split('\n')).toEqual(['v1.0']);
    await tags.getByRole('button', { name: 'Push tag v1.1' }).click();
    await expect
      .poll(() => git(bare, 'tag', '--list').trim().split('\n').sort())
      .toEqual(['v1.0', 'v1.1']);
    expect(git(bare, 'cat-file', '-t', 'v1.1').trim()).toBe('tag');

    // Delete is local only (the dialog says so); the pushed tag stays on the remote.
    await tags.getByRole('button', { name: 'Xóa tag v1.0' }).click();
    const confirm = page.locator('.ant-popconfirm');
    await expect(confirm).toContainText('Tag đã push lên remote không bị xóa.');
    await confirm.getByRole('button', { name: 'Giữ lại' }).click();
    expect(git(dir, 'tag', '--list').trim().split('\n').sort()).toEqual(['v1.0', 'v1.1']);
    await tags.getByRole('button', { name: 'Xóa tag v1.0' }).click();
    await confirm.getByRole('button', { name: 'Xóa tag', exact: true }).click();
    await expect(tags.getByRole('button', { name: 'Xóa tag v1.0' })).toHaveCount(0);
    await tags.getByRole('button', { name: 'Xóa tag v1.1' }).click();
    await confirm.getByRole('button', { name: 'Xóa tag', exact: true }).click();
    await expect(tags.getByText('Chưa có tag nào')).toBeVisible();
    expect(git(dir, 'tag', '--list').trim()).toBe('');
    expect(git(bare, 'tag', '--list').trim().split('\n').sort()).toEqual(['v1.0', 'v1.1']);
  });
});

test.describe('branches and remotes', () => {
  test('create, rename, set/unset upstream and delete a branch', async ({ page }) => {
    api = await createSession(page);
    const { dir, name, repo } = await syncedRepo();
    await openRepo(page, repo.id, name, 'Nhánh');
    const branches = panel(page);

    await branches.locator('#git-branch-name').fill('feature/x');
    await branches.getByRole('checkbox', { name: 'Chuyển sang nhánh mới' }).uncheck();
    await branches.getByRole('button', { name: 'Tạo nhánh', exact: true }).click();
    const list = branches.getByRole('list', { name: /^Nhánh local/ });
    await expect(list.getByText('feature/x', { exact: true })).toBeVisible();
    expect(git(dir, 'branch', '--show-current').trim()).toBe('main');

    // Rename.
    await branches.getByRole('button', { name: 'Đổi tên nhánh feature/x' }).click();
    const rename = branches.getByRole('group', { name: 'Đổi tên nhánh feature/x' });
    await rename.getByLabel('Tên mới').fill('feature/y');
    await rename.getByRole('button', { name: 'Đổi tên', exact: true }).click();
    await expect(list.getByText('feature/y', { exact: true })).toBeVisible();
    expect(git(dir, 'branch', '--format=%(refname:short)').trim().split('\n').sort()).toEqual([
      'feature/y',
      'main',
    ]);

    // Upstream: needs an existing tracking ref (origin/main exists after the clone).
    await branches.getByRole('button', { name: 'Đặt upstream cho feature/y' }).click();
    const upstream = branches.getByRole('group', { name: 'Upstream của feature/y' });
    await expect(
      upstream.getByRole('button', { name: 'Đặt upstream', exact: true }),
    ).toBeDisabled();
    await chooseOption(
      page,
      upstream.getByRole('combobox', { name: 'Remote của upstream', exact: true }),
      'origin',
    );
    await chooseOption(
      page,
      upstream.getByRole('combobox', { name: 'Nhánh remote của upstream', exact: true }),
      'main',
    );
    await upstream.getByRole('button', { name: 'Đặt upstream', exact: true }).click();
    await expect
      .poll(() => git(dir, 'rev-parse', '--abbrev-ref', 'feature/y@{upstream}').trim())
      .toBe('origin/main');
    await branches.getByRole('button', { name: 'Đặt upstream cho feature/y' }).click();
    await branches
      .getByRole('group', { name: 'Upstream của feature/y' })
      .getByRole('button', { name: 'Bỏ upstream' })
      .click();
    await expect
      .poll(() =>
        git(dir, 'for-each-ref', '--format=%(upstream:short)', 'refs/heads/feature/y').trim(),
      )
      .toBe('');

    // Delete (merged, so no force): the popconfirm explains, then the branch is gone.
    await branches.getByRole('button', { name: 'Xóa nhánh feature/y', exact: true }).click();
    await expect(page.locator('.ant-popconfirm')).toContainText(
      'Nhánh trên remote không bị ảnh hưởng.',
    );
    await page
      .locator('.ant-popconfirm')
      .getByRole('button', { name: 'Xóa nhánh', exact: true })
      .click();
    await expect(list.getByText('feature/y', { exact: true })).toHaveCount(0);
    expect(git(dir, 'branch', '--format=%(refname:short)').trim()).toBe('main');
  });

  test('a remote changes URL, and is only removed after the confirmation dialog', async ({
    page,
  }) => {
    api = await createSession(page);
    const { bare, dir, name, repo } = await syncedRepo();
    const other = newBare(join(ws.root, 'other.git'));
    await openRepo(page, repo.id, name, 'Remote');
    const remotes = panel(page);
    await expect(remotes.getByText(`fetch: ${bare}`)).toBeVisible();

    await remotes.getByRole('button', { name: 'Đổi URL fetch của origin' }).click();
    const edit = remotes.getByRole('group', { name: 'URL fetch mới của origin' });
    await edit.getByLabel('URL fetch mới').fill(other);
    await edit.getByRole('button', { name: 'Lưu' }).click();
    await expect(remotes.getByText(`fetch: ${other}`)).toBeVisible();
    expect(git(dir, 'remote', 'get-url', 'origin').trim()).toBe(other);

    await remotes.getByRole('button', { name: 'Đổi URL push của origin' }).click();
    await remotes
      .getByRole('group', { name: 'URL push mới của origin' })
      .getByLabel('URL push mới')
      .fill(bare);
    await remotes
      .getByRole('group', { name: 'URL push mới của origin' })
      .getByRole('button', { name: 'Lưu' })
      .click();
    await expect(remotes.getByText(`push: ${bare}`)).toBeVisible();
    expect(git(dir, 'remote', 'get-url', '--push', 'origin').trim()).toBe(bare);

    // Removal: describe first, nothing changes until the dangerous button is pressed.
    await remotes.getByRole('button', { name: 'Xóa remote origin' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Xóa remote' });
    await expect(dialog.getByRole('list', { name: 'Hậu quả' })).toBeVisible();
    expect(git(dir, 'remote').trim()).toBe('origin');
    await dialog.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();
    expect(git(dir, 'remote').trim()).toBe('origin');

    await remotes.getByRole('button', { name: 'Xóa remote origin' }).click();
    await dialog.getByRole('button', { name: 'Xóa remote', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(remotes.getByText('Chưa cấu hình remote')).toBeVisible();
    expect(git(dir, 'remote').trim()).toBe('');
    expect(git(dir, 'for-each-ref', 'refs/remotes').trim()).toBe('');
  });
});

// ---------------------------------------------------------------------------------------------
// Advanced Git on real repositories (docs/21-git-advanced-contract.md)
// ---------------------------------------------------------------------------------------------

/** A repository created with git itself and registered through the API. */
async function advancedRepo(label: string, build: (dir: string) => Promise<void>) {
  const dir = join(ws.root, label);
  await newRepo(dir);
  await build(dir);
  const name = `${label}-${ws.suffix}`;
  const repo = await registerRepo(api as Api, dir, name);
  return { dir, name, repo };
}

const graphGrid = (page: Page) => page.getByRole('grid', { name: 'Đồ thị lịch sử commit' });
const graphRows = (page: Page) => graphGrid(page).locator('[role="row"][data-sha]');
const graphRow = (page: Page, text: string | RegExp) =>
  graphGrid(page).getByRole('row', { name: text });
const banner = (page: Page) => page.getByRole('region', { name: 'Trạng thái repository' });

/** The operation switcher is a group of radio *buttons*: click the label, not the hidden input. */
async function pickSection(page: Page, name: string) {
  await page
    .locator('.dwp-adv-sections label')
    .filter({ hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
    .click();
}

async function fillRef(page: Page, label: string, value: string) {
  const input = panel(page).getByLabel(label, { exact: true });
  await input.fill(value);
  await input.press('Escape');
}

test.describe('advanced git: graph and a clean merge', () => {
  test('the history graph matches git (commits, merge, ref chips, lanes) and a branch merges without conflict', async ({
    page,
  }) => {
    api = await createSession(page);
    const { dir, name, repo } = await advancedRepo('graph', async (d) => {
      await commitFile(d, 'base.txt', 'nền\n', 'feat: nền');
      git(d, 'tag', 'v0');
      git(d, 'checkout', '-q', '-b', 'feature');
      await commitFile(d, 'search.txt', 'tìm kiếm\n', 'feat: ô tìm kiếm');
      await commitFile(d, 'filter.txt', 'bộ lọc\n', 'feat: bộ lọc');
      git(d, 'checkout', '-q', 'main');
      await commitFile(d, 'home.txt', 'trang chủ\n', 'feat: trang chủ');
      git(d, 'merge', '-q', '--no-ff', '-m', 'Merge branch feature', 'feature');
      await commitFile(d, 'notes.txt', 'ghi chú\n', 'docs: ghi chú');
      git(d, 'checkout', '-q', '-b', 'topic');
      await commitFile(d, 'topic.txt', 'chủ đề\n', 'feat: chủ đề');
      git(d, 'checkout', '-q', 'main');
    });
    await openRepo(page, repo.id, name, 'Đồ thị');
    await expect(graphGrid(page)).toBeVisible();

    // Same commits as `git`, children before parents, nothing missing or invented.
    const expected = git(dir, 'rev-list', '--all', '--topo-order').trim().split('\n');
    expect(expected).toHaveLength(8);
    await expect(graphRows(page)).toHaveCount(expected.length);
    const shown = await graphRows(page).evaluateAll((rows) =>
      rows.map((row) => row.getAttribute('data-sha') ?? ''),
    );
    expect([...shown].sort()).toEqual([...expected].sort());
    for (const sha of shown) {
      const parents = git(dir, 'rev-list', '--parents', '-n1', sha).trim().split(' ').slice(1);
      for (const parent of parents)
        expect(shown.indexOf(parent)).toBeGreaterThan(shown.indexOf(sha));
    }
    await expect(page.getByText(`Đã tải toàn bộ ${expected.length} commit.`)).toBeVisible();

    // Ref chips name their kind in words: HEAD + branch on the tip, branch, tag.
    const tip = graphRow(page, /docs: ghi chú/);
    await expect(tip.locator('[data-ref-kind="head"]')).toHaveText('HEAD');
    await expect(tip.locator('[data-ref-kind="branch"]')).toHaveText('main');
    await expect(graphRow(page, /feat: bộ lọc/).locator('[data-ref-kind="branch"]')).toHaveText(
      'feature',
    );
    await expect(graphRow(page, /feat: chủ đề/).locator('[data-ref-kind="branch"]')).toHaveText(
      'topic',
    );
    await expect(graphRow(page, /feat: nền/).locator('[data-ref-kind="tag"]')).toHaveText(
      'tag: v0',
    );

    // Exactly one merge commit, drawn with two parents; side branches live on lanes > 0.
    const merges = git(dir, 'rev-list', '--merges', '--all', '--count').trim();
    expect(merges).toBe('1');
    await expect(graphGrid(page).getByRole('row', { name: /commit gộp 2 cha/ })).toHaveCount(1);
    const merge = graphRow(page, /Merge branch feature/);
    await expect(merge).toHaveAttribute('data-lane', '0');
    await expect(merge.locator('svg circle')).toHaveCount(2);
    // The side branch (feature) is drawn on lane B; the trunk and the one-commit topic on lane A.
    for (const side of [/feat: ô tìm kiếm/, /feat: bộ lọc/]) {
      await expect(graphRow(page, side)).toHaveAttribute('data-lane', '1');
    }
    for (const trunk of [/feat: chủ đề/, /docs: ghi chú/, /feat: trang chủ/, /feat: nền/]) {
      await expect(graphRow(page, trunk)).toHaveAttribute('data-lane', '0');
    }
    // Real `git log --graph` agrees: feature commits are off the trunk column, the rest are on it.
    const drawn = git(dir, 'log', '--graph', '--all', '--format=%s').split('\n');
    const column = (subject: string) =>
      drawn.find((line) => line.includes(subject))?.indexOf('*') ?? -1;
    expect(column('feat: bộ lọc')).toBeGreaterThan(column('docs: ghi chú'));
    expect(column('feat: ô tìm kiếm')).toBeGreaterThan(column('docs: ghi chú'));
    expect(column('feat: trang chủ')).toBe(column('docs: ghi chú'));

    // The commit detail shows the metadata and the files of the selected commit.
    await graphRow(page, /feat: ô tìm kiếm/).click();
    const detail = page.getByRole('region', { name: /^Chi tiết commit/ });
    await expect(detail.getByRole('heading', { level: 3, name: 'feat: ô tìm kiếm' })).toBeVisible();
    await expect(
      detail.getByRole('grid', { name: 'File thay đổi của commit' }).getByRole('button', {
        name: /^Thêm: search.txt/,
      }),
    ).toBeVisible();
    // The diff of the first file is the pane next to it.
    await expect(page.locator('.dwp-diff-line.is-add').first()).toContainText('tìm kiếm');

    // Merge `topic` without conflict (always a merge commit).
    await selectTab(page, 'Thao tác');
    await fillRef(page, 'Nhánh nguồn', 'topic');
    await panel(page)
      .getByRole('radio', { name: /^Luôn tạo commit merge/ })
      .check();
    await panel(page).getByRole('button', { name: 'Merge', exact: true }).click();
    await expect
      .poll(() => git(dir, 'rev-list', '--parents', '-n1', 'HEAD').trim().split(' ').length)
      .toBe(3);
    expect(existsSync(join(dir, 'topic.txt'))).toBe(true);
    expect(git(dir, 'status', '--porcelain').trim()).toBe('');
    expect(existsSync(join(dir, '.git', 'MERGE_HEAD'))).toBe(false);
    await expect(banner(page)).toHaveCount(0);

    // Back on the graph the new merge commit is the tip.
    await selectTab(page, 'Đồ thị');
    await page.getByRole('button', { name: 'Tải lại' }).click();
    await expect(graphRows(page)).toHaveCount(9);
    await expect(graphGrid(page).getByRole('row', { name: /commit gộp 2 cha/ })).toHaveCount(2);
    await expect(graphRows(page).first()).toHaveAttribute('data-sha', head(dir));
  });
});

test.describe('advanced git: merge conflicts', () => {
  test('a conflicting merge leaves the repo merging and locked; abort restores it; ours/theirs/manual then continue gives the right history', async ({
    page,
  }) => {
    api = await createSession(page);
    const { dir, name, repo } = await advancedRepo('conflict', async (d) => {
      for (const file of ['a', 'b', 'c']) await write(d, `${file}.txt`, `base-${file}\n`);
      git(d, 'add', '-A');
      git(d, 'commit', '-q', '-m', 'feat: ba file');
      git(d, 'checkout', '-q', '-b', 'clash');
      for (const file of ['a', 'b', 'c']) await write(d, `${file}.txt`, `clash-${file}\n`);
      git(d, 'commit', '-q', '-am', 'feat: bản clash');
      git(d, 'checkout', '-q', 'main');
      for (const file of ['a', 'b', 'c']) await write(d, `${file}.txt`, `main-${file}\n`);
      git(d, 'commit', '-q', '-am', 'feat: bản main');
    });
    const before = head(dir);
    await openRepo(page, repo.id, name, 'Thao tác');
    const ops = panel(page);
    const merge = ops.getByRole('button', { name: /^(loading )?Merge$/ });

    // --- 1. A conflicting merge stops, nothing is aborted by itself, and writes are locked.
    await fillRef(page, 'Nhánh nguồn', 'clash');
    await merge.click();
    // The conflicts are what the user needs next: the Xung đột tab opens by itself, once.
    await expect(tab(page, 'Xung đột')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText(/đã mở tab Xung đột/).first()).toBeVisible();
    await expect(banner(page)).toContainText('Repository đang merge');
    await expect(banner(page)).toContainText('Còn file xung đột');
    await expect(banner(page).getByRole('button', { name: 'Tiếp tục merge' })).toBeDisabled();
    await expect(banner(page).getByRole('button', { name: 'Hủy merge' })).toBeEnabled();
    await selectTab(page, 'Thao tác');
    await expect(page.getByText('Thao tác ghi đang bị khóa').first()).toBeVisible();
    await expect(merge).toBeDisabled();
    expect(existsSync(join(dir, '.git', 'MERGE_HEAD'))).toBe(true);
    expect(git(dir, 'status', '--porcelain').trim().split('\n').sort()).toEqual([
      'UU a.txt',
      'UU b.txt',
      'UU c.txt',
    ]);
    // The server refuses history/tree-changing writes while the merge is open.
    const locked = await api.post(`/api/v1/repos/${repo.id}/git/stash`, { data: {} });
    expect(locked.status()).toBe(409);
    expect(await failureOf(locked)).toMatchObject({ errorCode: 'OPERATION_IN_PROGRESS' });
    const lockedCommit = await api.post(`/api/v1/repos/${repo.id}/git/commit`, {
      data: { message: 'không được phép' },
    });
    expect(lockedCommit.status()).toBe(409);
    await selectTab(page, 'Stash');
    await expect(panel(page).getByRole('button', { name: 'Tạo stash' })).toBeDisabled();

    // --- 2. Abort: the consequences are stated, "keep" is the default, then it really restores.
    await banner(page).getByRole('button', { name: 'Hủy merge' }).click();
    const abort = page.getByRole('dialog', { name: 'Hủy merge?' });
    await expect(abort).toContainText('Phần xung đột bạn đã giải quyết trong lần này sẽ mất.');
    await expect(abort.getByRole('button', { name: 'Giữ nguyên' })).toBeFocused();
    await abort.getByRole('button', { name: 'Giữ nguyên' }).click();
    expect(existsSync(join(dir, '.git', 'MERGE_HEAD'))).toBe(true);
    await banner(page).getByRole('button', { name: 'Hủy merge' }).click();
    await abort.getByRole('button', { name: 'Hủy merge', exact: true }).click();
    await expect(banner(page)).toHaveCount(0);
    expect(existsSync(join(dir, '.git', 'MERGE_HEAD'))).toBe(false);
    expect(git(dir, 'status', '--porcelain').trim()).toBe('');
    expect(head(dir)).toBe(before);
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('main-a\n');

    // --- 3. Merge again and resolve: a = ours, b = theirs, c = by hand.
    await selectTab(page, 'Thao tác');
    await fillRef(page, 'Nhánh nguồn', 'clash');
    await merge.click();
    await expect(tab(page, 'Xung đột')).toHaveAttribute('aria-selected', 'true');
    await expect(banner(page)).toContainText('Repository đang merge');
    await expect(page.getByText('Còn 3 file xung đột')).toBeVisible();
    await expect(
      panel(page)
        .getByText(/“ours” = .+; “theirs” = .+/)
        .first(),
    ).toBeVisible();

    const resolverA = page.getByRole('region', { name: 'Giải quyết xung đột a.txt' });
    await expect(resolverA.getByLabel('Nội dung Ours của a.txt')).toContainText('main-a');
    await expect(resolverA.getByLabel('Nội dung Theirs của a.txt')).toContainText('clash-a');
    await expect(resolverA.getByLabel('Nội dung Base (tổ tiên chung) của a.txt')).toContainText(
      'base-a',
    );
    await resolverA.getByRole('button', { name: 'Lấy ours' }).click();
    await expect(page.getByText('Còn 2 file xung đột')).toBeVisible();
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('main-a\n');

    await page
      .getByRole('region', { name: 'Giải quyết xung đột b.txt' })
      .getByRole('button', { name: 'Lấy theirs' })
      .click();
    await expect(page.getByText('Còn 1 file xung đột')).toBeVisible();
    expect(await readFile(join(dir, 'b.txt'), 'utf8')).toBe('clash-b\n');

    const resolverC = page.getByRole('region', { name: 'Giải quyết xung đột c.txt' });
    await resolverC.getByRole('button', { name: 'Sửa tay' }).click();
    const editor = resolverC.getByLabel('Kết quả (sửa tay)');
    await expect(editor).toHaveValue(/<<<<<<< /);
    const mark = resolverC.getByRole('button', { name: 'Đánh dấu đã giải quyết' });
    await expect(mark).toBeDisabled();
    await editor.fill('main-c + clash-c\n');
    await expect(resolverC.getByText('Không còn dấu xung đột trong kết quả.')).toBeVisible();
    await mark.click();
    await expect(page.getByText('Không có xung đột')).toBeVisible();
    expect(await readFile(join(dir, 'c.txt'), 'utf8')).toBe('main-c + clash-c\n');

    // --- 4. Continue: the merge commit exists, with both parents and the chosen contents.
    await expect(banner(page).getByRole('button', { name: 'Tiếp tục merge' })).toBeEnabled();
    await banner(page).getByRole('button', { name: 'Tiếp tục merge' }).click();
    await expect(banner(page)).toHaveCount(0);
    expect(existsSync(join(dir, '.git', 'MERGE_HEAD'))).toBe(false);
    expect(git(dir, 'rev-list', '--parents', '-n1', 'HEAD').trim().split(' ')).toHaveLength(3);
    expect(git(dir, 'show', 'HEAD:a.txt')).toBe('main-a\n');
    expect(git(dir, 'show', 'HEAD:b.txt')).toBe('clash-b\n');
    expect(git(dir, 'show', 'HEAD:c.txt')).toBe('main-c + clash-c\n');
    expect(git(dir, 'status', '--porcelain').trim()).toBe('');
    const graph = git(dir, 'log', '--graph', '--format=%s').split('\n');
    expect(graph[0]).toMatch(/^\*\s+Merge branch 'clash'/);
    expect(graph.join('\n')).toContain('feat: bản clash');
    expect(graph.join('\n')).toContain('feat: bản main');

    // The graph tab shows the same: the merge commit on top, two parents.
    await selectTab(page, 'Đồ thị');
    await expect(graphRows(page).first()).toHaveAttribute('data-sha', head(dir));
    await expect(graphRows(page).first()).toHaveAccessibleName(
      /Merge branch 'clash'.*commit gộp 2 cha/,
    );
    await expect(graphRows(page)).toHaveCount(Number(git(dir, 'rev-list', '--all', '--count')));
  });
});

test.describe('advanced git: cherry-pick, revert and stash', () => {
  test('cherry-pick one commit, revert it, and stash push / pop / apply / drop (drop is confirmed)', async ({
    page,
  }) => {
    api = await createSession(page);
    let picked = '';
    const { dir, name, repo } = await advancedRepo('pick', async (d) => {
      git(d, 'checkout', '-q', '-b', 'pick-src');
      picked = await commitFile(d, 'pick.txt', 'được chọn\n', 'feat: được chọn');
      await commitFile(d, 'other.txt', 'khác\n', 'feat: không chọn');
      git(d, 'checkout', '-q', 'main');
      await commitFile(d, 'main.txt', 'chính\n', 'feat: bản chính');
    });
    await openRepo(page, repo.id, name, 'Thao tác');

    // --- Cherry-pick: only the chosen commit lands, as a new commit with the same subject.
    await pickSection(page, 'Cherry-pick');
    await panel(page).getByLabel('Commit (mỗi dòng một sha)').fill(picked);
    await panel(page).getByRole('button', { name: 'Cherry-pick', exact: true }).click();
    await expect.poll(() => subjects(dir)[0]).toBe('feat: được chọn');
    expect(head(dir)).not.toBe(picked);
    expect(existsSync(join(dir, 'pick.txt'))).toBe(true);
    expect(existsSync(join(dir, 'other.txt'))).toBe(false);
    expect(git(dir, 'diff', picked, 'HEAD', '--', 'pick.txt').trim()).toBe('');
    const copy = head(dir);

    // --- Revert the copy: a new commit that undoes it, history is not rewritten.
    await pickSection(page, 'Revert');
    await panel(page).getByLabel('Commit cần revert').fill(copy);
    await panel(page).getByRole('button', { name: 'Revert', exact: true }).click();
    await expect.poll(() => subjects(dir)[0]).toBe('Revert "feat: được chọn"');
    expect(existsSync(join(dir, 'pick.txt'))).toBe(false);
    expect(head(dir, 'HEAD~1')).toBe(copy);

    // --- Stash: tracked change + untracked file go in, the tree is clean, pop brings them back.
    await write(dir, 'main.txt', 'chính (đã sửa)\n');
    await write(dir, 'notes.txt', 'ghi chú\n');
    await selectTab(page, 'Stash');
    const stash = panel(page);
    await expect(stash.getByText('Chưa có stash nào')).toBeVisible();
    await stash.getByLabel('Mô tả (không bắt buộc)').fill('thử nghiệm A');
    await stash.getByRole('checkbox', { name: /file chưa theo dõi/ }).check();
    await stash.getByRole('button', { name: 'Tạo stash' }).click();
    const list = stash.getByRole('list', { name: 'Các stash' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('stash@{0}');
    await expect(list).toContainText('thử nghiệm A');
    expect(git(dir, 'stash', 'list').trim().split('\n')).toHaveLength(1);
    expect(git(dir, 'status', '--porcelain').trim()).toBe('');
    expect(existsSync(join(dir, 'notes.txt'))).toBe(false);

    const content = stash.getByRole('region', { name: 'Nội dung stash@{0}' });
    await expect(content.getByRole('grid', { name: 'File trong stash' })).toContainText('main.txt');
    await expect(content.getByLabel('File chưa theo dõi trong stash')).toContainText('notes.txt');

    await content.getByRole('button', { name: 'Pop', exact: true }).click();
    await expect(stash.getByText('Chưa có stash nào')).toBeVisible();
    expect(git(dir, 'stash', 'list').trim()).toBe('');
    expect(await readFile(join(dir, 'main.txt'), 'utf8')).toBe('chính (đã sửa)\n');
    expect(await readFile(join(dir, 'notes.txt'), 'utf8')).toBe('ghi chú\n');

    // --- Stash again; apply keeps the stash, drop needs the describe -> confirm dialog.
    await stash.getByLabel('Mô tả (không bắt buộc)').fill('thử nghiệm B');
    await stash.getByRole('checkbox', { name: /file chưa theo dõi/ }).check();
    await stash.getByRole('button', { name: 'Tạo stash' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await content.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect.poll(() => readFile(join(dir, 'main.txt'), 'utf8')).toBe('chính (đã sửa)\n');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    expect(git(dir, 'stash', 'list').trim().split('\n')).toHaveLength(1);
    // Put the tree back to clean so the drop is the only thing under test.
    git(dir, 'checkout', '--', '.');
    git(dir, 'clean', '-fdq');

    await content.getByRole('button', { name: 'Xóa', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Xóa stash' });
    await expect(dialog.getByRole('list', { name: 'Hậu quả' })).toContainText('thử nghiệm B');
    expect(git(dir, 'stash', 'list').trim().split('\n')).toHaveLength(1);
    await dialog.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();
    expect(git(dir, 'stash', 'list').trim().split('\n')).toHaveLength(1);
    await content.getByRole('button', { name: 'Xóa', exact: true }).click();
    await dialog.getByRole('button', { name: 'Xóa stash', exact: true }).click();
    await expect(stash.getByText('Chưa có stash nào')).toBeVisible();
    expect(git(dir, 'stash', 'list').trim()).toBe('');
  });
});

test.describe('advanced git: reflog, reset and stale confirmation tokens', () => {
  test('reset --hard goes through the token dialog and the reflog brings the lost commit back', async ({
    page,
  }) => {
    api = await createSession(page);
    let lost = '';
    const { dir, name, repo } = await advancedRepo('reflog', async (d) => {
      await commitFile(d, 'one.txt', '1\n', 'feat: một');
      lost = await commitFile(d, 'two.txt', '2\n', 'feat: hai');
    });
    const keep = head(dir, 'HEAD~1');
    await write(dir, 'one.txt', 'chưa commit\n');
    await openRepo(page, repo.id, name, 'Thao tác');

    await pickSection(page, 'Reset');
    await fillRef(page, 'Reset về (nhánh, tag hoặc sha)', 'HEAD~1');
    await panel(page).getByRole('radio', { name: /^Hard/ }).check();
    await panel(page).getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();
    const dialog = page.getByRole('dialog', { name: /Xác nhận: Reset cứng/ });
    await expect(dialog.getByRole('list', { name: 'Hậu quả' })).toBeVisible();
    await expect(dialog.getByText(/Mã xác nhận dùng một lần/)).toBeVisible();
    // Describing changed nothing.
    expect(head(dir)).toBe(lost);
    await dialog.getByRole('button', { name: 'Reset cứng (reset --hard)' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => head(dir)).toBe(keep);
    expect(existsSync(join(dir, 'two.txt'))).toBe(false);
    expect(await readFile(join(dir, 'one.txt'), 'utf8')).toBe('1\n');
    expect(git(dir, 'status', '--porcelain').trim()).toBe('');

    // The reflog still knows the lost commit: reset the branch back to it from the table.
    await selectTab(page, 'Reflog');
    const table = panel(page).getByRole('table', { name: 'Reflog của HEAD' });
    await expect(table).toContainText('moving to');
    await expect(table.getByRole('row').nth(1)).toContainText('Reset');
    const row = table.getByRole('row').filter({ hasText: /Commit\s*feat: hai/ });
    await expect(row).toContainText(lost.slice(0, 7));
    await row.getByRole('button', { name: /^Hành động với commit/ }).click();
    await page.getByRole('menuitem', { name: /Reset nhánh hiện tại về đây/ }).click();
    // The reflog row sits low in the pane: Playwright's scroll-into-view would move the pane under the
    // floating submenu, so the item is activated directly.
    await page.getByRole('menuitem', { name: /^Hard:/ }).dispatchEvent('click');
    const rescue = page.getByRole('dialog', { name: /Xác nhận: Reset cứng/ });
    await expect(rescue.getByText(/Mã xác nhận dùng một lần/)).toBeVisible();
    await rescue.getByRole('button', { name: 'Reset cứng (reset --hard)' }).click();
    await expect(rescue).toBeHidden();
    await expect.poll(() => head(dir)).toBe(lost);
    expect(await readFile(join(dir, 'two.txt'), 'utf8')).toBe('2\n');
    expect(subjects(dir)).toEqual(['feat: hai', 'feat: một', 'chore: initial commit']);
  });

  test('a token invalidated by a change between describe and execute forces a new confirmation', async ({
    page,
  }) => {
    api = await createSession(page);
    const { dir, name, repo } = await advancedRepo('stale', async (d) => {
      await commitFile(d, 'one.txt', '1\n', 'feat: một');
      await commitFile(d, 'two.txt', '2\n', 'feat: hai');
    });

    // --- 1. Reset: HEAD moves between describe and execute (the target the user read is gone).
    await openRepo(page, repo.id, name, 'Thao tác');
    await pickSection(page, 'Reset');
    await fillRef(page, 'Reset về (nhánh, tag hoặc sha)', 'HEAD~1');
    await panel(page).getByRole('radio', { name: /^Hard/ }).check();
    await panel(page).getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();
    const dialog = page.getByRole('dialog', { name: /Xác nhận: Reset cứng/ });
    await expect(dialog.getByText(/Mã xác nhận dùng một lần/)).toBeVisible();

    const newest = await commitFile(dir, 'three.txt', '3\n', 'feat: ba');
    await dialog.getByRole('button', { name: 'Reset cứng (reset --hard)' }).click();
    await expect(dialog.getByText('Mô tả đã thay đổi')).toBeVisible();
    await expect(dialog).toContainText('Chưa có gì bị thay đổi');
    await expect(dialog).toContainText(
      /Mã xác nhận không hợp lệ|Trạng thái repository đã thay đổi/,
    );
    // Nothing was executed and nothing retried by itself.
    expect(head(dir)).toBe(newest);
    expect(existsSync(join(dir, 'three.txt'))).toBe(true);

    // The user reads the new description and confirms again: now it runs, on the new state.
    await dialog.getByRole('button', { name: 'Reset cứng (reset --hard)' }).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(() => subjects(dir))
      .toEqual(['feat: hai', 'feat: một', 'chore: initial commit']);
    expect(existsSync(join(dir, 'three.txt'))).toBe(false);

    // --- 2. Discard: the working tree changes under the user's eyes -> the token is stale.
    await write(dir, 'one.txt', 'sửa lần 1\n');
    await selectTab(page, 'Thay đổi');
    await page.getByRole('button', { name: 'Làm mới', exact: true }).click();
    await page.getByRole('button', { name: 'Bỏ thay đổi của one.txt' }).click();
    const discard = page.getByRole('dialog', { name: 'Xác nhận: Bỏ thay đổi' });
    await expect(discard.getByText(/Mã xác nhận dùng một lần/)).toBeVisible();
    await write(dir, 'two.txt', 'sửa thêm file khác\n');
    await discard.getByRole('button', { name: 'Bỏ thay đổi', exact: true }).click();
    await expect(discard.getByText('Mô tả đã thay đổi')).toBeVisible();
    await expect(discard).toContainText('Trạng thái repository đã thay đổi');
    expect(await readFile(join(dir, 'one.txt'), 'utf8')).toBe('sửa lần 1\n');
    expect(await readFile(join(dir, 'two.txt'), 'utf8')).toBe('sửa thêm file khác\n');
    await discard.getByRole('button', { name: 'Bỏ thay đổi', exact: true }).click();
    await expect(discard).toBeHidden();
    await expect.poll(() => readFile(join(dir, 'one.txt'), 'utf8')).toBe('1\n');

    // --- 3. A token is single-use: replaying a used token through the API is refused (412).
    const described = await dataOf<{ confirmationToken: string }>(
      await api.post(`/api/v1/repos/${repo.id}/git/operations/describe`, {
        data: { operation: 'resetHard', ref: 'HEAD~1' },
      }),
    );
    const request = {
      operation: 'resetHard',
      ref: 'HEAD~1',
      confirmation: { token: described.confirmationToken },
    };
    await dataOf(
      await api.post(`/api/v1/repos/${repo.id}/git/operations/execute`, { data: request }),
    );
    const after = head(dir);
    const replay = await api.post(`/api/v1/repos/${repo.id}/git/operations/execute`, {
      data: request,
    });
    expect(replay.status()).toBe(412);
    expect((await failureOf(replay)).code).toBe('CONFIRMATION_REQUIRED');
    expect(head(dir)).toBe(after);
  });
});

test.describe('advanced git: interactive rebase', () => {
  test('reorder + squash + drop in the todo editor: the dialog lists exactly what happens and the history on disk matches', async ({
    page,
  }) => {
    api = await createSession(page);
    const sha: Record<string, string> = {};
    const { dir, name, repo } = await advancedRepo('rebase', async (d) => {
      git(d, 'checkout', '-q', '-b', 'rb');
      for (const letter of ['a', 'b', 'c', 'd']) {
        sha[letter] = await commitFile(
          d,
          `${letter}.txt`,
          `${letter}\n`,
          `${letter.toUpperCase()}: thêm ${letter}`,
        );
      }
    });
    const short = (letter: string) => (sha[letter] as string).slice(0, 7);
    await openRepo(page, repo.id, name, 'Thao tác');
    await pickSection(page, 'Rebase -i');
    await fillRef(page, 'Rebase lên (onto)', 'main');
    await panel(page).getByRole('button', { name: 'Tải danh sách commit' }).click();
    const list = panel(page).getByRole('list', { name: 'Danh sách commit của rebase tương tác' });
    await expect(list.getByRole('listitem')).toHaveCount(4);
    // Oldest first, like git's own todo list.
    await expect(list.getByRole('listitem').nth(0)).toContainText('A: thêm a');
    await expect(list.getByRole('listitem').nth(3)).toContainText('D: thêm d');
    await expect(panel(page).getByText('Chưa có thay đổi nào so với rebase thường')).toBeVisible();
    await expect(
      panel(page).getByRole('button', { name: 'Xem hậu quả và xác nhận…' }),
    ).toBeDisabled();

    const row = (letter: string) => list.getByRole('listitem').filter({ hasText: short(letter) });
    // B -> squash, C -> drop, D moves up twice (above B): so B is squashed into D.
    await chooseOption(
      page,
      row('b').getByRole('combobox', { name: `Hành động của commit ${short('b')}` }),
      /^squash/,
    );
    await chooseOption(
      page,
      row('c').getByRole('combobox', { name: `Hành động của commit ${short('c')}` }),
      /^drop/,
    );
    for (let step = 0; step < 2; step += 1) {
      await row('d')
        .getByRole('button', { name: new RegExp(`Đưa commit ${short('d')} lên`) })
        .click();
    }
    await expect(list.getByRole('listitem').nth(1)).toContainText('D: thêm d');
    await panel(page).getByRole('button', { name: 'Xem hậu quả và xác nhận…' }).click();

    const dialog = page.getByRole('dialog', { name: /Xác nhận: Rebase tương tác/ });
    const summary = dialog.getByLabel('Tóm tắt thay đổi lịch sử');
    await expect(summary.getByLabel('Commit bị bỏ')).toContainText(short('c'));
    await expect(summary.getByLabel('Commit bị bỏ')).toContainText('C: thêm c');
    await expect(summary.getByLabel(`Commit gộp vào ${short('d')}`)).toContainText(short('b'));
    await expect(summary).toContainText('Đổi thứ tự');
    await expect(dialog.getByRole('list', { name: 'Hậu quả' })).toBeVisible();
    await expect(dialog.getByText(/Mã xác nhận dùng một lần/)).toBeVisible();
    // Describing rewrote nothing.
    expect(head(dir)).toBe(sha.d);
    expect(subjects(dir, 'main..HEAD')).toEqual([
      'D: thêm d',
      'C: thêm c',
      'B: thêm b',
      'A: thêm a',
    ]);

    await dialog.getByRole('button', { name: 'Rebase tương tác (rebase -i)' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => subjects(dir, 'main..HEAD')).toEqual(['D: thêm d', 'A: thêm a']);
    // B is squashed into D (its message is kept in the body), C is gone, nothing is left dangling.
    expect(git(dir, 'log', '-1', '--format=%B').trim()).toContain('B: thêm b');
    expect(git(dir, 'ls-tree', '-r', '--name-only', 'HEAD').trim().split('\n').sort()).toEqual([
      'README.md',
      'a.txt',
      'b.txt',
      'd.txt',
    ]);
    expect(git(dir, 'status', '--porcelain').trim()).toBe('');
    expect(existsSync(join(dir, '.git', 'rebase-merge'))).toBe(false);
    expect(git(dir, 'branch', '--show-current').trim()).toBe('rb');
    await expect(banner(page)).toHaveCount(0);

    // The reflog records the rewrite, so the old tip is recoverable.
    expect(git(dir, 'cat-file', '-t', sha.d as string).trim()).toBe('commit');
  });
});

test.describe('changes: the content of an untracked file', () => {
  test('an untracked file is shown whole as a new file, stays untracked, and nothing outside the repo is read', async ({
    page,
  }) => {
    api = await createSession(page);
    const outside = join(ws.root, 'outside-secret.txt');
    const { dir, name, repo } = await advancedRepo('untracked', async (d) => {
      await commitFile(d, '.gitignore', 'ignored.env\n', 'chore: ignore');
      await write(d, 'ghi chú mới.txt', 'dòng một\ndòng hai\ndòng ba\n');
      await write(d, 'crlf.txt', 'a\r\nb\r\n');
      await write(d, 'empty.txt', '');
      await write(d, 'ignored.env', 'TOKEN=bí-mật\n');
      await write(d, 'big.log', 'dòng nhật ký dài\n'.repeat(30_000));
      await write(d, 'tools/-dash.sh', '#!/bin/sh\necho hi\n');
    });
    await write(ws.root, 'outside-secret.txt', 'ngoài repo\n');
    // A link out of the repository: the portal must not follow it.
    await symlink(outside, join(dir, 'link-out.txt'));
    await openRepo(page, repo.id, name, 'Thay đổi');

    const status = () => git(dir, 'status', '--porcelain=v2', '--untracked-files=all');
    const indexBefore = git(dir, 'ls-files', '--stage');
    const statusBefore = status();
    const row = (path: string) =>
      page.locator('.dwp-cfile-select').filter({ hasText: path }).first();
    const region = (path: string) => page.getByRole('region', { name: `Diff của ${path}` });

    await row('ghi chú mới.txt').click();
    await expect(page.getByText('File mới (chưa theo dõi)').first()).toBeVisible();
    const lines = region('ghi chú mới.txt').locator('.dwp-diff-line.is-add');
    await expect(lines).toHaveCount(3);
    await expect(lines.first()).toContainText('dòng một');
    await expect(page.locator('.dwp-diff-counts')).toHaveText(/\+3.*−0/);

    await row('crlf.txt').click();
    await expect(region('crlf.txt').locator('.dwp-diff-line.is-add')).toHaveCount(2);

    await row('empty.txt').click();
    await expect(page.getByText('File mới rỗng')).toBeVisible();

    await row('-dash.sh').click();
    await expect(region('tools/-dash.sh').locator('.dwp-diff-line.is-add')).toHaveCount(2);

    // A big file: the start is shown, with a notice.
    await row('big.log').click();
    await expect(page.getByText('File mới quá lớn nên chỉ hiển thị phần đầu')).toBeVisible();
    await expect(region('big.log').locator('.dwp-diff-line.is-add').first()).toContainText(
      'dòng nhật ký dài',
    );

    // Two columns: the old side stays empty.
    await page.getByRole('button', { name: 'Diff 2 cột (cũ | mới)' }).click();
    await expect(region('big.log').locator('.dwp-diff-half.is-empty').first()).toBeAttached();
    await page.getByRole('button', { name: 'Diff 2 cột (cũ | mới)' }).click();

    // The ignored file is not listed at all, and asking for it by name does not leak it.
    await expect(page.locator('.dwp-cfile-select').filter({ hasText: 'ignored.env' })).toHaveCount(
      0,
    );
    const api_ = api as Api;
    const ignored = await dataOf<{ patch: string; untracked?: boolean }>(
      await api_.get(
        `/api/v1/repos/${repo.id}/git/diff?untracked=true&path=${encodeURIComponent('ignored.env')}`,
      ),
    );
    expect(ignored.patch).toBe('');
    expect(ignored.untracked).toBeUndefined();

    // A path that leaves the repository, or a link that does, is refused.
    for (const path of ['../outside-secret.txt', 'link-out.txt', '.git/config']) {
      const response = await api_.get(
        `/api/v1/repos/${repo.id}/git/diff?untracked=true&path=${encodeURIComponent(path)}`,
      );
      expect(response.status(), path).toBe(403);
      expect(await response.text()).not.toContain('ngoài repo');
    }

    // Looking never changed the repository: same index, same status, same files.
    expect(git(dir, 'ls-files', '--stage')).toBe(indexBefore);
    expect(status()).toBe(statusBefore);
    expect(git(dir, 'ls-files', '--others', '--exclude-standard', '-z')).toContain(
      'ghi chú mới.txt',
    );

    // Stage it: the same file now reads as a staged new file, still whole.
    await page.getByRole('button', { name: 'Stage ghi chú mới.txt', exact: true }).click();
    await row('ghi chú mới.txt').click();
    await expect(page.getByText('Đã stage (so với HEAD)').first()).toBeVisible();
    await expect(region('ghi chú mới.txt').locator('.dwp-diff-line.is-add')).toHaveCount(3);
  });
});
