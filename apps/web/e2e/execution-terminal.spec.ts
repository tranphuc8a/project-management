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

// FB-C: the read-only Terminal view of the execution output (xterm), its search/copy/clear/filter,
// and the "Open" menu for the web app / Swagger of a running execution. Mocked API; xterm is real.

test.setTimeout(90_000);

const mixed = makeExecution({
  id: 'exec-term',
  actionId: 'a-alpha-build',
  actionName: 'Build',
  state: 'failed',
  exitCode: 1,
  endedAt: 1_700_000_009_000,
  durationMs: 8500,
  output: [
    entry(1, 'stdout', 'compiling…\n'),
    entry(2, 'stderr', 'ERROR first failure\n'),
    entry(3, 'stdout', 'WARN slow disk\nINFO done\n'),
    entry(4, 'stderr', 'error: boom again\n'),
  ],
});

const server = (state: 'running' | 'succeeded') =>
  makeExecution({
    id: 'exec-server',
    actionId: 'a-alpha-build',
    actionName: 'Serve',
    state,
    ...(state === 'running' ? {} : { exitCode: 0, endedAt: 1_700_000_009_000, durationMs: 8500 }),
    output: [
      entry(1, 'stdout', '  VITE ready\n'),
      entry(2, 'stdout', '  ➜  Local:   http://localhost:5173/\n'),
      entry(3, 'stdout', '  ➜  Network: http://192.168.1.20:5173/\n'),
      entry(4, 'stdout', 'try javascript:alert(1) and http://user:pw@localhost:9/ here\n'),
      entry(5, 'stdout', 'Docs at http://localhost:5173/swagger-ui/index.html\n'),
    ],
  });

function seeded(...executions: ReturnType<typeof makeExecution>[]) {
  const api = new MockApi(structuredClone([alpha, beta]));
  api.seed(...executions);
  return api;
}

const log = (page: Page) => page.getByRole('log', { name: 'Output' });
const lines = (page: Page) => log(page).locator('.dwp-output-line');
const terminal = (page: Page) =>
  page.getByRole('group', { name: 'Output dạng terminal (chỉ đọc)' });
const rows = (page: Page) => terminal(page).locator('.xterm-rows');
/** xterm only paints while it is on screen, so bring it into view before reading its rows. */
async function inView(page: Page) {
  await terminal(page).scrollIntoViewIfNeeded();
  return rows(page);
}
const mode = (page: Page, name: 'Text' | 'Terminal') =>
  page.getByRole('group', { name: 'Chế độ hiển thị output' }).getByText(name, { exact: true });

/** Records `window.open` calls instead of opening tabs. */
async function recordOpens(page: Page) {
  await page.addInitScript(() => {
    const calls: unknown[][] = [];
    (window as unknown as { __opens: unknown[][] }).__opens = calls;
    window.open = (...args: unknown[]) => {
      calls.push(args);
      return null;
    };
  });
}
const opens = (page: Page) =>
  page.evaluate(() => (window as unknown as { __opens: unknown[][] }).__opens);

/** `GET /ports` answering with listeners of one execution. */
async function mockPorts(page: Page, executionId: string, ports: number[]) {
  await page.route('**/api/v1/ports', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          unreadableProcesses: 0,
          listeners: ports.map((port) => ({
            port,
            address: '::',
            family: 'tcp6',
            pid: 4242,
            bindings: [],
            owner: {
              pid: 4242,
              command: 'node',
              args: [],
              startTicks: null,
              user: null,
              status: 'managed',
              managed: true,
              executionId,
              projectId: null,
              actionId: null,
            },
          })),
        },
      }),
    }),
  );
}

test.describe('terminal view', () => {
  test('switches between Text and Terminal without losing data, and remembers the choice', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    await installMock(page, seeded(mixed));
    await page.goto('/executions/exec-term');
    await expect(lines(page)).toHaveCount(5);

    await mode(page, 'Terminal').click();
    await expect(terminal(page)).toBeVisible();
    await expect(await inView(page)).toContainText('compiling');
    await expect(await inView(page)).toContainText('error: boom again');
    await expect(log(page)).toHaveCount(0);
    // The terminal always wraps at its width.
    await expect(page.getByRole('button', { name: 'Ngắt dòng dài' })).toBeDisabled();

    await page.reload();
    await expect(terminal(page)).toBeVisible();
    await expect(await inView(page)).toContainText('WARN slow disk');

    await mode(page, 'Text').click();
    await expect(lines(page)).toHaveCount(5);
    await expect(terminal(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('filter, search and clear work on the terminal', async ({ page }) => {
    await installMock(page, seeded(mixed));
    await page.goto('/executions/exec-term');
    await mode(page, 'Terminal').click();
    await expect(await inView(page)).toContainText('compiling');

    await page.getByRole('button', { name: 'Lọc output' }).click();
    await page
      .getByRole('group', { name: 'Bộ lọc output' })
      .getByRole('textbox', { name: 'Lọc theo nội dung dòng' })
      .fill('boom');
    await expect(await inView(page)).toContainText('error: boom again');
    await expect(await inView(page)).not.toContainText('compiling');
    await expect(page.getByText('Terminal đang hiển thị phần đã lọc')).toBeVisible();
    await page.getByRole('button', { name: 'Bỏ bộ lọc' }).click();
    await expect(await inView(page)).toContainText('compiling');

    await page.getByRole('button', { name: 'Tìm trong output' }).click();
    const search = page.getByRole('search', { name: 'Tìm kiếm trong output' });
    await search.getByRole('textbox', { name: 'Từ khóa tìm kiếm' }).fill('error');
    await expect(search.getByRole('status')).toContainText('Kết quả');
    await search.getByRole('textbox', { name: 'Từ khóa tìm kiếm' }).press('Escape');
    await expect(search).toBeHidden();

    await page.getByRole('button', { name: 'Xóa màn hình' }).click();
    await expect(await inView(page)).not.toContainText('compiling');
    await expect(page.getByRole('button', { name: 'Hiện lại' })).toBeVisible();
    await page.getByRole('button', { name: 'Hiện lại' }).click();
    await expect(await inView(page)).toContainText('compiling');
  });

  test('copy menu offers the selection in terminal mode and copies the whole buffer', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await installMock(page, seeded(mixed));
    await page.goto('/executions/exec-term');
    await mode(page, 'Terminal').click();
    await expect(await inView(page)).toContainText('compiling');
    await page.getByRole('button', { name: 'Sao chép' }).click();
    await expect(page.getByRole('menuitem', { name: 'Vùng chọn' })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Toàn bộ trong bộ nhớ trình duyệt' }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain('ERROR first failure');
  });

  test('the terminal passes axe and fits at every viewport', async ({ page }) => {
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await installMock(page, seeded(mixed));
      await page.goto('/executions/exec-term');
      await mode(page, 'Terminal').click();
      await expect(await inView(page)).toContainText('compiling');
      await expectNoHorizontalOverflow(page, `terminal ${viewport.name}`);
      await expectNoSeriousAxeViolations(page, `terminal ${viewport.name}`);
    }
  });
});

test.describe('open the app', () => {
  test('never opens by itself; a listening loopback server opens in a new tab', async ({
    page,
  }) => {
    await recordOpens(page);
    await installMock(page, seeded(server('running')));
    await mockPorts(page, 'exec-server', [5173]);
    await page.goto('/executions/exec-server');
    await expect(lines(page)).toHaveCount(5);

    const open = page.getByRole('button', { name: 'Mở web, Swagger hoặc app của execution này' });
    await expect(open).toBeVisible();
    expect(await opens(page)).toEqual([]);
    await open.click();
    await expect(
      page.getByText(/Ứng dụng: http:\/\/localhost:5173\/ \(đang lắng nghe\)/),
    ).toBeVisible();
    await expect(
      page.getByText(/Swagger \/ API docs: http:\/\/localhost:5173\/swagger-ui/),
    ).toBeVisible();
    await page.getByRole('menuitem', { name: 'Mở trong tab mới' }).first().click();
    const calls = await opens(page);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(['http://localhost:5173/', '_blank', 'noopener,noreferrer']);
  });

  test('a host that is not this machine needs a confirmation', async ({ page }) => {
    await recordOpens(page);
    await installMock(page, seeded(server('running')));
    await mockPorts(page, 'exec-server', [5173]);
    await page.goto('/executions/exec-server');
    await expect(lines(page)).toHaveCount(5);
    await page.getByRole('button', { name: 'Mở web, Swagger hoặc app của execution này' }).click();
    const external = page.getByText(/192\.168\.1\.20:5173\/ \(thấy trong output, ngoài máy này\)/);
    await expect(external).toBeVisible();

    // Same row in the Text view: not a real link, so "open in new tab" cannot skip the question.
    await page.keyboard.press('Escape');
    const link = log(page).getByRole('link', { name: 'http://192.168.1.20:5173/' });
    await expect(link).not.toHaveAttribute('href', /.+/);
    await link.click();
    const dialog = page.getByRole('dialog', { name: 'Mở địa chỉ ngoài máy này?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    expect(await opens(page)).toEqual([]);
    await link.click();
    await page
      .getByRole('dialog', { name: 'Mở địa chỉ ngoài máy này?' })
      .getByRole('button', { name: 'Mở' })
      .click();
    expect(await opens(page)).toEqual([
      ['http://192.168.1.20:5173/', '_blank', 'noopener,noreferrer'],
    ]);
  });

  test('unsafe text in the output is never a link', async ({ page }) => {
    await recordOpens(page);
    await installMock(page, seeded(server('running')));
    await page.goto('/executions/exec-server');
    await expect(lines(page)).toHaveCount(5);
    const row = lines(page).nth(3);
    await expect(row).toContainText('javascript:alert(1)');
    await expect(row.locator('a')).toHaveCount(0);
    await expect(log(page).locator('a[href="http://localhost:5173/"]').first()).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    );
  });

  test('once the execution has ended the addresses are text with a copy action only', async ({
    page,
  }) => {
    await recordOpens(page);
    await installMock(page, seeded(server('succeeded')));
    await page.goto('/executions/exec-server');
    await expect(lines(page)).toHaveCount(5);
    await page.getByRole('button', { name: 'Mở web, Swagger hoặc app của execution này' }).click();
    await expect(page.getByText(/\(đã dừng\)/).first()).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Mở trong tab mới' })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Sao chép địa chỉ' }).first()).toBeVisible();
  });
});
