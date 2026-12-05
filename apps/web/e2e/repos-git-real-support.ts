import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  expect as baseExpect,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
} from '@playwright/test';

// Shared helpers of the real-server Git specs (repos-git-real, projects-clone-real). Everything
// here talks to the real API, real `git` and real temporary directories; nothing is mocked. Remotes
// are always BARE repositories inside the test's own temporary directory (never the network).

/** The dev server and real git share a loaded machine: generous waits. */
export const expect = baseExpect.configure({ timeout: 20_000 });

export type Api = APIRequestContext;

export async function createSession(page: Page): Promise<Api> {
  const response = await page.request.post('/api/v1/session');
  expect(response.ok()).toBe(true);
  return page.request;
}

export async function dataOf<T>(response: APIResponse, status = 200): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return ((await response.json()) as { data: T }).data;
}

export type ApiFailure = {
  status: number;
  code: string;
  errorCode: string | undefined;
  details: Record<string, unknown>;
};

export async function failureOf(response: APIResponse): Promise<ApiFailure> {
  const body = (await response.json()) as {
    error: { code: string; details?: Record<string, unknown> };
  };
  const details = body.error.details ?? {};
  return {
    status: response.status(),
    code: body.error.code,
    errorCode: typeof details.errorCode === 'string' ? details.errorCode : undefined,
    details,
  };
}

// --- Real git ------------------------------------------------------------------------------------

/** Real git, isolated from the developer's own configuration (no gpg, no hooks, no prompts). */
export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_EDITOR: 'true',
      GIT_AUTHOR_NAME: 'E2E Author',
      GIT_AUTHOR_EMAIL: 'author@example.invalid',
      GIT_COMMITTER_NAME: 'E2E Committer',
      GIT_COMMITTER_EMAIL: 'committer@example.invalid',
    },
  });
}

/** Local identity so that commits made by the portal itself never depend on the machine's config. */
export function identify(dir: string): void {
  git(dir, 'config', 'user.name', 'E2E User');
  git(dir, 'config', 'user.email', 'e2e@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
}

export function head(dir: string, ref = 'HEAD'): string {
  return git(dir, 'rev-parse', ref).trim();
}

export function subjects(dir: string, range = 'HEAD'): string[] {
  const out = git(dir, 'log', '--format=%s', range).trim();
  return out === '' ? [] : out.split('\n');
}

export async function write(dir: string, file: string, content: string): Promise<void> {
  const target = join(dir, file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}

/** Writes `file`, commits it and returns the new commit sha. */
export async function commitFile(
  dir: string,
  file: string,
  content: string,
  message: string,
): Promise<string> {
  await write(dir, file, content);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return head(dir);
}

/** A repository with local identity and a first commit, on `main`. */
export async function newRepo(dir: string, firstFile = 'README.md'): Promise<string> {
  await mkdir(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  identify(dir);
  return commitFile(dir, firstFile, '# e2e\n', 'chore: initial commit');
}

/** An empty bare repository (a local stand-in for a remote server). */
export function newBare(dir: string): string {
  git(tmpdir(), 'init', '-q', '--bare', '-b', 'main', dir);
  return dir;
}

/** Clones a bare/remote repository with git itself and gives the clone a local identity. */
export function cloneWithGit(remote: string, dir: string): string {
  git(tmpdir(), 'clone', '-q', remote, dir);
  identify(dir);
  git(dir, 'checkout', '-q', 'main');
  return dir;
}

/**
 * A bare remote holding `main` with the given commits (oldest first). Returns the bare path and the
 * seeding working copy (kept so tests can add more commits as "someone else").
 */
export async function seededRemote(
  root: string,
  name: string,
  commits: Array<{ file: string; content: string; message: string }>,
): Promise<{ bare: string; seed: string }> {
  const bare = newBare(join(root, `${name}.git`));
  const seed = join(root, `${name}-seed`);
  await mkdir(seed, { recursive: true });
  git(seed, 'init', '-q', '-b', 'main');
  identify(seed);
  for (const commit of commits) await commitFile(seed, commit.file, commit.content, commit.message);
  git(seed, 'remote', 'add', 'origin', bare);
  git(seed, 'push', '-q', 'origin', 'main');
  return { bare, seed };
}

// --- Workspace + cleanup ------------------------------------------------------------------------

export type Workspace = { root: string; suffix: string };

/** A unique temporary directory (real path, no symlinks); `suffix` makes record names unique. */
export async function makeWorkspace(prefix: string): Promise<Workspace> {
  const suffix = Math.random().toString(36).slice(2, 8);
  const root = await realpath(await mkdtemp(join(tmpdir(), `dwp-e2e-${prefix}-${suffix}-`)));
  return { root, suffix };
}

type RepoLite = { id: string; path: string; name: string };
type ProjectLite = { id: string; path: string; name: string };

/**
 * Removes every repository record and project record that points inside the workspace, then the
 * directory itself. Records only: files outside the temporary directory are never touched.
 */
export async function purge(api: Api | null, workspace: Workspace | null): Promise<void> {
  if (!workspace) return;
  if (api) {
    try {
      const repos = await api.get(`/api/v1/repos?limit=200&query=${workspace.suffix}`);
      if (repos.ok()) {
        for (const repo of ((await repos.json()) as { data: RepoLite[] }).data) {
          if (repo.path.startsWith(workspace.root)) await api.delete(`/api/v1/repos/${repo.id}`);
        }
      }
      const projects = await api.get(`/api/v1/projects?limit=200&search=${workspace.suffix}`);
      if (projects.ok()) {
        for (const project of ((await projects.json()) as { data: ProjectLite[] }).data) {
          if (project.path.startsWith(workspace.root)) {
            await api.delete(`/api/v1/projects/${project.id}`, { data: { confirm: true } });
          }
        }
      }
    } catch {
      // Cleanup is best effort: the directory is removed below either way.
    }
  }
  await rm(workspace.root, { recursive: true, force: true });
}

export async function registerRepo(api: Api, path: string, name?: string): Promise<RepoLite> {
  return dataOf<RepoLite>(
    await api.post('/api/v1/repos', { data: { path, ...(name ? { name } : {}) } }),
    201,
  );
}

export async function createProject(api: Api, name: string, path: string): Promise<string> {
  return (
    await dataOf<{ id: string }>(await api.post('/api/v1/projects', { data: { name, path } }), 201)
  ).id;
}

export async function repoByPath(api: Api, path: string, suffix: string): Promise<RepoLite> {
  const list = await dataOf<RepoLite[]>(await api.get(`/api/v1/repos?limit=200&query=${suffix}`));
  const found = list.find((repo) => repo.path === path);
  expect(found, `repository record for ${path}`).toBeDefined();
  return found as RepoLite;
}

// --- UI helpers ---------------------------------------------------------------------------------

export const tab = (page: Page, name: string): Locator =>
  page.getByRole('tab', { name, exact: true });

/**
 * The 13 old tabs became 6 tabs with sections (docs/design/10 §D2) and a sync drawer. The specs
 * keep speaking in the old names; these helpers click through to where each one lives now.
 */
const SECTIONS: Record<string, { tab: string; section: string }> = {
  Nhánh: { tab: 'Nhánh', section: 'Nhánh' },
  Remote: { tab: 'Nhánh', section: 'Remote' },
  Tag: { tab: 'Nhánh', section: 'Tag' },
  'Thao tác': { tab: 'Nâng cao', section: 'Thao tác' },
  Reflog: { tab: 'Nâng cao', section: 'Reflog' },
  'Nguy hiểm': { tab: 'Nâng cao', section: 'Nguy hiểm' },
};

const syncDrawer = (page: Page): Locator => page.getByRole('dialog', { name: 'Đồng bộ' });

/**
 * The visible tab panel (visited panels stay mounted but hidden, so scope everything to it); while
 * the sync drawer is open it is the drawer too, so "the sync panel" still reads as one locator.
 */
export const panel = (page: Page): Locator => page.getByRole('tabpanel').or(syncDrawer(page));

export async function openRepo(page: Page, repoId: string, name: string, tabName?: string) {
  await page.goto(`/repositories/${repoId}`);
  await expect(page.locator('.dwp-repobar-name')).toHaveText(name, { timeout: 30_000 });
  await expect(page.getByRole('tablist', { name: /^Git của / })).toBeVisible();
  if (tabName) await selectTab(page, tabName);
}

export async function selectTab(page: Page, name: string): Promise<void> {
  if (name === 'Đồng bộ') {
    await page.getByRole('button', { name: /^Đồng bộ/ }).click();
    await expect(syncDrawer(page)).toBeVisible();
    return;
  }
  if (await syncDrawer(page).isVisible()) {
    await page.keyboard.press('Escape');
    await expect(syncDrawer(page)).toBeHidden();
  }
  const target = SECTIONS[name] ?? { tab: name === 'Đồ thị' ? 'Lịch sử' : name, section: null };
  await tab(page, target.tab).click();
  await expect(tab(page, target.tab)).toHaveAttribute('aria-selected', 'true');
  if (target.section) {
    await page
      .locator('.dwp-repo-sections label.ant-radio-button-wrapper')
      .filter({ hasText: new RegExp(`^${target.section}$`) })
      .click();
  }
}

/** Picks an option of an antd Select that is already focused/clickable through `select`. */
export async function chooseOption(
  page: Page,
  select: Locator,
  label: string | RegExp,
  search?: string,
): Promise<void> {
  await select.click();
  if (search !== undefined) await page.keyboard.type(search);
  const matcher =
    typeof label === 'string'
      ? new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
      : label;
  await page
    .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
    .last()
    .locator('.ant-select-item-option')
    .filter({ hasText: matcher })
    .first()
    .click();
}
