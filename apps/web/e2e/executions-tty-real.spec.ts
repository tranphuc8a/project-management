import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// FB-C7 against the real API (Linux): an action runs in a real pseudo-terminal (`sh`), the page
// types a command, sees the shell's answer, interrupts with the Ctrl+C key and stops the run.
// Names are unique per run (the e2e database is shared).

test.setTimeout(120_000);
test.skip(process.platform !== 'linux', 'The PTY run is verified on Linux only.');

test.describe('Run in Terminal (real server)', () => {
  let directory: string;
  test.beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-e2e-tty-'));
  });
  test.afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test('type into sh, see the echo, interrupt with Ctrl+C, then stop', async ({
    page,
  }: {
    page: Page;
  }) => {
    const api = page.request;
    expect((await api.post('/api/v1/session')).ok()).toBe(true);
    const health = (await (await api.get('/api/v1/health')).json()) as {
      data: { features?: string[] };
    };
    test.skip(
      !health.data.features?.includes('executions.tty'),
      'The server has DWP_EXEC_TTY off.',
    );

    const suffix = Math.random().toString(36).slice(2, 8);
    const project = await api.post('/api/v1/projects', {
      data: { name: `tty-real-${suffix}`, path: directory },
    });
    expect(project.status()).toBe(201);
    const projectId = ((await project.json()) as { data: { id: string } }).data.id;
    const action = await api.post(`/api/v1/projects/${projectId}/actions`, {
      data: { category: 'run', name: 'Shell', executable: '/bin/sh', args: [] },
    });
    expect(action.status()).toBe(201);
    const actionId = ((await action.json()) as { data: { id: string } }).data.id;
    const run = await api.post(`/api/v1/actions/${actionId}/run`, { data: { tty: true } });
    expect(run.status()).toBe(202);
    const created = ((await run.json()) as { data: { id: string; tty?: boolean } }).data;
    expect(created.tty).toBe(true);
    const executionId = created.id;

    await page.goto(`/executions/${executionId}`);
    await page
      .getByRole('group', { name: 'Chế độ hiển thị output' })
      .getByText('Terminal', { exact: true })
      .click();
    const terminal = page.getByRole('group', { name: 'Terminal tương tác' });
    await expect(terminal).toBeVisible();
    await terminal.scrollIntoViewIfNeeded();
    const rows = terminal.locator('.xterm-rows');

    // Typing is off until the switch is turned on.
    const allow = page.getByRole('switch', { name: 'Cho phép nhập' });
    await expect(allow).not.toBeChecked();
    await allow.check();
    await terminal.locator('.xterm-helper-textarea').focus();

    // The answer of the arithmetic only exists if the shell really ran the command.
    await page.keyboard.type('echo hello-$((40+2))');
    await page.keyboard.press('Enter');
    await expect(rows).toContainText('hello-42', { timeout: 30_000 });

    // Ctrl+C from the key bar interrupts a foreground command and the shell stays usable.
    await page.keyboard.type('sleep 60');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Gửi Ctrl+C (ngắt chương trình)' }).click();
    await terminal.locator('.xterm-helper-textarea').focus();
    await page.keyboard.type('echo after-$((1+1))');
    await page.keyboard.press('Enter');
    await expect(rows).toContainText('after-2', { timeout: 30_000 });

    // Stop kills the whole tree and the key bar goes away with the run.
    expect((await api.post(`/api/v1/executions/${executionId}/cancel`)).ok()).toBe(true);
    await expect
      .poll(
        async () =>
          (
            (await (await api.get(`/api/v1/executions/${executionId}`)).json()) as {
              data: { state: string };
            }
          ).data.state,
        { timeout: 30_000 },
      )
      .toBe('cancelled');
    await expect(allow).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText('đã kết thúc nên không còn nhận phím')).toBeVisible();
  });
});
