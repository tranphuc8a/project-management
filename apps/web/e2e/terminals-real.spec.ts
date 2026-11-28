import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  expect as baseExpect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';

// Real API + real PTY + real bash (T036, US3). Nothing is mocked: keystrokes go through xterm.js,
// the WebSocket and node-pty to a real shell, and the assertions read the rendered xterm rows, the
// real process table and the real log download.
//
// Not covered here, on purpose (do not invent coverage):
//  - backend restart -> sessions become `lost`: the e2e launcher keeps one backend for the whole
//    run and has no fixture to restart it. Covered with `fixture.reopen()` in
//    apps/server/test/terminals/routes.test.ts; the screen's lost state is in terminals.spec.ts.
//  - the running-session limit (DWP_MAX_TERMINAL_SESSIONS, default 16): mocked in terminals.spec.ts.
// Names are unique per run because the e2e database is shared; every PTY, profile, session record
// and temporary directory created here is cleaned up in afterEach.

// The dev server and the PTYs share a loaded machine: generous waits.
const expect = baseExpect.configure({ timeout: 20_000 });
test.describe.configure({ timeout: 150_000 });
test.skip(process.platform === 'win32', 'These tests drive a real bash (Linux/macOS).');

type Api = APIRequestContext;
type Session = {
  id: string;
  name: string;
  cwd: string;
  state: string;
  cols: number | null;
  rows: number | null;
  lastSeq: number;
  projectId: string | null;
  profileId: string | null;
};
type Profile = { id: string; name: string; isDefault: boolean; available: boolean };
type ApiFailure = {
  status: number;
  code: string;
  errorCode: string | undefined;
  details: Record<string, unknown>;
};

// ---------------------------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------------------------

async function createSession(page: Page): Promise<Api> {
  const response = await page.request.post('/api/v1/session');
  expect(response.ok()).toBe(true);
  return page.request;
}

async function dataOf<T>(response: APIResponse, status = 200): Promise<T> {
  expect(response.status(), await response.text()).toBe(status);
  return ((await response.json()) as { data: T }).data;
}

async function failureOf(response: APIResponse): Promise<ApiFailure> {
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

async function createProject(api: Api, name: string, path: string): Promise<string> {
  const response = await api.post('/api/v1/projects', { data: { name, path } });
  return (await dataOf<{ id: string }>(response, 201)).id;
}

async function openTerminal(api: Api, body: Record<string, unknown>): Promise<Session> {
  const response = await api.post('/api/v1/terminals', { data: { cols: 120, rows: 30, ...body } });
  return dataOf<Session>(response, 201);
}

async function getTerminal(api: Api, id: string): Promise<Session> {
  return dataOf<Session>(await api.get(`/api/v1/terminals/${id}`));
}

async function listTerminals(api: Api, projectId: string): Promise<Session[]> {
  const response = await api.get(`/api/v1/terminals?includeClosed=true&projectId=${projectId}`);
  return (await dataOf<{ sessions: Session[] }>(response)).sessions;
}

// ---------------------------------------------------------------------------------------------
// Process helpers (the test process shares the host with the backend and its shells)
// ---------------------------------------------------------------------------------------------

/** A zombie is already dead: kill(pid, 0) still succeeds for it, /proc says `Z`. */
async function isAlive(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = await readFile(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z';
  } catch {
    return false;
  }
}

/** Whether a process whose whole command line is exactly `commandLine` exists. */
function processExists(commandLine: string): boolean {
  try {
    execFileSync('pgrep', ['-fx', commandLine], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function hasCommand(command: string): boolean {
  try {
    execFileSync('sh', ['-c', `command -v ${command}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------------------------

const rowsOf = (page: Page, pane = 0) => page.locator('.dwp-terminal-host .xterm-rows').nth(pane);
const inputOf = (page: Page, pane = 0) =>
  page.getByRole('textbox', { name: 'Nhập lệnh cho terminal' }).nth(pane);
const tabOf = (page: Page, name: string | RegExp) =>
  page.locator('.dwp-term-tab-main', { hasText: name });

const clean = (text: string) => text.split(String.fromCharCode(160)).join(' ');
const screenText = async (page: Page, pane = 0) => clean(await rowsOf(page, pane).innerText());

/** Types one command with the real keyboard into the focused xterm of a pane and presses Enter. */
async function run(page: Page, command: string, pane = 0) {
  await inputOf(page, pane).focus();
  await page.keyboard.type(command);
  await page.keyboard.press('Enter');
}

let counter = 0;
const nextTag = (prefix: string) =>
  `${prefix}${++counter}x${Math.random().toString(36).slice(2, 5)}`;

/**
 * Runs `echo "TAG[<expression>]"` and returns what the shell printed inside the brackets. The typed
 * command line never matches (it still contains `$(`), only the real output does.
 */
async function shout(page: Page, expression: string, pane = 0): Promise<string> {
  const tag = nextTag('OUT');
  await run(page, `echo "${tag}[${expression}]"`, pane);
  const pattern = new RegExp(`${tag}\\[([^$\\]]*)\\]`);
  await expect(rowsOf(page, pane)).toContainText(pattern);
  const match = pattern.exec(await screenText(page, pane));
  return (match?.[1] ?? '').trim();
}

/** The shell is up and answering (typed input is buffered by the tty even before the prompt). */
async function ready(page: Page, pane = 0) {
  await expect(inputOf(page, pane)).toBeAttached();
  expect(await shout(page, '$((40+2))', pane)).toBe('42');
}

/** What xterm.js itself shows: columns from the pixel width of its screen, rows from its DOM. */
async function xtermSize(page: Page, pane = 0): Promise<{ cols: number; rows: number }> {
  return page.evaluate((index) => {
    const host = document.querySelectorAll('.dwp-terminal-host')[index];
    if (!host) throw new Error('no terminal pane');
    const measure = host.querySelector<HTMLElement>('.xterm-char-measure-element');
    const screen = host.querySelector<HTMLElement>('.xterm-screen');
    const cell =
      (measure?.getBoundingClientRect().width ?? 0) / (measure?.textContent?.length || 1);
    return {
      cols: Math.round((screen?.getBoundingClientRect().width ?? 0) / cell),
      rows: host.querySelectorAll('.xterm-rows > div').length,
    };
  }, pane);
}

/** All lines of the (single) pane that match `^<prefix>-<n>$`, in screen order. */
function numbered(text: string, prefix: string): number[] {
  const found: number[] = [];
  for (const line of text.split('\n')) {
    const match = new RegExp(`^${prefix}-(\\d+)$`).exec(line.trim());
    if (match) found.push(Number(match[1]));
  }
  return found;
}

const sequence = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

/**
 * Every `<prefix>-<n>` number xterm holds, scrollback included: pages up with Shift+PageUp from the
 * bottom (xterm's own scroll key) and collects what each page shows. Ends back at the bottom.
 */
async function scrollbackNumbers(page: Page, prefix: string): Promise<number[]> {
  await inputOf(page).focus();
  // A search leaves the view at its match: start from the bottom.
  for (let step = 0; step < 20; step += 1) await page.keyboard.press('Shift+PageDown');
  const seen = new Set<number>();
  let previous = '';
  let paged = 0;
  // xterm paints on animation frames: read a page only once it stopped changing.
  const stableScreen = async () => {
    let text = await screenText(page);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await page.waitForTimeout(120);
      const again = await screenText(page);
      if (again === text) return text;
      text = again;
    }
    return text;
  };
  for (let step = 0; step < 60; step += 1) {
    const text = await stableScreen();
    for (const value of numbered(text, prefix)) seen.add(value);
    if (text === previous) break;
    previous = text;
    await page.keyboard.press('Shift+PageUp');
    paged += 1;
  }
  // Back to the bottom with the same key the other way (Shift+End would reach the shell as text).
  for (let step = 0; step < paged; step += 1) await page.keyboard.press('Shift+PageDown');
  await page.waitForTimeout(200);
  return [...seen].sort((a, b) => a - b);
}

/** How many times xterm's own search finds `term` in the whole buffer (scrollback included). */
async function searchHits(page: Page, term: string): Promise<number> {
  await inputOf(page).focus();
  await page.keyboard.press('Control+Shift+F');
  const search = page.getByRole('textbox', { name: 'Từ khóa tìm trong output' });
  await expect(search).toBeFocused();
  await search.fill(term);
  const result = page.getByRole('search').getByRole('status');
  await expect(result).toHaveText(/^\d+\/\d+$/);
  let hits = 0;
  let stable = '';
  await expect
    .poll(
      async () => {
        const text = await result.innerText();
        const same = text === stable;
        stable = text;
        hits = Number(/\/(\d+)$/.exec(text)?.[1] ?? 0);
        return same;
      },
      { intervals: [400] },
    )
    .toBe(true);
  await search.press('Escape');
  await expect(page.getByRole('search')).toHaveCount(0);
  return hits;
}

// ---------------------------------------------------------------------------------------------

test.describe('terminals (real server, real PTY)', () => {
  let directory: string;
  let suffix: string;
  const projectIds: string[] = [];
  const extraDirectories: string[] = [];
  const profileCleanups: Array<(api: Api) => Promise<void>> = [];
  const backgroundCommands: string[] = [];

  test.beforeEach(async () => {
    // realpath: a tmpdir behind a symlink would make `pwd` differ from the path we compare to.
    directory = await mkdtemp(join(tmpdir(), 'dwp-e2e-term-'));
    suffix = Math.random().toString(36).slice(2, 8);
    projectIds.length = 0;
    extraDirectories.length = 0;
    profileCleanups.length = 0;
    backgroundCommands.length = 0;
  });

  test.afterEach(async ({ page }) => {
    const api = page.request;
    // Closing a running session stops its whole process tree; closing a closed one dismisses it.
    for (const projectId of projectIds) {
      try {
        const sessions = await listTerminals(api, projectId);
        for (const session of sessions) {
          await api.delete(`/api/v1/terminals/${session.id}`);
          await api.delete(`/api/v1/terminals/${session.id}`);
        }
      } catch {
        // best effort: the session may be gone already
      }
    }
    for (const cleanup of profileCleanups) await cleanup(api).catch(() => undefined);
    for (const commandLine of backgroundCommands) {
      try {
        execFileSync('pkill', ['-fx', commandLine], { stdio: 'ignore' });
      } catch {
        // none left, as expected
      }
    }
    await rm(directory, { recursive: true, force: true });
    for (const extra of extraDirectories) await rm(extra, { recursive: true, force: true });
  });

  async function newProject(api: Api, label: string): Promise<{ id: string; name: string }> {
    const name = `term-${label}-${suffix}`;
    const id = await createProject(api, name, directory);
    projectIds.push(id);
    return { id, name };
  }

  // -------------------------------------------------------------------------------------------
  // (1) open from the UI, type through the keyboard, see real output
  // -------------------------------------------------------------------------------------------
  test('opens a session from the UI in the project directory and runs typed commands', async ({
    page,
  }) => {
    const api = await createSession(page);
    const project = await newProject(api, 'basic');
    await writeFile(join(directory, 'hello-e2e.txt'), 'x');

    await page.goto('/terminals');
    await page.getByRole('button', { name: 'Mở terminal mới' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Mở terminal mới' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('combobox', { name: /Project/ }).fill(project.name);
    await page.locator('.ant-select-item-option', { hasText: project.name }).click();
    await dialog.getByPlaceholder('Mặc định: tên profile').fill(`shell-${suffix}`);
    await dialog.getByRole('button', { name: 'Mở terminal' }).click();

    await expect(tabOf(page, `shell-${suffix}`)).toBeVisible();
    const [session] = await listTerminals(api, project.id);
    expect(session).toMatchObject({ name: `shell-${suffix}`, cwd: directory, state: 'running' });
    // The pane header names the real working directory.
    await expect(page.getByText(directory).first()).toBeVisible();

    await ready(page);
    await run(page, 'echo hello-$((6*7))-world');
    await expect(rowsOf(page)).toContainText('hello-42-world');
    expect(await shout(page, '$(pwd)')).toBe(directory);
    await run(page, 'ls');
    await expect(rowsOf(page)).toContainText('hello-e2e.txt');
    // Keystrokes are echoed by the real tty exactly once.
    expect((await screenText(page)).match(/echo hello-\$\(\(6\*7\)\)-world/g)).toHaveLength(1);
  });

  // -------------------------------------------------------------------------------------------
  // (2) + (11) Vietnamese, ANSI, search, and the log download
  // -------------------------------------------------------------------------------------------
  test('shows Vietnamese text and ANSI colours, searches the output and downloads the log', async ({
    page,
  }) => {
    const api = await createSession(page);
    const project = await newProject(api, 'text');
    const session = await openTerminal(api, { projectId: project.id, name: `text-${suffix}` });
    await page.goto(`/terminals/${session.id}`);
    await ready(page);

    // The typed line holds `${R}`/`${G}`, so a literal `[31m` on screen can only be a printed escape.
    await run(page, `R=31; G='1;32'; printf "\\033[\${R}mdo\\033[0m \\033[\${G}mxanh\\033[0m\\n"`);
    await expect(rowsOf(page)).toContainText('do xanh');
    // The escape sequences are interpreted (coloured spans), never printed.
    await expect(rowsOf(page)).not.toContainText('[31m');
    await expect(rowsOf(page).locator('.xterm-fg-1', { hasText: 'do' })).toHaveCount(1);
    await expect(
      rowsOf(page).locator('span.xterm-bold[class*="xterm-fg-"]', { hasText: 'xanh' }),
    ).toHaveCount(1);

    await run(page, 'V=\'Xin chào Việt Nam\'; echo "[$V]"');
    await expect(rowsOf(page)).toContainText('[Xin chào Việt Nam]');
    await run(page, "echo 'Xin chào Việt Nam'");
    await shout(page, 'done'); // flush: wait until the shell is back after the previous commands

    // Search: the Vietnamese phrase is on screen (typed twice, printed twice: at least 3 hits).
    await inputOf(page).focus();
    await page.keyboard.press('Control+Shift+F');
    const search = page.getByRole('textbox', { name: 'Từ khóa tìm trong output' });
    await expect(search).toBeFocused();
    await search.fill('Việt Nam');
    const result = page.getByRole('search').getByRole('status');
    await expect(result).toHaveText(/^\d+\/\d+$/);
    await expect
      .poll(async () => Number(/\/(\d+)$/.exec(await result.innerText())?.[1] ?? 0))
      .toBeGreaterThanOrEqual(3);
    await search.fill('không có đâu mà tìm');
    await expect(result).toHaveText('Không có kết quả');
    await search.fill('xanh');
    await expect(result).toHaveText(/^\d+\/\d+$/);
    await search.press('Escape');
    await expect(page.getByRole('search')).toHaveCount(0);

    // Server log: ANSI stripped by default, kept with raw=true, Vietnamese intact.
    const plain = await api.get(`/api/v1/terminals/${session.id}/log`);
    expect(plain.status()).toBe(200);
    expect(plain.headers()['content-type']).toContain('text/plain');
    expect(plain.headers()['content-disposition']).toContain(`terminal-${session.id}.log`);
    const plainText = await plain.text();
    expect(plainText).toContain('do xanh');
    expect(plainText).toContain('[Xin chào Việt Nam]');
    // eslint-disable-next-line no-control-regex
    expect(plainText).not.toMatch(/\u001b/);
    expect(plainText).not.toContain('\r');
    const raw = await (await api.get(`/api/v1/terminals/${session.id}/log?raw=true`)).text();
    expect(raw).toContain('\u001b[31mdo');

    // The same download from the pane toolbar.
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Tải output' }).click();
    await page.getByRole('menuitem', { name: 'Tải log văn bản (bỏ màu và escape)' }).click();
    const download = await waiting;
    expect(download.suggestedFilename()).toBe(`terminal-${session.id}.log`);
    const file = await readFile((await download.path()) as string, 'utf8');
    expect(file).toContain('[Xin chào Việt Nam]');
    expect(file).not.toContain('\u001b');
  });

  // -------------------------------------------------------------------------------------------
  // (3) resize: the PTY really has the size xterm shows
  // -------------------------------------------------------------------------------------------
  test('resizing the window resizes the PTY to the same columns and rows as xterm', async ({
    page,
  }) => {
    const api = await createSession(page);
    const project = await newProject(api, 'size');
    const session = await openTerminal(api, { projectId: project.id, name: `size-${suffix}` });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/terminals/${session.id}`);
    await ready(page);

    // Waits until xterm has refitted (it differs from `from`, when given), the size has stopped
    // changing and the server holds exactly the size xterm shows.
    const settle = async (from?: { cols: number; rows: number }) => {
      let last = '';
      await expect
        .poll(
          async () => {
            const xterm = await xtermSize(page);
            const key = `${xterm.cols}x${xterm.rows}`;
            const server = await getTerminal(api, session.id);
            const same = key === last && key === `${server.cols}x${server.rows}`;
            const moved = !from || xterm.cols !== from.cols || xterm.rows !== from.rows;
            last = key;
            return same && moved;
          },
          { intervals: [500], timeout: 30_000 },
        )
        .toBe(true);
      return xtermSize(page);
    };
    const inShell = async () => {
      const tag = nextTag('SZ');
      await run(page, `echo "${tag}[$(stty size) $(tput cols) $(tput lines)]"`);
      const pattern = new RegExp(`${tag}\\[(\\d+) (\\d+) (\\d+) (\\d+)\\]`);
      await expect(rowsOf(page)).toContainText(pattern);
      const match = pattern.exec(await screenText(page));
      return match!.slice(1).map(Number) as [number, number, number, number];
    };

    const wide = await settle();
    expect(wide.cols).toBeGreaterThan(100);
    const [rowsA, colsA, tputColsA, tputRowsA] = await inShell();
    expect({ cols: colsA, rows: rowsA }).toEqual(wide);
    expect({ cols: tputColsA, rows: tputRowsA }).toEqual(wide);

    await page.setViewportSize({ width: 800, height: 560 });
    const small = await settle(wide);
    expect(small.cols).toBeLessThan(wide.cols);
    expect(small.rows).toBeLessThan(wide.rows);
    const [rowsB, colsB, tputColsB, tputRowsB] = await inShell();
    expect({ cols: colsB, rows: rowsB }).toEqual(small);
    expect({ cols: tputColsB, rows: tputRowsB }).toEqual(small);

    // And back up again: not a one-way shrink.
    await page.setViewportSize({ width: 1280, height: 800 });
    const again = await settle(small);
    expect(again.cols).toBeGreaterThan(small.cols);
    const [rowsC, colsC] = await inShell();
    expect({ cols: colsC, rows: rowsC }).toEqual(again);
  });

  // -------------------------------------------------------------------------------------------
  // (4) Ctrl+C
  // -------------------------------------------------------------------------------------------
  test('Ctrl+C stops a foreground command and the shell stays usable', async ({ page }) => {
    const api = await createSession(page);
    const project = await newProject(api, 'sigint');
    const session = await openTerminal(api, { projectId: project.id, name: `sigint-${suffix}` });
    await page.goto(`/terminals/${session.id}`);
    await ready(page);

    const command = `sleep 1003${suffix.length}`;
    backgroundCommands.push(command);
    await run(page, command);
    await expect.poll(() => processExists(command)).toBe(true);

    await inputOf(page).focus();
    await page.keyboard.press('Control+c');
    await expect(rowsOf(page)).toContainText('^C');
    await expect.poll(() => processExists(command)).toBe(false);
    // The shell survived: it answers, and the session is still running.
    await ready(page);
    expect((await getTerminal(api, session.id)).state).toBe('running');

    // Ctrl+D on an empty line ends the shell: the session shows it, nothing hangs.
    await inputOf(page).focus();
    await page.keyboard.press('Control+d');
    await expect(page.getByText('Shell đã thoát (mã 0)')).toBeVisible();
    await expect.poll(async () => (await getTerminal(api, session.id)).state).toBe('exited');
  });

  // -------------------------------------------------------------------------------------------
  // (5) interactive REPLs
  // -------------------------------------------------------------------------------------------
  test('drives an interactive REPL (node, python3) and returns to the shell', async ({ page }) => {
    const api = await createSession(page);
    const project = await newProject(api, 'repl');
    const session = await openTerminal(api, { projectId: project.id, name: `repl-${suffix}` });
    await page.goto(`/terminals/${session.id}`);
    await ready(page);

    await run(page, 'node');
    await expect(rowsOf(page)).toContainText('Welcome to Node.js');
    await run(page, "'N' + (6*7) + 'Z'");
    await expect(rowsOf(page)).toContainText("'N42Z'");
    await run(page, 'process.stdout.isTTY');
    await expect(rowsOf(page)).toContainText('true');
    await run(page, '.exit');
    await ready(page);

    if (hasCommand('python3')) {
      await run(page, 'python3 -q');
      await expect(rowsOf(page)).toContainText('>>>');
      await run(page, "print('PY' + str(6*7) + 'Z')");
      await expect(rowsOf(page)).toContainText('PY42Z');
      await run(page, 'exit()');
      await ready(page);
    }
  });

  // -------------------------------------------------------------------------------------------
  // (6) several sessions, tabs, rename, split view
  // -------------------------------------------------------------------------------------------
  test('keeps each session apart: tabs, rename and split panes with independent output', async ({
    page,
  }) => {
    const api = await createSession(page);
    const project = await newProject(api, 'multi');
    await mkdir(join(directory, 'sub'));
    const first = await openTerminal(api, { projectId: project.id, name: `alpha-${suffix}` });
    const second = await openTerminal(api, {
      projectId: project.id,
      name: `beta-${suffix}`,
      cwd: 'sub',
    });
    expect(second.cwd).toBe(join(directory, 'sub'));

    await page.goto(`/terminals/${first.id}`);
    await expect(tabOf(page, `alpha-${suffix}`)).toHaveAttribute('aria-current', 'true');
    await ready(page);
    expect(await shout(page, '$(pwd)')).toBe(directory);
    await run(page, 'echo "ALPHA-ONLY-$((1+1))"');
    await expect(rowsOf(page)).toContainText('ALPHA-ONLY-2');

    await tabOf(page, `beta-${suffix}`).click();
    await expect(page).toHaveURL(new RegExp(`/terminals/${second.id}$`));
    await ready(page);
    expect(await shout(page, '$(pwd)')).toBe(join(directory, 'sub'));
    await run(page, 'echo "BETA-ONLY-$((2+2))"');
    await expect(rowsOf(page)).toContainText('BETA-ONLY-4');
    await expect(rowsOf(page)).not.toContainText('ALPHA-ONLY-2');

    // Back to the first one: its own content is intact and the other's is not there.
    await tabOf(page, `alpha-${suffix}`).click();
    await expect(rowsOf(page)).toContainText('ALPHA-ONLY-2');
    await expect(rowsOf(page)).not.toContainText('BETA-ONLY-4');

    // Rename: the tab, the server record and the shell all stay the same session.
    await page.getByRole('button', { name: `Đổi tên alpha-${suffix}` }).click();
    const field = page.getByRole('textbox', { name: `Tên mới cho alpha-${suffix}` });
    await field.fill(`đã-đổi-${suffix}`);
    await field.press('Enter');
    await expect(tabOf(page, `đã-đổi-${suffix}`)).toBeVisible();
    expect((await getTerminal(api, first.id)).name).toBe(`đã-đổi-${suffix}`);
    await expect(rowsOf(page)).toContainText('ALPHA-ONLY-2');

    // Split view: two panes, two shells, output that never crosses over.
    await page.getByRole('combobox', { name: 'Chia màn hình' }).click();
    await page.getByText('Chia đôi dọc (2 cột)', { exact: true }).click();
    await expect(page.locator('.dwp-terminal-host')).toHaveCount(2);
    const pane1 = page.getByRole('group', { name: 'Pane 1' });
    const pane2 = page.getByRole('group', { name: 'Pane 2' });
    await expect(pane1).toContainText(`đã-đổi-${suffix}`);
    await expect(pane2).toContainText(`beta-${suffix}`);
    await expect(rowsOf(page, 0)).toContainText('ALPHA-ONLY-2');
    await expect(rowsOf(page, 1)).toContainText('BETA-ONLY-4');

    // A slow producer in pane 1 keeps printing while pane 2 is used.
    await run(page, 'for i in 1 2 3 4 5 6; do echo "TICK-$i"; sleep 0.4; done', 0);
    await pane2.locator('.dwp-terminal-host').click();
    await run(page, 'echo "P2-$((3+4))"', 1);
    await expect(rowsOf(page, 1)).toContainText('P2-7');
    await expect(rowsOf(page, 0)).toContainText('TICK-6');
    await expect(rowsOf(page, 1)).not.toContainText('TICK-');
    await expect(rowsOf(page, 0)).not.toContainText('P2-7');

    // Each pane's PTY has the size of its own pane.
    for (const pane of [0, 1]) {
      const sizeTag = nextTag('PANE');
      await run(page, `echo "${sizeTag}[$(stty size)]"`, pane);
      const pattern = new RegExp(`${sizeTag}\\[(\\d+) (\\d+)\\]`);
      await expect(rowsOf(page, pane)).toContainText(pattern);
      const match = pattern.exec(await screenText(page, pane))!;
      await expect
        .poll(async () => {
          const size = await xtermSize(page, pane);
          return `${size.rows} ${size.cols}`;
        })
        .toBe(`${match[1]} ${match[2]}`);
    }
  });

  // -------------------------------------------------------------------------------------------
  // (7) reload: re-attach, replay the scrollback, no lost or doubled line
  // -------------------------------------------------------------------------------------------
  test('a page reload re-attaches the running session without losing or repeating lines', async ({
    page,
  }) => {
    const api = await createSession(page);
    const project = await newProject(api, 'reload');
    const session = await openTerminal(api, { projectId: project.id, name: `reload-${suffix}` });
    await page.goto(`/terminals/${session.id}`);
    await ready(page);

    // 200 numbered lines, far more than the viewport shows: most of them live in the scrollback.
    await run(page, 'for i in $(seq 1 200); do echo "LINE-$i"; done');
    await expect(rowsOf(page)).toContainText('LINE-200');
    await shout(page, 'settled');
    const logBefore = (await (await api.get(`/api/v1/terminals/${session.id}/log`)).text()).split(
      '\n',
    );
    expect(numbered(logBefore.join('\n'), 'LINE')).toEqual(sequence(1, 200));

    await page.reload();
    await expect(tabOf(page, `reload-${suffix}`)).toHaveAttribute('aria-current', 'true');
    await expect(rowsOf(page)).toContainText('LINE-200');
    // Every line is back, in the scrollback too, and none twice (the typed command adds one hit).
    expect(await scrollbackNumbers(page, 'LINE')).toEqual(sequence(1, 200));
    expect(await searchHits(page, 'LINE-')).toBe(201);
    // The session is the same running one: still typing into the same shell.
    expect((await getTerminal(api, session.id)).state).toBe('running');
    expect(await shout(page, '$((5+5))')).toBe('10');

    // Reload while output is still arriving: contiguous 1..80, each exactly once.
    await run(page, 'for i in $(seq 1 80); do echo "TK-$i"; sleep 0.1; done');
    await expect(rowsOf(page)).toContainText('TK-8');
    await page.reload();
    await expect(rowsOf(page)).toContainText('TK-80', { timeout: 40_000 });
    expect(await scrollbackNumbers(page, 'TK')).toEqual(sequence(1, 80));
    expect(await searchHits(page, 'TK-')).toBe(81);
    // Earlier output survived the second reload too, once.
    expect(await scrollbackNumbers(page, 'LINE')).toEqual(sequence(1, 200));
    expect(await searchHits(page, 'LINE-')).toBe(201);
    await ready(page);
  });

  // -------------------------------------------------------------------------------------------
  // (8) shell unavailable, cwd outside the project
  // -------------------------------------------------------------------------------------------
  test('a missing shell is reported clearly and no other shell is substituted', async ({
    page,
  }) => {
    const api = await createSession(page);
    const project = await newProject(api, 'noshell');
    const missing = `/nonexistent-${suffix}/bin/zsh-e2e`;

    // Make sure there is a profile list (the first call creates the default one) and remember it.
    const before = (
      await dataOf<{ profiles: Profile[] }>(await api.get('/api/v1/terminal-profiles'))
    ).profiles;
    const previousDefault = before.find((profile) => profile.isDefault) ?? null;
    const broken = await dataOf<Profile>(
      await api.post('/api/v1/terminal-profiles', {
        data: { name: `broken-${suffix}`, executable: missing },
      }),
      201,
    );
    profileCleanups.push(async (client) => {
      if (previousDefault)
        await client.post(`/api/v1/terminal-profiles/${previousDefault.id}/default`);
      await client.delete(`/api/v1/terminal-profiles/${broken.id}`);
    });
    expect(broken.available).toBe(false);

    // API: choosing it explicitly fails with the reason, and nothing is opened instead.
    const explicit = await api.post('/api/v1/terminals', {
      data: { projectId: project.id, profileId: broken.id, cols: 80, rows: 24 },
    });
    const failure = await failureOf(explicit);
    expect(failure).toMatchObject({
      status: 409,
      code: 'CONFLICT',
      errorCode: 'TERMINAL_SHELL_UNAVAILABLE',
    });
    expect(failure.details).toMatchObject({ executable: missing, reason: 'executable_not_found' });
    expect(await listTerminals(api, project.id)).toEqual([]);

    // UI: with the broken profile as the default, the dialog warns before and explains after.
    await dataOf<Profile>(await api.post(`/api/v1/terminal-profiles/${broken.id}/default`));
    await page.goto('/terminals');
    await page.getByRole('button', { name: 'Mở terminal mới' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Mở terminal mới' });
    await expect(
      dialog.getByText(`Profile mặc định "broken-${suffix}" không dùng được`),
    ).toBeVisible();
    await expect(dialog.getByText(/Lý do: không tìm thấy file thực thi/)).toBeVisible();
    await dialog.getByRole('combobox', { name: /Project/ }).fill(project.name);
    await page.locator('.ant-select-item-option', { hasText: project.name }).click();
    await dialog.getByRole('button', { name: 'Mở terminal' }).click();
    const alert = dialog.getByRole('alert').filter({ hasText: 'Không mở được terminal' });
    await expect(alert).toContainText(missing);
    await expect(alert).toContainText('không tìm thấy file thực thi');
    await expect(alert).toContainText('không tự đổi sang shell khác');
    // Nothing was opened with another shell behind the user's back.
    expect(await listTerminals(api, project.id)).toEqual([]);
    await expect(dialog).toBeVisible();
  });

  test('a working directory outside the project (.., absolute, symlink) is refused with 403', async ({
    page,
  }) => {
    const api = await createSession(page);
    const project = await newProject(api, 'cwd');
    const outside = await mkdtemp(join(tmpdir(), 'dwp-e2e-term-outside-'));
    extraDirectories.push(outside);
    await mkdir(join(directory, 'sub'));
    await symlink(outside, join(directory, 'escape-link'));
    await writeFile(join(directory, 'plain-file'), 'x');

    const refused = async (cwd: string, errorCode: string) => {
      const response = await api.post('/api/v1/terminals', {
        data: { projectId: project.id, cols: 80, rows: 24, cwd },
      });
      expect(await failureOf(response), `cwd ${cwd}`).toMatchObject({
        status: 403,
        code: 'PATH_NOT_ALLOWED',
        errorCode,
      });
    };
    await refused('..', 'TERMINAL_CWD_NOT_ALLOWED');
    await refused('sub/../..', 'TERMINAL_CWD_NOT_ALLOWED');
    await refused('/etc', 'TERMINAL_CWD_NOT_ALLOWED');
    await refused(outside, 'TERMINAL_CWD_NOT_ALLOWED');
    await refused('escape-link', 'TERMINAL_CWD_NOT_ALLOWED');
    await refused('missing-dir', 'TERMINAL_CWD_INVALID');
    await refused('plain-file', 'TERMINAL_CWD_INVALID');
    expect(await listTerminals(api, project.id)).toEqual([]);

    // The same refusal through the dialog, in words.
    await page.goto('/terminals');
    await page.getByRole('button', { name: 'Mở terminal mới' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Mở terminal mới' });
    await dialog.getByRole('combobox', { name: /Project/ }).fill(project.name);
    await page.locator('.ant-select-item-option', { hasText: project.name }).click();
    await dialog.getByRole('combobox', { name: /Thư mục con/ }).fill('escape-link');
    await dialog.getByRole('button', { name: 'Mở terminal' }).click();
    const alert = dialog.getByRole('alert').filter({ hasText: 'Không mở được terminal' });
    await expect(alert).toContainText('ngoài project');
    expect(await listTerminals(api, project.id)).toEqual([]);

    // `escape-link/..` is written through a symlink: whatever the server resolves it to, the shell
    // must not start outside the project.
    const viaLink = await api.post('/api/v1/terminals', {
      data: {
        projectId: project.id,
        cols: 80,
        rows: 24,
        cwd: 'escape-link/..',
        name: `via-${suffix}`,
      },
    });
    test.info().annotations.push({
      type: 'escape-link/..',
      description: `HTTP ${viaLink.status()}`,
    });
    if (viaLink.status() === 201) {
      const opened = ((await viaLink.json()) as { data: Session }).data;
      expect(opened.cwd === directory || opened.cwd.startsWith(`${directory}/`), opened.cwd).toBe(
        true,
      );
    } else {
      expect(await failureOf(viaLink)).toMatchObject({
        status: 403,
        errorCode: 'TERMINAL_CWD_NOT_ALLOWED',
      });
    }

    // Control: a real sub-directory is accepted and the shell starts in it.
    const inside = await openTerminal(api, {
      projectId: project.id,
      cwd: 'sub',
      name: `in-${suffix}`,
    });
    expect(inside.cwd).toBe(join(directory, 'sub'));
  });

  // -------------------------------------------------------------------------------------------
  // (9) closing a running session kills the whole process tree
  // -------------------------------------------------------------------------------------------
  test('closing a running session (confirmed) stops the shell and its background processes', async ({
    page,
  }) => {
    const api = await createSession(page);
    const project = await newProject(api, 'close');
    const session = await openTerminal(api, { projectId: project.id, name: `close-${suffix}` });
    await page.goto(`/terminals/${session.id}`);
    await ready(page);

    // A job started in the current shell (so it is a child of the interactive bash).
    const jobTag = nextTag('JOB');
    await run(page, `sleep 301 & echo "${jobTag}[$$:$!]"`);
    const jobPattern = new RegExp(`${jobTag}\\[(\\d+):(\\d+)\\]`);
    await expect(rowsOf(page)).toContainText(jobPattern);
    const job = jobPattern.exec(await screenText(page))!;
    const shellPid = Number(job[1]);
    const jobPid = Number(job[2]);
    // A job that ignores SIGHUP, as `nohup` does.
    const nohupTag = nextTag('NOHUP');
    await run(page, `nohup sleep 302 >/dev/null 2>&1 & echo "${nohupTag}[$!]"`);
    const nohupPattern = new RegExp(`${nohupTag}\\[(\\d+)\\]`);
    await expect(rowsOf(page)).toContainText(nohupPattern);
    const nohupPid = Number(nohupPattern.exec(await screenText(page))![1]);

    expect(await isAlive(shellPid)).toBe(true);
    expect(await isAlive(jobPid)).toBe(true);
    expect(await isAlive(nohupPid)).toBe(true);

    // The close button asks first and names what it stops; "Giữ lại" keeps everything alive.
    await page.getByRole('button', { name: `Đóng close-${suffix}` }).click();
    const confirm = page.locator('.ant-popconfirm');
    await expect(confirm).toContainText(`Đóng terminal "close-${suffix}"?`);
    await expect(confirm).toContainText('toàn bộ tiến trình');
    await confirm.getByRole('button', { name: 'Giữ lại' }).click();
    expect(await isAlive(jobPid)).toBe(true);
    expect((await getTerminal(api, session.id)).state).toBe('running');

    await page.getByRole('button', { name: `Đóng close-${suffix}` }).click();
    await page.locator('.ant-popconfirm').getByRole('button', { name: 'Dừng và đóng' }).click();
    await expect(page.getByText('Chưa có terminal nào')).toBeVisible();

    await expect.poll(() => isAlive(shellPid), { timeout: 15_000 }).toBe(false);
    await expect.poll(() => isAlive(jobPid), { timeout: 15_000 }).toBe(false);
    await expect.poll(() => isAlive(nohupPid), { timeout: 15_000 }).toBe(false);
    expect((await getTerminal(api, session.id)).state).toBe('closed');
    // Writing to a closed session is not possible any more: resize says so.
    const resize = await api.post(`/api/v1/terminals/${session.id}/resize`, {
      data: { cols: 100, rows: 30 },
    });
    expect(await failureOf(resize)).toMatchObject({
      status: 409,
      errorCode: 'TERMINAL_NOT_RUNNING',
    });
  });

  // (10) backend restart -> `lost`: not covered here, see the note at the top of this file.
  // (12) the concurrent-session limit: not covered here, see the note at the top of this file.
});
