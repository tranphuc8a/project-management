import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// FB-C against the real API: a real child process serves HTTP, the ports module attributes its
// listener to the execution, and the "Open" menu offers the address; after the process is
// cancelled the address stays as text. Names are unique per run (the e2e database is shared).

test.setTimeout(120_000);

const SERVER = [
  "const s = require('http').createServer((q, r) => r.end('ok'));",
  "s.listen(0, '127.0.0.1', () => {",
  "  console.log('Local: http://localhost:' + s.address().port + '/');",
  "  console.error('warn: slow disk');",
  '});',
  'setInterval(() => {}, 1000);',
].join(' ');

test.describe('execution output (real server)', () => {
  let directory: string;
  test.beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-e2e-out-'));
  });
  test.afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test('a serving process: link in the log, listening address in the Open menu, ended after cancel', async ({
    page,
  }: {
    page: Page;
  }) => {
    const suffix = Math.random().toString(36).slice(2, 8);
    const api = page.request;
    expect((await api.post('/api/v1/session')).ok()).toBe(true);
    const project = await api.post('/api/v1/projects', {
      data: { name: `out-real-${suffix}`, path: directory },
    });
    expect(project.status()).toBe(201);
    const projectId = ((await project.json()) as { data: { id: string } }).data.id;
    const action = await api.post(`/api/v1/projects/${projectId}/actions`, {
      data: {
        category: 'run',
        name: 'Serve',
        executable: process.execPath,
        args: ['-e', SERVER],
      },
    });
    expect(action.status()).toBe(201);
    const actionId = ((await action.json()) as { data: { id: string } }).data.id;
    const run = await api.post(`/api/v1/actions/${actionId}/run`, { data: {} });
    expect(run.status()).toBe(202);
    const executionId = ((await run.json()) as { data: { id: string } }).data.id;

    await page.addInitScript(() => {
      const calls: unknown[][] = [];
      (window as unknown as { __opens: unknown[][] }).__opens = calls;
      window.open = (...args: unknown[]) => {
        calls.push(args);
        return null;
      };
    });
    await page.goto(`/executions/${executionId}`);
    const log = page.getByRole('log', { name: 'Output' });
    await expect(log).toContainText('Local: http://localhost:', { timeout: 30_000 });
    const link = log.getByRole('link', { name: /^http:\/\/localhost:\d+\/$/ });
    const address = (await link.textContent()) ?? '';
    expect(address).toMatch(/^http:\/\/localhost:\d+\/$/);

    // The ports module sees the child listening: the menu says so.
    const open = page.getByRole('button', { name: 'Mở web, Swagger hoặc app của execution này' });
    await expect(open).toBeVisible();
    await open.click();
    await expect(page.getByText(`Ứng dụng: ${address} (đang lắng nghe)`)).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole('menuitem', { name: 'Mở trong tab mới' }).first().click();
    const calls = await page.evaluate(
      () => (window as unknown as { __opens: unknown[][] }).__opens,
    );
    expect(calls).toEqual([[address, '_blank', 'noopener,noreferrer']]);

    // Terminal view shows the same line.
    await page
      .getByRole('group', { name: 'Chế độ hiển thị output' })
      .getByText('Terminal', { exact: true })
      .click();
    const terminal = page.getByRole('group', { name: 'Output dạng terminal (chỉ đọc)' });
    await terminal.scrollIntoViewIfNeeded();
    await expect(terminal.locator('.xterm-rows')).toContainText('Local: http://localhost:');

    // After the process is gone nothing answers there: text and Copy only.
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
    await page.reload();
    await page.getByRole('button', { name: 'Mở web, Swagger hoặc app của execution này' }).click();
    await expect(page.getByText(`Ứng dụng: ${address} (đã dừng)`)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('menuitem', { name: 'Mở trong tab mới' })).toHaveCount(0);
  });
});
