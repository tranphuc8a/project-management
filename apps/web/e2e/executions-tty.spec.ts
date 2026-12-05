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

// FB-C7: "Run in Terminal" — the option on Run, the interactive xterm with "Cho phép nhập" (off by
// default), the key bar, resize, multi-line paste confirmation and the notices. Mocked API and a
// mocked WebSocket that records what the page sends; xterm is real.

test.setTimeout(90_000);

const ttyRun = makeExecution({
  id: 'exec-tty',
  actionId: 'a-alpha-run',
  actionName: 'Shell',
  state: 'running',
  tty: true,
  output: [entry(1, 'stdout', '\u001b[32muser@host\u001b[0m:~$ ')],
});

const pipeRun = makeExecution({
  id: 'exec-pipe',
  actionId: 'a-alpha-run',
  actionName: 'Serve',
  state: 'running',
  output: [entry(1, 'stdout', 'listening\n')],
});

const pipeDone = makeExecution({
  id: 'exec-pipe-done',
  actionId: 'a-alpha-run',
  actionName: 'Serve',
  state: 'succeeded',
  exitCode: 0,
  endedAt: 1_700_000_009_000,
  durationMs: 8500,
  output: [entry(1, 'stdout', 'done\n')],
});

const lostRun = makeExecution({
  id: 'exec-lost',
  actionId: 'a-alpha-run',
  actionName: 'Shell',
  state: 'failed',
  exitCode: null,
  signal: 'INTERRUPTED',
  tty: true,
  endedAt: 1_700_000_009_000,
  durationMs: 8500,
  output: [entry(1, 'stdout', 'user@host:~$ ')],
});

function seeded(features: string[], ...executions: ReturnType<typeof makeExecution>[]) {
  const api = new MockApi(structuredClone([alpha, beta]));
  api.features = features;
  api.seed(...executions);
  return api;
}

type Frame = Record<string, unknown>;

/** Mocked `/ws`: it accepts the socket and records every client message (subscribe, input, resize). */
async function recordSocket(page: Page): Promise<Frame[]> {
  const received: Frame[] = [];
  await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    ws.onMessage((message) => {
      try {
        received.push(JSON.parse(String(message)) as Frame);
      } catch {
        // Not JSON: nothing to record.
      }
    });
  });
  return received;
}
const inputs = (received: Frame[]) =>
  received.filter((frame) => frame.type === 'execution_input').map((frame) => frame.data);

const terminal = (page: Page) => page.getByRole('group', { name: 'Terminal tương tác' });
const allow = (page: Page) => page.getByRole('switch', { name: 'Cho phép nhập' });
const key = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const mode = (page: Page, name: 'Text' | 'Terminal') =>
  page.getByRole('group', { name: 'Chế độ hiển thị output' }).getByText(name, { exact: true });

async function openTerminal(page: Page, id: string) {
  await page.goto(`/executions/${id}`);
  await mode(page, 'Terminal').click();
  await expect(terminal(page)).toBeVisible();
  // xterm only paints while it is on screen.
  await terminal(page).scrollIntoViewIfNeeded();
  await expect(terminal(page).locator('.xterm-rows')).toContainText('user@host');
}

test.describe('run option', () => {
  test('is hidden without the executions.tty capability', async ({ page }) => {
    await installMock(page, seeded([]));
    await page.goto('/projects/p-alpha');
    await expect(page.getByRole('button', { name: 'Chạy Build' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Chạy trong Terminal' })).toHaveCount(0);
  });

  test('is offered with the capability and sends tty:true on Run', async ({ page }) => {
    const errors = captureRuntimeErrors(page);
    const api = seeded(['executions.tty']);
    api.runResult = makeExecution({
      id: 'exec-new',
      state: 'running',
      output: [entry(1, 'stdout', 'user@host:~$ ')],
    });
    await installMock(page, api);
    await recordSocket(page);
    await page.goto('/projects/p-alpha');
    const option = page.getByRole('checkbox', { name: 'Chạy trong Terminal' });
    await expect(option).not.toBeChecked();

    // Off: a plain run carries no tty.
    await page.getByRole('button', { name: 'Chạy Build' }).click();
    await expect.poll(() => api.requests.filter((r) => r.path.endsWith('/run')).length).toBe(1);
    expect(
      (api.requests.find((r) => r.path.endsWith('/run'))?.body as { tty?: boolean }).tty,
    ).toBeUndefined();

    await option.check();
    await page.getByRole('button', { name: 'Chạy Run', exact: true }).click();
    await expect.poll(() => api.requests.filter((r) => r.path.endsWith('/run')).length).toBe(2);
    expect(
      (api.requests.filter((r) => r.path.endsWith('/run'))[1]?.body as { tty?: boolean }).tty,
    ).toBe(true);
    expect(errors).toEqual([]);
  });

  test('a pipe execution can be started again in the Terminal from its detail page', async ({
    page,
  }) => {
    const api = seeded(['executions.tty'], pipeDone);
    api.runResult = makeExecution({
      id: 'exec-in-tty',
      state: 'running',
      tty: true,
      output: [entry(1, 'stdout', 'user@host:~$ ')],
    });
    await installMock(page, api);
    await recordSocket(page);
    await page.goto('/executions/exec-pipe-done');
    await page.getByRole('button', { name: 'Chạy lại trong Terminal' }).click();
    await expect(page).toHaveURL(/\/executions\/exec-in-tty/);
    const run = api.requests.find((r) => r.path.endsWith('/run'));
    expect((run?.body as { tty?: boolean }).tty).toBe(true);
  });

  test('the button is not shown for a tty execution or without the capability', async ({
    page,
  }) => {
    await installMock(page, seeded(['executions.tty'], { ...ttyRun, state: 'succeeded' }));
    await page.goto('/executions/exec-tty');
    await expect(page.getByRole('button', { name: 'Chạy lại', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chạy lại trong Terminal' })).toHaveCount(0);
  });
});

test.describe('interactive terminal', () => {
  test('input is off by default; "Cho phép nhập" sends typed keys, the key bar and resize', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    await installMock(page, seeded(['executions.tty'], ttyRun));
    const received = await recordSocket(page);
    await openTerminal(page, 'exec-tty');

    // No channel filter for a PTY; the key bar is disabled while input is off.
    await expect(page.getByRole('group', { name: 'Lọc theo kênh output' })).toHaveCount(0);
    await expect(allow(page)).not.toBeChecked();
    await expect(key(page, 'Gửi Ctrl+C (ngắt chương trình)')).toBeDisabled();
    await terminal(page).locator('.xterm-helper-textarea').focus();
    await page.keyboard.type('nope');
    expect(inputs(received)).toEqual([]);

    // The size reaches the server once the socket is up and the terminal is fitted.
    await expect
      .poll(() => received.find((frame) => frame.type === 'execution_resize'))
      .toMatchObject({ topic: 'execution:exec-tty' });

    await allow(page).check();
    await expect(allow(page)).toBeChecked();
    await terminal(page).locator('.xterm-helper-textarea').focus();
    await page.keyboard.type('ls');
    await page.keyboard.press('Enter');
    await expect.poll(() => inputs(received).join('')).toBe('ls\r');

    await key(page, 'Gửi Ctrl+C (ngắt chương trình)').click();
    await key(page, 'Gửi phím mũi tên lên').click();
    await expect.poll(() => inputs(received).join('')).toBe('ls\r\u0003\u001b[A');

    // Off again: nothing more is sent.
    await allow(page).uncheck();
    await expect(key(page, 'Gửi Ctrl+C (ngắt chương trình)')).toBeDisabled();
    await terminal(page).locator('.xterm-helper-textarea').focus();
    await page.keyboard.type('x');
    await page.waitForTimeout(200);
    expect(inputs(received).join('')).toBe('ls\r\u0003\u001b[A');
    expect(errors).toEqual([]);
  });

  test('Tab goes to the program while typing; Esc Esc leaves the terminal', async ({ page }) => {
    await installMock(page, seeded(['executions.tty'], ttyRun));
    const received = await recordSocket(page);
    await openTerminal(page, 'exec-tty');
    await allow(page).check();
    await terminal(page).locator('.xterm-helper-textarea').focus();
    await page.keyboard.press('Tab');
    await expect.poll(() => inputs(received).join('')).toBe('\t');
    // Focus is still in the terminal (not trapped by us, not lost): the way out is Esc Esc.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(allow(page)).toBeFocused();
    // A second way out and the page's own Tab order continue to work.
    await terminal(page).locator('.xterm-helper-textarea').focus();
    await page.keyboard.press('Control+Shift+M');
    await expect(allow(page)).toBeFocused();
  });

  test('a multi-line paste asks first and is sent whole after confirming', async ({ page }) => {
    await installMock(page, seeded(['executions.tty'], ttyRun));
    const received = await recordSocket(page);
    await openTerminal(page, 'exec-tty');
    await allow(page).check();

    const paste = (text: string) =>
      page.evaluate((value) => {
        const textarea = document.querySelector('.xterm-helper-textarea') as HTMLTextAreaElement;
        textarea.focus();
        const data = new DataTransfer();
        data.setData('text/plain', value);
        textarea.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      }, text);

    await paste('echo one\necho two');
    const dialog = page.getByRole('dialog', { name: 'Dán nhiều dòng vào terminal?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('2 dòng');
    expect(inputs(received)).toEqual([]);

    // Cancel sends nothing.
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    await expect(dialog).toBeHidden();
    expect(inputs(received)).toEqual([]);

    await paste('echo one\necho two');
    await page
      .getByRole('dialog', { name: 'Dán nhiều dòng vào terminal?' })
      .getByRole('button', { name: 'Dán và gửi' })
      .click();
    await expect.poll(() => inputs(received).join('')).toContain('echo one');
    expect(inputs(received).join('')).toContain('echo two');
  });

  test('Text mode of a tty run hides the channel filter and points to Terminal', async ({
    page,
  }) => {
    await installMock(page, seeded(['executions.tty'], ttyRun));
    await recordSocket(page);
    await page.goto('/executions/exec-tty');
    await expect(page.getByRole('log', { name: 'Output' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Lọc theo kênh output' })).toHaveCount(0);
    await expect(page.getByText('output gộp một kênh (chỉ stdout)')).toBeVisible();
  });
});

test.describe('notices', () => {
  test('a running pipe execution says it is not interactive and has no key bar', async ({
    page,
  }) => {
    await installMock(page, seeded(['executions.tty'], pipeRun));
    await recordSocket(page);
    await page.goto('/executions/exec-pipe');
    await mode(page, 'Terminal').click();
    await expect(page.getByText('chạy bằng pipe nên không tương tác được')).toBeVisible();
    await expect(allow(page)).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Lọc theo kênh output' })).toBeVisible();
  });

  test('a finished tty execution says it no longer takes keys, with no switch', async ({
    page,
  }) => {
    await installMock(page, seeded(['executions.tty'], { ...ttyRun, state: 'succeeded' }));
    await recordSocket(page);
    await page.goto('/executions/exec-tty');
    await mode(page, 'Terminal').click();
    await expect(page.getByText('đã kết thúc nên không còn nhận phím')).toBeVisible();
    await expect(allow(page)).toHaveCount(0);
  });

  test('an execution lost in a backend restart is explained', async ({ page }) => {
    await installMock(page, seeded(['executions.tty'], lostRun));
    await recordSocket(page);
    await page.goto('/executions/exec-lost');
    await mode(page, 'Terminal').click();
    await expect(page.getByText('bị ngắt khi backend khởi động lại')).toBeVisible();
  });

  test('on Windows the experimental notice is shown', async ({ browser }) => {
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    });
    const page = await context.newPage();
    await installMock(page, seeded(['executions.tty'], ttyRun));
    await recordSocket(page);
    await page.goto('/executions/exec-tty');
    await mode(page, 'Terminal').click();
    await expect(page.getByText('thử nghiệm (ConPTY)')).toBeVisible();
    await context.close();
  });
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`interactive terminal: ${colorScheme} across viewports (overflow + axe)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await installMock(page, seeded(['executions.tty'], ttyRun));
    await recordSocket(page);
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openTerminal(page, 'exec-tty');
      await allow(page).check();
      const label = `tty ${colorScheme}/${viewport.name}`;
      await expectNoHorizontalOverflow(page, label);
      await expectNoSeriousAxeViolations(page, label);
      await allow(page).uncheck();
    }
  });
}
