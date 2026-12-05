import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect as baseExpect, test, type Page } from '@playwright/test';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  viewports,
} from './support';
import {
  bash,
  installTerminalMock,
  makeTerminal,
  paneMenu,
  PROMPT,
  TerminalsApi,
  zsh,
} from './terminals-support';

// Mocked terminals backend + a scripted shell: everything here runs without a real PTY (real-PTY
// coverage lives in terminals-real.spec.ts). The WebSocket protocol of docs/19 is simulated with
// `page.routeWebSocket`, including soft error frames and dropped sockets.

// The dev server is slow under load (many agents share this machine): generous waits.
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 120_000 });

const T1 = 'term-1';
const T2 = 'term-2';
const T3 = 'term-3';

const rows = (page: Page, pane = 0) => page.locator('.dwp-terminal-host .xterm-rows').nth(pane);
/** The session button of a tab (not its rename / close buttons). */
const tab = (page: Page, name: string | RegExp) =>
  page.locator('.dwp-term-tab-main', { hasText: name });
const input = (page: Page, pane = 0) =>
  page.getByRole('textbox', { name: 'Nhập lệnh cho terminal' }).nth(pane);

async function boot(
  page: Page,
  api: TerminalsApi,
  options: { path?: string; realtime?: boolean } = {},
) {
  await installTerminalMock(page, api, { realtime: options.realtime ?? true });
  await page.goto(options.path ?? '/terminals');
}

/** One running session `bash` with the default prompt; the common starting point. */
function oneSession(extra: Partial<Parameters<typeof makeTerminal>[0]> = {}) {
  const api = new TerminalsApi();
  api.seedTerminal(makeTerminal({ id: T1, ...extra }));
  return api;
}

async function ready(page: Page, pane = 0) {
  await expect(rows(page, pane)).toContainText(PROMPT.trim());
  await expect(input(page, pane)).toBeAttached();
}

async function type(page: Page, text: string, pane = 0) {
  await input(page, pane).focus();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

test.describe('Terminals (mocked backend)', () => {
  test('empty state, open the first terminal, type a command and see the echo', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new TerminalsApi();
    await boot(page, api);

    await expect(page.getByText('Chưa có terminal nào')).toBeVisible();
    await page.getByRole('button', { name: 'Mở terminal mới' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Mở terminal mới' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Mở terminal' }).click();

    await expect(tab(page, 'bash')).toBeVisible();
    expect(api.calls('POST', /^\/terminals$/)[0]?.body).toMatchObject({
      projectId: 'p-alpha',
      profileId: 'prof-bash',
      cols: 120,
      rows: 30,
    });
    await ready(page);

    // A freshly opened session takes keyboard focus; type straight away.
    await page.keyboard.type('echo xin chào thế giới');
    await page.keyboard.press('Enter');
    await expect(rows(page)).toContainText('xin chào thế giới');
    await expect(page.getByRole('region', { name: 'Terminal bash' })).toBeVisible();
    expect(api.inputs.map((item) => item.data).join('')).toContain('echo xin chào thế giới\r');

    // Control keys reach the PTY untouched.
    await page.keyboard.type('sleep 100');
    await page.keyboard.press('Control+c');
    await expect(rows(page)).toContainText('^C');
    expect(api.inputs.some((item) => item.data === '\u0003')).toBe(true);
    expect(errors).toEqual([]);
  });

  test('chooses project sub-directory and profile when opening', async ({ page }) => {
    const api = new TerminalsApi();
    api.profiles.push({
      ...bash,
      id: 'prof-fish',
      name: 'fish',
      executable: '/usr/bin/fish',
      isDefault: false,
    });
    await boot(page, api);
    await page.getByRole('button', { name: 'Mở terminal mới' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Mở terminal mới' });
    await dialog.getByRole('combobox', { name: /Thư mục con/ }).fill('apps/');
    await page.getByTitle('apps/web').click();
    await dialog.getByRole('combobox', { name: 'Profile / shell' }).click();
    await page.getByText(/fish · \/usr\/bin\/fish/).click();
    await dialog.getByPlaceholder('Mặc định: tên profile').fill('Web dev');
    await dialog.getByRole('button', { name: 'Mở terminal' }).click();

    await expect(tab(page, 'Web dev')).toBeVisible();
    expect(api.calls('POST', /^\/terminals$/)[0]?.body).toMatchObject({
      projectId: 'p-alpha',
      profileId: 'prof-fish',
      cwd: 'apps/web',
      name: 'Web dev',
    });
    await expect(page.getByText('/work/alpha-web/apps/web').first()).toBeVisible();
  });

  test('sends the real size after attach and again when the container is resized', async ({
    page,
  }) => {
    const api = oneSession();
    await page.setViewportSize({ width: 1280, height: 900 });
    await boot(page, api);
    await ready(page);
    await expect.poll(() => api.resizes.length).toBeGreaterThan(0);
    const first = api.resizes[api.resizes.length - 1]!;
    expect(first.topic).toBe(`terminal:${T1}`);
    expect(first.cols).toBeGreaterThan(20);
    expect(first.rows).toBeGreaterThan(5);

    await page.setViewportSize({ width: 1024, height: 700 });
    await expect
      .poll(() => api.resizes[api.resizes.length - 1], { timeout: 5000 })
      .not.toEqual(first);
    const second = api.resizes[api.resizes.length - 1]!;
    expect(second.cols).toBeLessThan(first.cols);
    expect(second.rows).toBeLessThan(first.rows);
    // The server's own record follows the last resize.
    expect(api.terminal(T1).cols).toBe(second.cols);
  });

  test('several tabs and split views keep their own session; the layout survives a refresh', async ({
    page,
  }) => {
    const api = new TerminalsApi();
    api.seedTerminal(
      makeTerminal({ id: T1, name: 'server', output: [`${PROMPT}echo one\r\none\r\n${PROMPT}`] }),
      makeTerminal({
        id: T2,
        name: 'tests',
        cwd: '/work/alpha-web/apps/web',
        output: [`${PROMPT}echo two\r\ntwo\r\n${PROMPT}`],
        createdAt: 1_700_000_000_100,
      }),
      makeTerminal({
        id: T3,
        name: 'beta',
        projectId: 'p-beta',
        cwd: '/work/beta-api',
        output: [`${PROMPT}echo three\r\nthree\r\n${PROMPT}`],
        createdAt: 1_700_000_000_200,
      }),
    );
    await boot(page, api);
    await expect(tab(page, 'server')).toHaveAttribute('aria-current', 'true');
    await expect(rows(page)).toContainText('one');

    await tab(page, 'tests').click();
    await expect(rows(page)).toContainText('two');
    await expect(page).toHaveURL(new RegExp(`/terminals/${T2}$`));

    // Split into two columns: the second pane takes the next unused session.
    await page.getByRole('combobox', { name: 'Chia màn hình' }).click();
    await page.getByText('Chia đôi dọc (2 cột)', { exact: true }).click();
    await expect(page.getByRole('group', { name: 'Pane 1' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Pane 2' })).toBeVisible();
    await expect(page.locator('.dwp-terminal-host')).toHaveCount(2);
    await expect(page.getByRole('group', { name: 'Pane 1' }).getByText('Đang chọn')).toBeVisible();

    // Focus is visible in text, follows a click, and moves with Ctrl+Shift+arrows.
    await page.getByRole('group', { name: 'Pane 2' }).locator('.dwp-terminal-host').click();
    await expect(page.getByRole('group', { name: 'Pane 2' }).getByText('Đang chọn')).toBeVisible();
    await page.keyboard.press('Control+Shift+ArrowLeft');
    await expect(page.getByRole('group', { name: 'Pane 1' }).getByText('Đang chọn')).toBeVisible();
    await page.keyboard.press('Control+Shift+ArrowRight');
    await expect(page.getByRole('group', { name: 'Pane 2' }).getByText('Đang chọn')).toBeVisible();

    // Each session keeps its own directory and identity.
    await tab(page, 'beta').click();
    await expect(
      page.getByRole('group', { name: 'Pane 2' }).getByText('/work/beta-api'),
    ).toBeVisible();
    await expect(
      page.getByRole('group', { name: 'Pane 1' }).getByText('/work/alpha-web/apps/web'),
    ).toBeVisible();

    await page.reload();
    await expect(page.getByRole('group', { name: 'Pane 2' })).toBeVisible();
    await expect(
      page.getByRole('group', { name: 'Pane 1' }).getByText('/work/alpha-web/apps/web'),
    ).toBeVisible();
    await expect(
      page.getByRole('group', { name: 'Pane 2' }).getByText('/work/beta-api'),
    ).toBeVisible();
    await expect(rows(page, 0)).toContainText('two');
    await expect(rows(page, 1)).toContainText('three');

    // 2x2 grid: four panes, the fourth empty with an explanation.
    await page.getByRole('combobox', { name: 'Chia màn hình' }).click();
    await page.getByText('Lưới 2×2 (4 pane)', { exact: true }).click();
    await expect(page.locator('.dwp-term-pane-frame')).toHaveCount(4);
    await expect(page.getByText('Pane trống').first()).toBeVisible();
  });

  test('renames a session explicitly (Enter to save, Esc to cancel)', async ({ page }) => {
    const api = oneSession();
    await boot(page, api);
    await ready(page);
    await page.getByRole('button', { name: 'Đổi tên bash' }).click();
    const field = page.getByRole('textbox', { name: 'Tên mới cho bash' });
    await field.fill('');
    await expect(page.getByRole('button', { name: 'Lưu tên' })).toBeDisabled();
    await field.fill('server logs');
    await field.press('Enter');
    await expect(tab(page, 'server logs')).toBeVisible();
    expect(api.calls('PATCH', new RegExp(`^/terminals/${T1}$`))[0]?.body).toEqual({
      name: 'server logs',
    });

    await page.getByRole('button', { name: 'Đổi tên server logs' }).click();
    await page.getByRole('textbox', { name: 'Tên mới cho server logs' }).fill('bỏ');
    await page.keyboard.press('Escape');
    await expect(tab(page, 'server logs')).toBeVisible();
    expect(api.calls('PATCH', /^\/terminals\//)).toHaveLength(1);
  });

  test('closing asks first: a running one says what it stops, an exited one says its output is deleted', async ({
    page,
  }) => {
    const api = new TerminalsApi();
    api.seedTerminal(
      makeTerminal({ id: T1, name: 'dev server' }),
      makeTerminal({
        id: T2,
        name: 'old shell',
        state: 'exited',
        exitCode: 0,
        createdAt: 1_700_000_000_100,
      }),
    );
    await boot(page, api);
    await ready(page);

    await page.getByRole('button', { name: 'Đóng dev server' }).click();
    const confirm = page.locator('.ant-popconfirm');
    await expect(confirm).toContainText('Đóng terminal "dev server"?');
    await expect(confirm).toContainText('dừng shell và toàn bộ tiến trình');
    await expect(confirm).toContainText('kể cả tiến trình nền');
    await confirm.getByRole('button', { name: 'Giữ lại' }).click();
    expect(api.calls('DELETE', /^\/terminals\//)).toHaveLength(0);
    await expect(tab(page, 'dev server')).toBeVisible();

    // An exited session still holds output: removing it deletes that output, so it asks first.
    await page.getByRole('button', { name: 'Xóa phiên old shell' }).click();
    const deleteConfirm = page
      .locator('.ant-popconfirm')
      .filter({ visible: true, hasText: 'Xóa phiên đã thoát?' });
    await expect(deleteConfirm).toContainText('Xóa phiên đã thoát?');
    await expect(deleteConfirm).toContainText(
      'Output đã lưu sẽ bị xóa và không xem hay tải lại được',
    );
    await expect(deleteConfirm).toContainText('Tải output');
    await deleteConfirm.getByRole('button', { name: 'Giữ lại' }).click();
    expect(api.calls('DELETE', /^\/terminals\//)).toHaveLength(0);
    await expect(tab(page, 'old shell')).toBeVisible();
    await page.getByRole('button', { name: 'Xóa phiên old shell' }).click();
    await page
      .locator('.ant-popconfirm')
      .filter({ visible: true, hasText: 'Xóa phiên đã thoát?' })
      .getByRole('button', { name: 'Xóa phiên', exact: true })
      .click();
    await expect(tab(page, 'old shell')).toHaveCount(0);
    expect(api.calls('DELETE', new RegExp(`^/terminals/${T2}$`))).toHaveLength(1);

    await page.getByRole('button', { name: 'Đóng dev server' }).click();
    await page.locator('.ant-popconfirm').getByRole('button', { name: 'Dừng và đóng' }).click();
    await expect(page.getByText('Chưa có terminal nào')).toBeVisible();
    expect(api.calls('DELETE', new RegExp(`^/terminals/${T1}$`))).toHaveLength(1);
  });

  test('searches the output, including ANSI-coloured and Vietnamese text', async ({ page }) => {
    const api = oneSession({
      output: [
        PROMPT,
        'viet\r\n',
        'Xin chào, Việt Nam! Tiếng Việt có dấu\r\n',
        '\u001b[31mđỏ\u001b[0m \u001b[1;32mxanh lá\u001b[0m\r\n',
        'Việt again\r\n',
        PROMPT,
      ],
    });
    await boot(page, api);
    await ready(page);
    await expect(rows(page)).toContainText('Tiếng Việt có dấu');
    // Escape sequences are interpreted, never printed.
    await expect(rows(page)).not.toContainText('[31m');

    await input(page).focus();
    await page.keyboard.press('Control+Shift+S');
    const search = page.getByRole('textbox', { name: 'Từ khóa tìm trong output' });
    await expect(search).toBeFocused();
    await search.fill('Việt');
    const result = page.getByRole('search').getByRole('status');
    await expect(result).toHaveText(/^\d\/3$/);
    // xterm settles the highlight a moment after typing; step through matches once it is stable.
    await page.waitForTimeout(1200);
    const first = await result.innerText();
    await page.getByRole('button', { name: 'Kết quả sau' }).click();
    await expect(result).not.toHaveText(first);
    await expect(result).toHaveText(/^\d\/3$/);
    await search.press('Shift+Enter');
    await expect(result).toHaveText(first);

    await search.fill('xanh lá');
    await expect(page.getByRole('search').getByRole('status')).toHaveText(/1\/1/);
    await search.fill('không có đâu');
    await expect(page.getByRole('search').getByRole('status')).toHaveText('Không có kết quả');

    await page.getByRole('button', { name: 'Phân biệt chữ hoa thường' }).click();
    await search.fill('VIỆT');
    await expect(page.getByRole('search').getByRole('status')).toHaveText('Không có kết quả');

    await search.press('Escape');
    await expect(page.getByRole('search')).toHaveCount(0);
    await expect(input(page)).toBeFocused();
  });

  test('pause freezes the screen, resume brings back only what was missed, once', async ({
    page,
  }) => {
    const api = oneSession({ output: [`${PROMPT}build\r\n`, 'step 1\r\n'] });
    await boot(page, api);
    await expect(rows(page)).toContainText('step 1');
    const attachesBefore = api.attaches.length;

    await paneMenu(page, 'Tạm dừng cập nhật màn hình');
    await expect(page.getByText('Đã tạm dừng cập nhật màn hình')).toBeVisible();
    api.emitOutput(T1, 'step 2 during pause\r\n');
    api.emitOutput(T1, 'step 3 during pause\r\n');
    await page.waitForTimeout(300);
    await expect(rows(page)).not.toContainText('step 2 during pause');

    await paneMenu(page, 'Tiếp tục cập nhật màn hình');
    await expect(rows(page)).toContainText('step 3 during pause');
    const text = await rows(page).innerText();
    expect(text.match(/step 2 during pause/g)).toHaveLength(1);
    expect(text.match(/step 1/g)).toHaveLength(1);
    expect(api.attaches.slice(attachesBefore)).toEqual([
      { type: 'resume', topic: `terminal:${T1}`, afterSeq: 2 },
    ]);
  });

  test('downloads the log as text or raw; an unavailable log is explained', async ({ page }) => {
    const api = oneSession({ output: [PROMPT, '\u001b[31mđỏ\u001b[0m\r\n', 'Việt Nam\r\n'] });
    await boot(page, api);
    await ready(page);

    const download = async (item: string) => {
      const waiting = page.waitForEvent('download');
      await paneMenu(page, ['Tải output', item]);
      return waiting;
    };
    const plain = await download('Tải log văn bản (bỏ màu và escape)');
    expect(plain.suggestedFilename()).toBe(`terminal-${T1}.log`);
    const plainText = await (
      await import('node:fs/promises')
    ).readFile((await plain.path()) as string, 'utf8');
    expect(plainText).toContain('đỏ');
    expect(plainText).toContain('Việt Nam');
    expect(plainText).not.toContain('\u001b');
    expect(api.calls('GET', /\/log$/)[0]?.search).toBe('?raw=false');

    const raw = await download('Tải log gốc (giữ escape ANSI)');
    const rawText = await (
      await import('node:fs/promises')
    ).readFile((await raw.path()) as string, 'utf8');
    expect(rawText).toContain('\u001b[31m');
    expect(api.calls('GET', /\/log$/)[1]?.search).toBe('?raw=true');

    api.logUnavailable = true;
    await paneMenu(page, ['Tải output', 'Tải log văn bản (bỏ màu và escape)']);
    await expect(page.locator('.ant-message')).toContainText('không tải được log');
  });

  test('reconnects with resume {afterSeq}: no repeated line, none missing', async ({ page }) => {
    const api = oneSession({ output: [`${PROMPT}run\r\n`, 'line-A\r\n'] });
    await boot(page, api);
    await expect(rows(page)).toContainText('line-A');
    api.emitOutput(T1, 'line-B\r\n');
    await expect(rows(page)).toContainText('line-B');
    expect(api.connections).toBe(1);

    // The socket drops; output keeps arriving on the server while the client is away. The server
    // stays unreachable until the lines are written: the client retries after 500 ms, and a test
    // that races that timer (it did, on a loaded machine) would deliver the "away" lines live.
    api.refuseSockets = true;
    api.dropSockets();
    await expect(page.getByText('Mất kết nối, đang thử lại…')).toBeVisible();
    // The terminal keeps its text while disconnected.
    await expect(rows(page)).toContainText('line-B');
    api.emitOutput(T1, 'line-C while away\r\n', { deliver: false });
    api.emitOutput(T1, 'line-D while away\r\n', { deliver: false });
    api.refuseSockets = false;

    await expect(page.getByText('Mất kết nối, đang thử lại…')).toBeHidden({ timeout: 10_000 });
    await expect(rows(page)).toContainText('line-D while away');
    expect(api.connections).toBe(2);
    expect(api.attaches[api.attaches.length - 1]).toEqual({
      type: 'resume',
      topic: `terminal:${T1}`,
      afterSeq: 3,
    });

    api.emitOutput(T1, 'line-E live\r\n');
    await expect(rows(page)).toContainText('line-E live');
    // The same chunk delivered twice is ignored.
    api.repeatLastChunk(T1);
    await page.waitForTimeout(200);
    const text = await rows(page).innerText();
    for (const marker of [
      'line-A',
      'line-B',
      'line-C while away',
      'line-D while away',
      'line-E live',
    ]) {
      expect(text.match(new RegExp(marker, 'g')), marker).toHaveLength(1);
    }
    // Typing works again after the reconnect.
    await type(page, 'echo back');
    await expect(rows(page)).toContainText('back');
  });

  test('input typed while the connection is down is not sent later', async ({ page }) => {
    const api = oneSession();
    await boot(page, api);
    await ready(page);
    const before = api.inputs.length;
    // The server stays unreachable until we say so, so the typing below is certainly offline.
    api.refuseSockets = true;
    api.dropSockets();
    await expect(page.getByText('Mất kết nối, đang thử lại…')).toBeVisible();
    await input(page).focus();
    await page.keyboard.type('rm -rf nothing');
    // The reconnecting banner already says keys are not sent: no extra alert per key.
    await expect(page.getByText(/phím gõ lúc này chưa được gửi/)).toBeVisible();
    await expect(page.getByText('Đang mất kết nối nên phím chưa được gửi.')).toHaveCount(0);
    api.refuseSockets = false;
    await expect(page.getByText('Mất kết nối, đang thử lại…')).toBeHidden({ timeout: 20_000 });
    await page.waitForTimeout(300);
    expect(api.inputs.length).toBe(before);
  });

  test('a session the backend lost on restart is reported, with reopen and dismiss', async ({
    page,
  }) => {
    const api = new TerminalsApi();
    api.seedTerminal(
      makeTerminal({ id: T1, name: 'dev server', state: 'lost', cwd: '/work/alpha-web/apps/web' }),
      makeTerminal({ id: T2, name: 'other', createdAt: 1_700_000_000_100 }),
    );
    await boot(page, api);
    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'Phiên không khôi phục được sau khi backend khởi động lại' }),
    ).toBeVisible();
    await expect(page.getByText('/work/alpha-web/apps/web').first()).toBeVisible();
    await expect(tab(page, 'dev server')).toContainText('Không khôi phục được');
    // Nothing is reconnected for a lost session.
    expect(api.attaches.some((item) => item.topic === `terminal:${T1}`)).toBe(false);

    await page.getByRole('button', { name: 'Mở phiên mới cùng cấu hình' }).click();
    await expect.poll(() => api.calls('POST', /^\/terminals$/).length).toBe(1);
    expect(api.calls('POST', /^\/terminals$/)[0]?.body).toMatchObject({
      projectId: 'p-alpha',
      profileId: 'prof-bash',
      cwd: '/work/alpha-web/apps/web',
      name: 'dev server',
    });
    await expect(rows(page)).toContainText(PROMPT.trim());

    // A lost session keeps no output, so it is removed at once, without a confirmation.
    await page.getByRole('button', { name: 'Xóa phiên dev server', exact: true }).click();
    await expect(page.locator('.ant-popconfirm').filter({ visible: true })).toHaveCount(0);
    await expect(tab(page, 'dev server').first()).not.toContainText('Không khôi phục được');
    expect(api.calls('DELETE', new RegExp(`^/terminals/${T1}$`))).toHaveLength(1);
  });

  test('the backend restarting makes a live session lost without reconnecting it', async ({
    page,
  }) => {
    const api = oneSession();
    await boot(page, api);
    await ready(page);
    // Backend restarted: the old PTY is gone and the session is reported lost.
    const t = api.terminal(T1);
    t.state = 'lost';
    t.cols = null;
    t.rows = null;
    api.bootId = 'boot-2';
    api.dropSockets();
    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'Phiên không khôi phục được sau khi backend khởi động lại' }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Mở phiên mới cùng cấu hình' })).toBeVisible();
  });

  test('unavailable shells are listed with the reason and never substituted', async ({ page }) => {
    const api = new TerminalsApi();
    api.profiles = [
      { ...bash, isDefault: false },
      { ...zsh, isDefault: true },
    ];
    await boot(page, api);
    await page.getByRole('button', { name: 'Mở terminal mới' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Mở terminal mới' });
    await expect(dialog.getByText('Profile mặc định "zsh" không dùng được')).toBeVisible();
    await expect(dialog.getByText(/Lý do: không tìm thấy file thực thi/)).toBeVisible();
    // Not preselected: the user must pick a usable profile.
    await dialog.getByRole('combobox', { name: 'Profile / shell' }).click();
    const unavailable = page.locator('.ant-select-item-option-disabled', { hasText: 'zsh' });
    await expect(unavailable).toContainText('không dùng được: không tìm thấy file thực thi');

    // The server refuses an unavailable shell too: the message says nothing was substituted.
    await page.keyboard.press('Escape');
    api.openError = {
      status: 409,
      code: 'CONFLICT',
      message: 'Shell không chạy được.',
      details: {
        errorCode: 'TERMINAL_SHELL_UNAVAILABLE',
        executable: '/bin/bash',
        reason: 'not_executable',
      },
    };
    await dialog.getByRole('button', { name: 'Mở terminal' }).click();
    const failure = dialog.getByRole('alert').filter({ hasText: 'Không mở được terminal' });
    await expect(failure).toContainText('không có quyền thực thi');
    await expect(failure).toContainText('không tự đổi sang shell khác');
    await expect(tab(page, 'bash')).toHaveCount(0);
  });

  test('the running-session limit is explained', async ({ page }) => {
    const api = oneSession();
    api.limit = 1;
    await boot(page, api);
    await ready(page);
    await page.getByRole('button', { name: 'Mở terminal mới' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Mở terminal mới' });
    await dialog.getByRole('button', { name: 'Mở terminal' }).click();
    await expect(dialog.getByRole('alert')).toContainText(
      'Đã đạt giới hạn 1 phiên đang chạy cùng lúc',
    );
    await expect(dialog.getByRole('alert')).toContainText('đóng một phiên');
    await expect(dialog).toBeVisible();
  });

  test('PTY unavailable on the server is explained instead of a broken screen', async ({
    page,
  }) => {
    const api = new TerminalsApi();
    api.listError = {
      status: 503,
      code: 'INTERNAL_ERROR',
      message: 'pty',
      details: { errorCode: 'TERMINAL_PTY_UNAVAILABLE' },
    };
    await boot(page, api);
    await expect(page.getByText('Terminal chưa khả dụng trên máy chủ này')).toBeVisible();
    await expect(page.getByText(/node-pty/)).toBeVisible();
    api.listError = null;
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByText('Chưa có terminal nào')).toBeVisible();
  });

  test('loading and error states of the list', async ({ page }) => {
    const api = new TerminalsApi();
    api.latencyMs = 600;
    api.terminalListFailures = 1;
    await boot(page, api);
    await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
    await expect(
      page.getByText('Không đọc được danh sách terminal', { exact: true }),
    ).toBeVisible();
    api.latencyMs = 0;
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByText('Chưa có terminal nào')).toBeVisible();
  });

  test('profiles: list, secret env is refused clearly, default and delete', async ({ page }) => {
    const api = new TerminalsApi();
    api.profiles = [{ ...bash }, { ...zsh, isDefault: false }];
    api.shells.push({
      name: 'zsh',
      executable: '/usr/bin/zsh',
      available: false,
      reason: 'executable_not_found',
      source: 'etc_shells',
      args: [],
    });
    await boot(page, api);
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Profile terminal' });
    await expect(drawer.getByText('Mặc định', { exact: true })).toBeVisible();
    await expect(
      drawer.getByText(/Không dùng được: không tìm thấy file thực thi/).first(),
    ).toBeVisible();
    await expect(drawer.getByRole('list', { name: 'Shell phát hiện được' })).toContainText(
      '/usr/bin/zsh',
    );

    await drawer.getByRole('button', { name: 'Tạo profile' }).first().click();
    await drawer.getByLabel('Tên profile').fill('node dev');
    await drawer.getByLabel(/Shell \(đường dẫn/).fill('/bin/sh');
    await drawer.getByRole('button', { name: 'Thêm biến' }).click();
    await drawer.getByRole('textbox', { name: 'Tên biến 1' }).fill('API_TOKEN');
    await drawer.getByRole('textbox', { name: 'Giá trị biến 1' }).fill('abc');
    await drawer.getByRole('button', { name: 'Tạo profile' }).last().click();
    const refused = drawer.getByRole('alert').filter({ hasText: 'trông như secret' });
    await expect(refused).toContainText('API_TOKEN');
    await expect(refused).toContainText('Environments');

    await drawer.getByRole('textbox', { name: 'Tên biến 1' }).fill('NODE_ENV');
    await drawer.getByRole('button', { name: 'Tạo profile' }).last().click();
    await expect(drawer.getByText('node dev', { exact: true })).toBeVisible();
    expect(api.calls('POST', /^\/terminal-profiles$/).at(-1)?.body).toMatchObject({
      name: 'node dev',
      executable: '/bin/sh',
      env: { NODE_ENV: 'abc' },
    });

    await drawer.getByRole('button', { name: 'Đặt mặc định cho node dev' }).click();
    await expect(drawer.getByRole('button', { name: 'Đặt mặc định cho bash' })).toBeVisible();
    await drawer.getByRole('button', { name: 'Xóa node dev' }).click();
    await page.locator('.ant-popconfirm').getByRole('button', { name: 'Xóa profile' }).click();
    await expect(drawer.getByText('node dev', { exact: true })).toHaveCount(0);
  });

  test('exited session, soft error frames and the truncated note', async ({ page }) => {
    const api = oneSession({ truncated: true, droppedBytes: 2048 });
    await boot(page, api);
    await ready(page);
    await expect(page.getByText('Một phần output cũ đã bị cắt')).toBeVisible();
    await expect(page.getByText(/2\.048 byte/)).toBeVisible();

    api.sendError(T1, 'RATE_LIMITED');
    await expect(page.getByText(/Gửi phím quá nhanh/)).toBeVisible();

    await type(page, 'exit');
    await expect(page.getByText('Shell đã thoát (mã 0)')).toBeVisible();
    await expect(tab(page, 'bash').first()).toContainText('Đã thoát');
    // No more input is accepted; scrollback stays readable.
    const before = api.inputs.length;
    await input(page).focus();
    await page.keyboard.type('ls');
    await expect(page.getByText('Phiên đã kết thúc nên không nhận phím.')).toBeVisible();
    expect(api.inputs.length).toBe(before);
    await expect(rows(page)).toContainText('$');
    await expect(page.getByRole('button', { name: 'Mở phiên mới cùng cấu hình' })).toBeVisible();
  });

  test('pausing says typed keys still reach the shell', async ({ page }) => {
    const api = oneSession();
    await boot(page, api);
    await ready(page);
    await paneMenu(page, 'Tạm dừng cập nhật màn hình');
    await expect(page.getByText(/Phím bạn gõ\s+vẫn được gửi tới shell/)).toBeVisible();
    await input(page).focus();
    await page.keyboard.type('x');
    await expect.poll(() => api.inputs.some((item) => item.data === 'x')).toBe(true);
  });

  test('a repeated "no input" notice is shown once, not re-created for every key', async ({
    page,
  }) => {
    const api = oneSession();
    await boot(page, api);
    await ready(page);
    await type(page, 'exit');
    await expect(page.getByText('Shell đã thoát (mã 0)')).toBeVisible();
    await input(page).focus();
    await page.keyboard.type('a');
    const notice = page.getByText('Phiên đã kết thúc nên không nhận phím.');
    await expect(notice).toHaveCount(1);
    const handle = await notice.elementHandle();
    await page.keyboard.type('bcdef');
    await expect(notice).toHaveCount(1);
    expect(await handle!.evaluate((node) => node.isConnected)).toBe(true);
  });

  test('refresh reattaches running sessions and replays their scrollback', async ({ page }) => {
    const api = new TerminalsApi();
    api.seedTerminal(
      makeTerminal({
        id: T1,
        name: 'one',
        output: [`${PROMPT}echo before-refresh\r\nbefore-refresh\r\n${PROMPT}`],
      }),
      makeTerminal({ id: T2, name: 'two', createdAt: 1_700_000_000_100 }),
    );
    await boot(page, api);
    await expect(rows(page)).toContainText('before-refresh');
    api.emitOutput(T1, 'after-attach\r\n');
    await expect(rows(page)).toContainText('after-attach');
    api.attaches.length = 0;

    await page.reload();
    await expect(tab(page, 'two')).toBeVisible();
    await expect(rows(page)).toContainText('before-refresh');
    await expect(rows(page)).toContainText('after-attach');
    // A fresh page asks for the whole scrollback, not a resume.
    expect(api.attaches.find((item) => item.topic === `terminal:${T1}`)).toEqual({
      type: 'subscribe',
      topic: `terminal:${T1}`,
    });
    expect((await rows(page).innerText()).match(/before-refresh/g)?.length).toBe(2); // typed + echoed once each
  });

  test('keyboard: Ctrl+Shift+M leaves the terminal, paste is split and delivered whole, copy works', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const api = oneSession({ output: [PROMPT, 'copy me please\r\n'] });
    await boot(page, api);
    await expect(rows(page)).toContainText('copy me please');
    await input(page).focus();

    // Tab belongs to the shell; Ctrl+Shift+M is the way out.
    await page.keyboard.press('Tab');
    expect(api.inputs.at(-1)?.data).toBe('\t');
    await page.keyboard.press('Control+Shift+M');
    expect(
      await page.evaluate(() => document.activeElement?.closest('.dwp-terminal-toolbar') !== null),
    ).toBe(true);
    // The key hints sit behind the footer's "?" button (and stay the textarea's description).
    const help = page.getByRole('button', { name: 'Gợi ý phím tắt' });
    await help.click();
    await expect(page.locator('.ant-popover').getByText(/Ctrl\+Shift\+M/)).toBeVisible();
    await expect(page.locator('.ant-popover').getByText(/Tìm: Ctrl\+Shift\+S/)).toBeVisible();
    await help.click();
    await expect(page.locator('.ant-popover').filter({ visible: true })).toHaveCount(0);

    // Fallback: Esc twice. The first Esc reaches the shell, the second leaves the terminal.
    await input(page).focus();
    const before = api.inputs.length;
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    expect(api.inputs.slice(before).map((item) => item.data)).toEqual(['\u001b']);
    expect(
      await page.evaluate(() => document.activeElement?.closest('.dwp-terminal-toolbar') !== null),
    ).toBe(true);
    // Two Escs with another key in between are ordinary input (vim, readline).
    await input(page).focus();
    await page.keyboard.press('Escape');
    await page.keyboard.press('a');
    await page.keyboard.press('Escape');
    expect(
      await page.evaluate(() =>
        document.activeElement?.classList.contains('xterm-helper-textarea'),
      ),
    ).toBe(true);
    // The way out is also a menu item, and the textarea is described by the hint.
    await expect(input(page)).toHaveAttribute('aria-describedby', /.+/);
    await paneMenu(page, 'Rời terminal');
    expect(
      await page.evaluate(() => document.activeElement?.closest('.dwp-terminal-toolbar') !== null),
    ).toBe(true);

    // Copy: select a line (triple click) then Ctrl+Shift+C.
    // xterm's own layer sits above the text, so click where the line is.
    await rows(page).getByText('copy me please').first().click({ clickCount: 3, force: true });
    await page.keyboard.press('Control+Shift+C');
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toContain('copy me please');

    // Paste 150 000 characters: arrives complete, in order, in messages of at most 64 KiB.
    const big = 'x'.repeat(150_000);
    await page.evaluate((text) => navigator.clipboard.writeText(text), big);
    const sentBefore = api.inputs.length;
    await input(page).focus();
    await page.keyboard.press('Control+Shift+V');
    await expect
      .poll(() => api.inputs.slice(sentBefore).reduce((sum, item) => sum + item.data.length, 0), {
        timeout: 15_000,
      })
      .toBe(150_000);
    const chunks = api.inputs.slice(sentBefore);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.every((item) => item.data.length <= 65_536)).toBe(true);
    expect(chunks.map((item) => item.data).join('')).toBe(big);
  });

  test('display settings: scrollback, font size, copy-on-select and screen reader mode', async ({
    page,
  }) => {
    const api = oneSession();
    await boot(page, api);
    await ready(page);
    await page.getByRole('button', { name: 'Hiển thị', exact: true }).click();
    const popover = page.getByRole('tooltip').filter({ hasText: 'Hiển thị terminal' });
    await expect(popover).toContainText('không được đọc to');
    await popover.getByRole('spinbutton', { name: 'Cỡ chữ terminal' }).fill('18');
    await popover.getByRole('switch', { name: 'Tự sao chép khi chọn văn bản' }).click();
    await expect(
      popover.getByRole('switch', { name: 'Tự sao chép khi chọn văn bản' }),
    ).toBeChecked();
    // Output is not live-read by default; the opt-in creates xterm's accessibility layer.
    await expect(page.locator('.xterm-accessibility')).toHaveCount(0);
    await popover.getByRole('switch', { name: 'Chế độ trình đọc màn hình' }).click();
    await expect(page.locator('.xterm-accessibility')).toHaveCount(1);
    const stored = await page.evaluate(() =>
      window.localStorage.getItem('dwp.terminals.settings.v1'),
    );
    expect(JSON.parse(stored as string)).toMatchObject({
      fontSize: 18,
      copyOnSelect: true,
      screenReaderMode: true,
    });
    const size = await page
      .locator('.xterm-rows')
      .evaluate((node) => getComputedStyle(node).fontSize);
    expect(size).toBe('18px');
  });

  test('narrow screen: one pane and a session picker', async ({ page }) => {
    const api = new TerminalsApi();
    api.seedTerminal(
      makeTerminal({ id: T1, name: 'server', output: [`${PROMPT}echo one\r\none\r\n`] }),
      makeTerminal({
        id: T2,
        name: 'tests',
        output: [`${PROMPT}echo two\r\ntwo\r\n`],
        createdAt: 1_700_000_000_100,
      }),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page, api);
    await expect(page.getByRole('combobox', { name: 'Chọn phiên terminal' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Chia màn hình' })).toHaveCount(0);
    await expect(page.locator('.dwp-terminal-host')).toHaveCount(1);
    await expect(rows(page)).toContainText('one');
    await page.getByRole('combobox', { name: 'Chọn phiên terminal' }).click();
    await page.getByTitle('tests').click();
    await expect(rows(page)).toContainText('two');
    await expectNoHorizontalOverflow(page, 'narrow');
  });

  test('xterm stays out of the main bundle: it loads only on the Terminals route', async ({
    page,
  }) => {
    const api = new TerminalsApi();
    const scripts: string[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'script' || request.url().includes('.css'))
        scripts.push(request.url());
    });
    await installTerminalMock(page, api);
    await page.goto('/projects');
    await expect(page.getByRole('heading', { name: 'Projects' }).first()).toBeVisible();
    expect(scripts.filter((url) => /xterm/.test(url))).toEqual([]);
    await page.goto('/terminals');
    await expect(page.getByText('Chưa có terminal nào')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// UX gate matrix: no horizontal overflow, axe critical/serious = 0, dark/light x 4 widths.
// ---------------------------------------------------------------------------

test.describe('Terminals UX matrix', () => {
  test.setTimeout(420_000);

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`overflow and accessibility in ${colorScheme} mode`, async ({ page }, testInfo) => {
      const errors = captureRuntimeErrors(page);
      await page.emulateMedia({ colorScheme });
      const api = new TerminalsApi();
      api.profiles = [{ ...bash }, { ...zsh, isDefault: false }];
      api.seedTerminal(
        makeTerminal({
          id: T1,
          name: 'server',
          output: [
            PROMPT,
            'viet\r\n',
            'Xin chào, Việt Nam!\r\n',
            '\u001b[31mđỏ\u001b[0m \u001b[1;32mxanh lá\u001b[0m \u001b[33mvàng\u001b[0m \u001b[34mxanh dương\u001b[0m\r\n',
            PROMPT,
          ],
        }),
        makeTerminal({
          id: T2,
          name: 'tests',
          cwd: '/work/alpha-web/apps/web',
          createdAt: 1_700_000_000_100,
        }),
        makeTerminal({ id: T3, name: 'old', state: 'lost', createdAt: 1_700_000_000_200 }),
      );
      await installTerminalMock(page, api);

      const screens: Array<{ name: string; ready: () => Promise<void> }> = [
        {
          name: 'workspace',
          ready: async () => {
            await page.goto('/terminals');
            await expect(rows(page)).toContainText('Xin chào, Việt Nam!');
            await input(page).focus();
            await page.keyboard.press('Control+Shift+S');
            await page.getByRole('textbox', { name: 'Từ khóa tìm trong output' }).fill('Việt');
          },
        },
        {
          name: 'split',
          ready: async () => {
            await page.goto('/terminals');
            await expect(rows(page)).toContainText('Xin chào, Việt Nam!');
            const split = page.getByRole('combobox', { name: 'Chia màn hình' });
            if (await split.isVisible()) {
              await split.click();
              await page.getByText('Chia đôi dọc (2 cột)', { exact: true }).click();
              await expect(page.locator('.dwp-terminal-host')).toHaveCount(2);
            }
          },
        },
        {
          name: 'lost',
          ready: async () => {
            await page.goto(`/terminals/${T3}`);
            await expect(
              page.getByText('Phiên không khôi phục được sau khi backend khởi động lại'),
            ).toBeVisible();
          },
        },
        {
          name: 'new-dialog',
          ready: async () => {
            await page.goto('/terminals');
            await page.getByRole('button', { name: 'Mở terminal mới' }).first().click();
            await expect(page.getByRole('dialog', { name: 'Mở terminal mới' })).toBeVisible();
            await page.waitForTimeout(400);
          },
        },
        {
          name: 'profiles',
          ready: async () => {
            await page.goto('/terminals');
            await page.getByRole('button', { name: 'Profile', exact: true }).click();
            await expect(
              page.getByRole('dialog', { name: 'Profile terminal' }).getByText('zsh').first(),
            ).toBeVisible();
            await page.waitForTimeout(400);
          },
        },
      ];

      for (const screen of screens) {
        for (const viewport of viewports) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          // Start every screen from the same saved layout.
          await page.addInitScript(() => window.localStorage.removeItem('dwp.terminals.layout.v1'));
          await screen.ready();
          const label = `terminals-${screen.name}/${colorScheme}/${viewport.name}`;
          await expectNoHorizontalOverflow(page, label);
          const fileName = `${label.replaceAll('/', '-')}.png`;
          const shot = process.env.UX_EVIDENCE_DIR
            ? join(process.env.UX_EVIDENCE_DIR, fileName)
            : testInfo.outputPath(`screenshots/${fileName}`);
          await mkdir(dirname(shot), { recursive: true });
          await page.screenshot({ path: shot, fullPage: true });
          await expectNoSeriousAxeViolations(page, label);
        }
      }
      expect(errors).toEqual([]);
    });
  }
});

// Evidence for the destructive-action confirmation (deleting an exited session deletes its output).
test.describe('Terminals delete-output confirmation evidence', () => {
  test.setTimeout(240_000);

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`popconfirm in ${colorScheme} mode`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme });
      const api = new TerminalsApi();
      api.seedTerminal(
        makeTerminal({
          id: T1,
          name: 'build shell',
          state: 'exited',
          exitCode: 0,
          output: [`${PROMPT}npm run build\r\nbuild ok\r\n`],
        }),
      );
      await installTerminalMock(page, api);
      for (const viewport of [viewports[0], viewports[3]]) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto('/terminals');
        await expect(page.getByText('Shell đã thoát (mã 0)')).toBeVisible();
        await page.getByRole('button', { name: 'Xóa phiên build shell' }).click();
        const confirm = page.locator('.ant-popconfirm').filter({ visible: true });
        await expect(confirm).toContainText('Xóa phiên đã thoát?');
        await page.waitForTimeout(400);
        const label = `terminals-delete-exited-confirm/${colorScheme}/${viewport.name}`;
        await expectNoHorizontalOverflow(page, label);
        const fileName = `${label.replaceAll('/', '-')}.png`;
        const shot = process.env.UX_EVIDENCE_DIR
          ? join(process.env.UX_EVIDENCE_DIR, fileName)
          : testInfo.outputPath(`screenshots/${fileName}`);
        await mkdir(dirname(shot), { recursive: true });
        await page.screenshot({ path: shot, fullPage: true });
        await expectNoSeriousAxeViolations(page, label);
      }
    });
  }
});
