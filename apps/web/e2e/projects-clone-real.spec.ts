import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type Page } from '@playwright/test';
import { ensureTools } from './list-support';
import {
  createProject,
  createSession,
  dataOf,
  expect,
  git,
  makeWorkspace,
  purge,
  registerRepo,
  repoByPath,
  seededRemote,
  subjects,
  write,
  type Api,
  type Workspace,
} from './repos-git-real-support';

// Real API + real filesystem + real `git` (T080, Phase 9): clone from the Projects page, editing a
// project, modules, record duplication onto a second folder, and the shared list frame
// (pagination, search, view modes, density, remembered choice) on real data. Names are unique per
// run because the e2e database is shared; every record and directory is removed in afterEach.

test.describe.configure({ timeout: 180_000 });
test.skip(process.platform === 'win32', 'These tests drive real git/processes on Linux/macOS.');

// antd keeps the (invisible) loading icon of a button that has just finished loading in the DOM, so
// its accessible name can read "loading Clone" for a while.
const cloneButtonName = /^(loading )?Clone$/;

let api: Api | null = null;
let ws: Workspace;

test.beforeEach(async ({ page }) => {
  api = null;
  ws = await makeWorkspace('projects');
  await page.setViewportSize({ width: 1280, height: 900 });
});

test.afterEach(async () => {
  await purge(api, ws);
});

type ProjectView = {
  id: string;
  name: string;
  path: string;
  description: string;
  defaultPort: number | null;
  tags: string[];
};
type ModuleView = { id: string; name: string; path: string; kind: string | null };
type ActionView = {
  id: string;
  name: string;
  workingDirectory?: string | null;
  executable: string;
};

const projectOf = async (client: Api, id: string) =>
  dataOf<ProjectView>(await client.get(`/api/v1/projects/${id}`));
const modulesOf = async (client: Api, id: string) =>
  dataOf<ModuleView[]>(await client.get(`/api/v1/projects/${id}/modules`));
const actionsOf = async (client: Api, id: string) =>
  dataOf<ActionView[]>(await client.get(`/api/v1/projects/${id}/actions`));

// ---------------------------------------------------------------------------------------------
// Clone from the Projects page
// ---------------------------------------------------------------------------------------------

test.describe('clone from the Projects page', () => {
  test('refuses a non-empty target, then clones from a bare remote and opens the new project', async ({
    page,
  }) => {
    api = await createSession(page);
    const { bare } = await seededRemote(ws.root, 'upstream', [
      { file: 'a.txt', content: 'một\n', message: 'feat: một' },
      { file: 'b.txt', content: 'hai\n', message: 'feat: hai' },
    ]);
    const parent = join(ws.root, 'clones');
    await mkdir(join(parent, `taken-${ws.suffix}`), { recursive: true });
    await write(join(parent, `taken-${ws.suffix}`), 'keep.txt', 'giữ lại\n');
    const projectName = `cloned-project-${ws.suffix}`;

    await page.goto('/projects');
    await expect(page.getByText('Đang tải danh sách project')).toBeHidden();
    await page.getByRole('button', { name: 'Clone từ remote' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Clone từ remote' });
    await expect(dialog.getByText('portal không lưu mật khẩu hay token')).toBeVisible();
    await expect(
      dialog.getByRole('checkbox', { name: 'Đăng ký thành project sau khi clone' }),
    ).toBeChecked();

    // A target that exists and is not empty is refused up front, nothing is overwritten.
    await dialog.locator('#clone-url').fill(bare);
    await dialog.locator('#clone-directory').fill(parent);
    await dialog.locator('#clone-name').fill(`taken-${ws.suffix}`);
    await dialog.getByRole('button', { name: cloneButtonName }).click();
    const refused = dialog.getByRole('alert').filter({ hasText: 'Thư mục đích đã tồn tại' });
    await expect(refused).toBeVisible();
    await expect(refused).toContainText('Đổi tên thư mục đích');
    expect(existsSync(join(parent, `taken-${ws.suffix}`, '.git'))).toBe(false);

    // A free target: the job runs, and the new project opens by itself.
    const target = join(parent, `fresh-${ws.suffix}`);
    await dialog.locator('#clone-name').fill(`fresh-${ws.suffix}`);
    await dialog.locator('#clone-project-name').fill(projectName);
    await expect(dialog.getByText(`Sẽ clone vào ${target}`)).toBeVisible();
    await dialog.getByRole('button', { name: cloneButtonName }).click();
    await expect(page).toHaveURL(/\/projects\/[^/]+$/, { timeout: 60_000 });
    await expect(
      page.getByRole('heading', { level: 2, name: projectName, exact: true }),
    ).toBeVisible();

    const projectId = /\/projects\/([^/?]+)/.exec(page.url())?.[1] ?? '';
    expect(await projectOf(api, projectId)).toMatchObject({ name: projectName, path: target });
    expect(subjects(target)).toEqual(['feat: hai', 'feat: một']);
    expect(git(target, 'remote', 'get-url', 'origin').trim()).toBe(bare);
    // The folder is a registered repository as well, linked to the project.
    const repo = await repoByPath(api, target, ws.suffix);
    const detail = await dataOf<{ isGit: boolean; projects: Array<{ id: string }> }>(
      await api.get(`/api/v1/repos/${repo.id}`),
    );
    expect(detail.isGit).toBe(true);
    expect(detail.projects.map((item) => item.id)).toEqual([projectId]);
    // The refused attempt left the existing folder as it was.
    expect(await readFile(join(parent, `taken-${ws.suffix}`, 'keep.txt'), 'utf8')).toBe(
      'giữ lại\n',
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Edit a project, modules, duplicate the record
// ---------------------------------------------------------------------------------------------

const RUN_MARKER =
  "require('node:fs').writeFileSync('marker.txt', require('node:path').basename(process.cwd()) + '@' + process.cwd());";

test.describe('project editing, modules and record duplication', () => {
  test('edits metadata through the panel, manages modules, and duplicates the record onto a second folder', async ({
    page,
  }) => {
    api = await createSession(page);
    const source = join(ws.root, `source-${ws.suffix}`);
    const copy = join(ws.root, `copy-${ws.suffix}`);
    for (const folder of ['web', 'api', 'tools', 'scratch'])
      await mkdir(join(source, folder), { recursive: true });
    await mkdir(join(copy, 'web'), { recursive: true });
    const original = `proj-${ws.suffix}`;
    const renamed = `proj-renamed-${ws.suffix}`;
    const projectId = await createProject(api, original, source);
    const runWeb = `RunWeb ${ws.suffix}`;
    const runTools = `RunTools ${ws.suffix}`;
    for (const [name, directory] of [
      [runWeb, 'web'],
      [runTools, 'tools'],
    ] as const) {
      const created = await api.post(`/api/v1/projects/${projectId}/actions`, {
        data: {
          category: 'run',
          name,
          executable: process.execPath,
          args: ['-e', RUN_MARKER],
          workingDirectory: directory,
        },
      });
      expect(created.status()).toBe(201);
    }

    // --- Edit the metadata through the panel; the API reflects exactly what was saved.
    await page.goto(`/projects/${projectId}`);
    await page.getByRole('button', { name: 'Chỉnh sửa' }).click();
    const drawer = page.getByRole('dialog', { name: 'Chỉnh sửa project' });
    await expect(drawer.getByLabel('Tên project')).toHaveValue(original);
    await expect(drawer.getByRole('button', { name: 'Lưu thay đổi' })).toBeDisabled();
    await drawer.getByLabel('Tên project').fill(renamed);
    await drawer.getByLabel('Mô tả').fill('Mô tả sau khi sửa trên giao diện');
    await drawer.getByLabel('Cổng mặc định').fill('4321');
    const tags = drawer.getByRole('combobox', { name: 'Tags' });
    await tags.fill('e2e');
    await tags.press('Enter');
    await tags.fill('khu-vực');
    await tags.press('Enter');
    await drawer.getByRole('button', { name: 'Lưu thay đổi' }).click();
    await expect(page.getByRole('dialog', { name: 'Chỉnh sửa project' })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: renamed, exact: true })).toBeVisible();
    await expect(page.getByText('Mô tả sau khi sửa trên giao diện')).toBeVisible();
    const saved = await projectOf(api, projectId);
    expect(saved).toMatchObject({
      name: renamed,
      description: 'Mô tả sau khi sửa trên giao diện',
      defaultPort: 4321,
      path: source,
    });
    expect([...saved.tags].sort()).toEqual(['e2e', 'khu-vực']);

    // --- Modules: add three, delete one (confirmed). "scratch" is not in the second folder.
    const modules = page.getByRole('list', { name: 'Danh sách module' });
    for (const [moduleName, folder] of [
      ['web', 'web'],
      ['api', 'api'],
      ['scratch', 'scratch'],
    ] as const) {
      await page.getByRole('button', { name: 'Thêm module' }).first().click();
      const add = page.getByRole('dialog', { name: 'Thêm module' });
      await add.getByLabel('Tên module').fill(moduleName);
      await add.getByLabel('Thư mục module').fill(folder);
      await add.getByLabel('Loại').fill('service');
      await add.getByRole('button', { name: 'Thêm module' }).click();
      await expect(modules).toContainText(moduleName);
    }
    expect((await modulesOf(api, projectId)).map((item) => item.name).sort()).toEqual([
      'api',
      'scratch',
      'web',
    ]);
    await page.getByRole('button', { name: 'Sửa module scratch' }).click();
    const edit = page.getByRole('dialog', { name: 'Sửa module scratch' });
    await edit.getByLabel('Tên module').fill('scratch-old');
    await edit.getByRole('button', { name: 'Lưu module' }).click();
    await expect(modules).toContainText('scratch-old');
    await page.getByRole('button', { name: 'Xóa module scratch-old' }).click();
    const remove = page.getByRole('dialog', { name: 'Xóa module scratch-old?' });
    await expect(remove).toContainText('không bị xóa');
    expect(await modulesOf(api, projectId)).toHaveLength(3);
    await remove.getByRole('button', { name: 'Xóa module' }).click();
    await expect(modules).not.toContainText('scratch-old');
    expect((await modulesOf(api, projectId)).map((item) => item.name).sort()).toEqual([
      'api',
      'web',
    ]);
    expect(existsSync(join(source, 'scratch'))).toBe(true);

    // --- Duplicate onto the second folder: the same folder as the source is refused up front.
    await page.getByRole('button', { name: 'Nhân bản record' }).click();
    const duplicate = page.getByRole('dialog', { name: `Nhân bản record ${renamed}` });
    await expect(duplicate.getByLabel('Tên bản sao')).toHaveValue(`${renamed} (bản sao)`);
    await duplicate.getByLabel('Thư mục của bản sao').fill(source);
    await duplicate.getByRole('button', { name: 'Nhân bản record' }).click();
    await expect(duplicate.getByText(/Mỗi thư mục chỉ có một record project/)).toBeVisible();

    await duplicate.getByLabel('Thư mục của bản sao').fill(copy);
    await duplicate.getByRole('button', { name: 'Nhân bản record' }).click();

    // Items whose sub-folder is missing in the copy are listed, not silently dropped.
    const result = page.getByRole('dialog', { name: 'Đã nhân bản record' });
    const skipped = result.getByRole('list', { name: 'Mục bị bỏ qua' });
    await expect(result.getByText(/2 mục không được sao chép/)).toBeVisible();
    await expect(skipped).toContainText('api');
    await expect(skipped).toContainText(runTools);
    await expect(skipped).not.toContainText('web');
    await expect(skipped).not.toContainText(runWeb);
    await expect(result).toContainText('1 module và 1 action');
    await result.getByRole('button', { name: 'Mở project mới' }).click();
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);
    const copyId = /\/projects\/([^/?]+)/.exec(page.url())?.[1] ?? '';
    expect(copyId).not.toBe(projectId);
    await expect(
      page.getByRole('heading', { level: 2, name: `${renamed} (bản sao)`, exact: true }),
    ).toBeVisible();

    // The record in the API: copied fields, the new path, only what exists there.
    expect(await projectOf(api, copyId)).toMatchObject({
      name: `${renamed} (bản sao)`,
      path: copy,
      defaultPort: 4321,
      description: 'Mô tả sau khi sửa trên giao diện',
    });
    expect((await projectOf(api, copyId)).tags.sort()).toEqual(['e2e', 'khu-vực']);
    expect((await modulesOf(api, copyId)).map((item) => item.name)).toEqual(['web']);
    expect((await actionsOf(api, copyId)).map((item) => item.name)).toEqual([runWeb]);
    // The source stays as it was.
    expect((await modulesOf(api, projectId)).map((item) => item.name).sort()).toEqual([
      'api',
      'web',
    ]);
    expect(await actionsOf(api, projectId)).toHaveLength(2);

    // The new project runs its action in the NEW folder (not in the source).
    const modulesOfCopy = page.getByRole('list', { name: 'Danh sách module' });
    await expect(modulesOfCopy.getByRole('listitem')).toHaveCount(1);
    await page.getByRole('button', { name: `Chạy ${runWeb}` }).click();
    await expect(page.getByText(/Kết thúc: thành công/)).toBeVisible({ timeout: 30_000 });
    const marker = await readFile(join(copy, 'web', 'marker.txt'), 'utf8');
    expect(marker).toBe(`web@${join(copy, 'web')}`);
    expect(existsSync(join(source, 'web', 'marker.txt'))).toBe(false);

    // A second duplicate onto a folder that already has a project is a clear conflict.
    await page.goto(`/projects/${projectId}`);
    await page.getByRole('button', { name: 'Nhân bản record' }).click();
    const again = page.getByRole('dialog', { name: `Nhân bản record ${renamed}` });
    await again.getByLabel('Thư mục của bản sao').fill(copy);
    await again.getByRole('button', { name: 'Nhân bản record' }).click();
    await expect(again.getByText('Không nhân bản được')).toBeVisible();
    expect(
      (await dataOf<unknown[]>(await api.get(`/api/v1/projects?search=${ws.suffix}&limit=50`)))
        .length,
    ).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------
// The shared list frame on real data (>= 12 records)
// ---------------------------------------------------------------------------------------------

const COUNT = 12;
const pad = (index: number) => String(index).padStart(2, '0');
const frame = (page: Page) => page.locator('.dwp-lv').first();
const pager = (page: Page, label: string) =>
  page.getByRole('navigation', { name: `Phân trang ${label}` });
const modeButton = (page: Page, label: 'Lưới' | 'Danh sách' | 'Chi tiết') =>
  page.getByRole('group', { name: 'Chế độ xem' }).getByRole('button', { name: label });
const sizeLabels = {
  small: /^(Nhỏ|Small)$/,
  normal: /^(Vừa|Normal)$/,
  large: /^(Lớn|Large)$/,
  huge: /^(Rất lớn|Huge)$/,
} as const;
type Size = keyof typeof sizeLabels;
const sizeButton = (page: Page, size: Size) =>
  page.getByRole('group', { name: 'Cỡ hiển thị' }).getByRole('button', { name: sizeLabels[size] });
// Projects keeps the density in the "Hiển thị" dialog (list frame v2); Repositories still has the
// old toolbar with the group in view. Open the dialog when there is one.
async function pickSize(page: Page, size: Size) {
  await ensureTools(page);
  const view = page.getByRole('button', { name: 'Hiển thị' });
  if (await view.count()) await view.click();
  await sizeButton(page, size).click();
  if (await view.count()) await page.keyboard.press('Escape');
}

async function exercise(
  page: Page,
  config: {
    url: string;
    label: string;
    searchLabel: string;
    item: RegExp;
    storageKey: string;
    prefix: string;
  },
) {
  await page.goto(config.url);
  const search = page.getByRole('searchbox', { name: config.searchLabel });
  await search.fill(config.prefix);
  const items = page.getByRole('button', { name: config.item });

  // 12 records, 25 per page by default: everything fits; then 10 per page -> 10 + 2.
  await expect(items).toHaveCount(COUNT);
  await pager(page, config.label).locator('.ant-select').click();
  await page.getByTitle('10 / trang').click();
  await expect(items).toHaveCount(10);
  await expect(items.first()).toHaveText(`${config.prefix}-${pad(1)}`);
  await expect(pager(page, config.label)).toContainText(`1–10 / ${COUNT}`);
  await pager(page, config.label).getByTitle('2', { exact: true }).click();
  await expect(items).toHaveCount(COUNT - 10);
  await expect(items.first()).toHaveText(`${config.prefix}-${pad(11)}`);
  await expect(page).toHaveURL(/page=2/);
  await pager(page, config.label).getByTitle('1', { exact: true }).click();
  await expect(items.first()).toHaveText(`${config.prefix}-${pad(1)}`);

  // Search narrows the list (and returns to page 1).
  await search.fill(`${config.prefix}-07`);
  await expect(items).toHaveCount(1);
  await expect(items.first()).toHaveText(`${config.prefix}-07`);
  await search.fill(config.prefix);
  await expect(items).toHaveCount(10);

  // Grid / list / detail, same records every time.
  await modeButton(page, 'Lưới').click();
  await expect(frame(page)).toHaveAttribute('data-mode', 'grid');
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(items).toHaveCount(10);
  await modeButton(page, 'Danh sách').click();
  await expect(frame(page)).toHaveAttribute('data-mode', 'list');
  await expect(frame(page).locator('.dwp-lv-row')).toHaveCount(10);
  await modeButton(page, 'Chi tiết').click();
  await expect(frame(page)).toHaveAttribute('data-mode', 'detail');
  await expect(page.getByRole('table')).toBeVisible();
  await expect(items).toHaveCount(10);

  // Density: four sizes, each pressed in turn, and the card padding grows with it.
  await modeButton(page, 'Lưới').click();
  const padding = () =>
    frame(page)
      .locator('.dwp-lv-card')
      .first()
      .evaluate((element) => parseFloat(getComputedStyle(element).paddingLeft));
  const measured: number[] = [];
  for (const size of ['small', 'normal', 'large', 'huge'] as const) {
    await pickSize(page, size);
    await expect(frame(page)).toHaveAttribute('data-size', size);
    measured.push(await padding());
  }
  expect(measured[0]).toBeLessThan(measured[1] as number);
  expect(measured[1]).toBeLessThan(measured[2] as number);
  expect(measured[2]).toBeLessThan(measured[3] as number);

  // The choice is remembered: a fresh visit without a query string restores mode and size.
  await modeButton(page, 'Danh sách').click();
  await pickSize(page, 'large');
  await page.goto(config.url);
  await expect(frame(page)).toHaveAttribute('data-mode', 'list');
  await expect(frame(page)).toHaveAttribute('data-size', 'large');
  const stored = await page.evaluate((key) => localStorage.getItem(key), config.storageKey);
  expect(JSON.parse(stored ?? '{}')).toMatchObject({ mode: 'list', size: 'large' });
  await page.reload();
  await expect(frame(page)).toHaveAttribute('data-mode', 'list');
  await expect(frame(page)).toHaveAttribute('data-size', 'large');
}

test.describe('list frame on real data', () => {
  test('Projects: 12 records page by 10, search, view modes, density and remembered choice', async ({
    page,
  }) => {
    api = await createSession(page);
    const prefix = `lv-${ws.suffix}`;
    for (let index = 1; index <= COUNT; index += 1) {
      const folder = join(ws.root, `${prefix}-${pad(index)}`);
      await mkdir(folder);
      await createProject(api, `${prefix}-${pad(index)}`, folder);
    }
    await exercise(page, {
      url: '/projects',
      label: 'project',
      searchLabel: 'Tìm project',
      item: new RegExp(`^lv-${ws.suffix}-\\d+$`),
      storageKey: 'dwp.list.projects',
      prefix,
    });
  });

  test('Repositories: 12 records are paged by the server (limit/offset), with search, modes and density', async ({
    page,
  }) => {
    api = await createSession(page);
    const prefix = `lv-${ws.suffix}`;
    for (let index = 1; index <= COUNT; index += 1) {
      const folder = join(ws.root, `${prefix}-${pad(index)}`);
      await mkdir(folder);
      await registerRepo(api, folder, `${prefix}-${pad(index)}`);
    }
    const listCalls: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/v1/repos' && request.method() === 'GET')
        listCalls.push(url.search);
    });
    await exercise(page, {
      url: '/repositories',
      label: 'repository',
      searchLabel: 'Tìm repository',
      item: new RegExp(`^lv-${ws.suffix}-\\d+$`),
      storageKey: 'dwp.list.repositories',
      prefix,
    });
    // The server did the paging and the searching (not the browser).
    expect(
      listCalls.some((search) => search.includes('limit=10') && search.includes('offset=10')),
    ).toBe(true);
    expect(listCalls.some((search) => search.includes(`query=${prefix}-07`))).toBe(true);
    const page1 = await dataOf<unknown[]>(
      await api.get(`/api/v1/repos?query=${prefix}&limit=10&offset=0`),
    );
    expect(page1).toHaveLength(10);
  });
});
