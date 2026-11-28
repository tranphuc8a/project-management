import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  alpha,
  beta,
  captureRuntimeErrors,
  confirmStop,
  entry,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  installMock,
  makeExecution,
  MockApi,
  mockProject,
  viewports,
  type MockOutputEntry,
} from './support';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const T0 = 1_700_000_000_000;
const build = { executable: 'npm', args: ['run', 'build'], cwd: '/work/alpha-web' };

const exOk = makeExecution({
  id: 'exec-ok',
  actionId: 'a-alpha-build',
  actionName: 'Build',
  state: 'succeeded',
  exitCode: 0,
  command: { ...build, useShell: false },
  endedAt: T0 + 3000,
  durationMs: 2500,
  attempts: [
    {
      attempt: 1,
      state: 'succeeded',
      exitCode: 0,
      signal: null,
      startedAt: T0 + 500,
      endedAt: T0 + 3000,
    },
  ],
  output: [entry(1, 'stdout', '> build\n'), entry(2, 'stdout', 'built-ok\n')],
});
const exFail = makeExecution({
  id: 'exec-fail',
  actionId: 'a-alpha-build',
  actionName: 'Build',
  rerunOf: 'exec-ok',
  state: 'failed',
  attempt: 2,
  maxAttempts: 3,
  exitCode: 1,
  command: { ...build, useShell: false },
  endedAt: T0 + 9000,
  durationMs: 8500,
  attempts: [
    {
      attempt: 1,
      state: 'failed',
      exitCode: 1,
      signal: null,
      startedAt: T0 + 500,
      endedAt: T0 + 4000,
    },
    {
      attempt: 2,
      state: 'failed',
      exitCode: 1,
      signal: null,
      startedAt: T0 + 5000,
      endedAt: T0 + 9000,
    },
  ],
  output: [
    entry(1, 'stdout', 'compiling…\n'),
    entry(2, 'stderr', 'error: boom\n'),
    entry(3, 'stdout', 'retrying\n'),
    entry(4, 'stderr', 'error: boom again\n'),
  ],
});
const exTimeout = makeExecution({
  id: 'exec-timeout',
  actionId: 'a-alpha-test',
  actionName: 'Test',
  state: 'timed_out',
  signal: 'SIGTERM',
  timeoutMs: 5000,
  endedAt: T0 + 6000,
  durationMs: 5000,
  output: [entry(1, 'stdout', 'still running…\n')],
});
const exCancelled = makeExecution({
  id: 'exec-cancelled',
  projectId: 'p-beta',
  actionId: 'a-beta-run',
  actionName: 'Run',
  state: 'cancelled',
  signal: 'SIGTERM',
  endedAt: T0 + 2000,
  durationMs: 1500,
});
const exRunning = makeExecution({
  id: 'exec-running',
  actionName: 'Run',
  state: 'running',
  output: [entry(1, 'stdout', 'serving on :3000\n')],
});
const exQueued = makeExecution({
  id: 'exec-queued',
  projectId: 'p-beta',
  actionId: 'a-beta-serve',
  actionName: 'Serve',
  state: 'queued',
  startedAt: null,
});
const allExecutions = [exOk, exFail, exTimeout, exCancelled, exRunning, exQueued];

function seeded(...executions: ReturnType<typeof makeExecution>[]) {
  const api = new MockApi(structuredClone([alpha, beta]));
  api.seed(...(executions.length > 0 ? executions : allExecutions));
  return api;
}

const historyRows = (page: Page) =>
  page.getByRole('list', { name: 'Lịch sử execution' }).getByRole('listitem');
const queueRows = (page: Page) =>
  page.getByRole('list', { name: 'Hàng đợi và đang chạy' }).getByRole('listitem');

function manyLines(count: number): MockOutputEntry[] {
  return Array.from({ length: count }, (_, index) => {
    const seq = index + 1;
    return seq % 100 === 0
      ? entry(seq, 'stderr', `warn ${seq}\n`)
      : entry(seq, 'stdout', `line ${seq}\n`);
  });
}

// ---------------------------------------------------------------------------
// Executions list: queue + history
// ---------------------------------------------------------------------------

test.describe('executions list (mocked API)', () => {
  test('shows queued/running work and a filterable history with every state label', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = seeded();
    await installMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/executions');

    await expect(page.getByRole('heading', { name: 'Executions', level: 1 })).toBeVisible();
    await expect(page.getByText('1 đang chạy · 1 trong hàng đợi')).toBeVisible();
    await expect(queueRows(page)).toHaveCount(2);
    await expect(historyRows(page)).toHaveCount(allExecutions.length);
    const history = page.getByRole('list', { name: 'Lịch sử execution' });
    for (const label of [
      'Thành công',
      'Thất bại',
      'Quá thời gian',
      'Đã hủy',
      'Đang chạy',
      'Trong hàng đợi',
    ]) {
      await expect(history.getByText(label).first()).toBeVisible();
    }
    // Retried execution shows its attempt counter; newest first.
    await expect(historyRows(page).first()).toContainText('Serve');
    await expect(history.getByText('Lần 2/3')).toBeVisible();

    await page.getByLabel('Lọc theo project').click();
    await page.getByTitle('beta-api').click();
    await expect(historyRows(page)).toHaveCount(2);
    expect(
      api.calls('GET', /^\/executions$/).some((r) => r.search.includes('projectId=p-beta')),
    ).toBe(true);

    await page.getByLabel('Lọc theo trạng thái execution').click();
    await page.getByTitle('Đã hủy').click();
    await expect(historyRows(page)).toHaveCount(1);
    await expect(historyRows(page).first()).toContainText('Run');
    expect(
      api
        .calls('GET', /^\/executions$/)
        .some((r) => r.search.includes('projectId=p-beta') && r.search.includes('state=cancelled')),
    ).toBe(true);
    expect(errors).toEqual([]);
  });

  test('cancelling a queued execution from the queue', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/executions');
    await page.getByRole('button', { name: 'Hủy Serve' }).click();
    // A queued execution has no process to kill: no confirmation.
    await expect
      .poll(() => api.calls('POST', /\/executions\/exec-queued\/cancel$/))
      .toHaveLength(1);
    await expect(page.locator('.ant-popconfirm')).toHaveCount(0);
    await expect(queueRows(page)).toHaveCount(1);
    await expect(page.getByText('0 đang chạy', { exact: false })).toBeHidden();
  });

  test('cancelling a running execution asks first and names the action', async ({ page }) => {
    const api = seeded();
    await installMock(page, api);
    await page.goto('/executions');
    await page.getByRole('button', { name: 'Hủy Run' }).click();
    const popconfirm = page.locator('.ant-popconfirm');
    await expect(popconfirm).toContainText('Dừng Run?');
    await expect(popconfirm).toContainText('Tiến trình đang chạy sẽ bị kết thúc, không thử lại.');
    await popconfirm.getByRole('button', { name: 'Không dừng' }).click();
    await expect(popconfirm).toBeHidden();
    expect(api.calls('POST', /\/cancel$/)).toHaveLength(0);

    await page.getByRole('button', { name: 'Hủy Run' }).click();
    await confirmStop(page, 'Run');
    await expect
      .poll(() => api.calls('POST', /\/executions\/exec-running\/cancel$/))
      .toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Hủy Run' })).toHaveCount(0);
  });

  test('execution link in a row is left-aligned', async ({ page }) => {
    await installMock(page, seeded());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/executions');
    const link = page.getByRole('button', { name: /Mở execution Serve/ }).first();
    const alignment = await link.evaluate((element) => {
      const style = getComputedStyle(element);
      return [style.justifyContent, style.alignSelf];
    });
    // Chrome reports `flex-start` as `flow-start` in some versions; both mean start-aligned.
    for (const value of alignment) expect(value).toMatch(/^(flex|flow)-start$/);
  });

  test('opens the detail page from a row', async ({ page }) => {
    await installMock(page, seeded());
    await page.goto('/executions');
    await page.getByRole('button', { name: /Mở execution Test/ }).click();
    await expect(page).toHaveURL(/\/executions\/exec-timeout$/);
    await expect(page.getByRole('heading', { name: 'Test', level: 2 })).toBeVisible();
    await expect(page.getByText('Quá thời gian').first()).toBeVisible();
  });

  test('paginates the history', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.seed(
      ...Array.from({ length: 25 }, (_, index) =>
        makeExecution({
          id: `exec-p-${index + 1}`,
          actionName: `Job ${index + 1}`,
          state: 'succeeded',
          exitCode: 0,
        }),
      ),
    );
    await installMock(page, api);
    // 25 runs with 10 per page: 10, 10 and 5 (the shared list frame offers 10/25/50/100).
    await page.goto('/executions?pageSize=10');
    await expect(historyRows(page)).toHaveCount(10);
    await expect(page.getByRole('button', { name: /Mở execution Job 25 / })).toBeVisible();
    const pager = page.getByRole('navigation', { name: 'Phân trang lịch sử' });
    await expect(pager.getByRole('button', { name: 'Trang trước' })).toBeDisabled();
    await pager.getByRole('button', { name: 'Trang sau' }).click();
    await expect(historyRows(page)).toHaveCount(10);
    await pager.getByRole('button', { name: 'Trang sau' }).click();
    await expect(historyRows(page)).toHaveCount(5);
    await expect(page.getByRole('button', { name: /Mở execution Job 1 / })).toBeVisible();
    await expect(pager.getByRole('button', { name: 'Trang sau' })).toBeDisabled();
    expect(api.calls('GET', /^\/executions$/).some((r) => r.search.includes('offset=20'))).toBe(
      true,
    );
    await pager.getByRole('button', { name: 'Trang trước' }).click();
    await expect(historyRows(page)).toHaveCount(10);

    // The page size is selectable and goes back to the first page.
    await pager.getByRole('combobox', { name: 'Số dòng mỗi trang' }).click();
    await page.getByTitle('25 / trang').click();
    await expect(historyRows(page)).toHaveCount(25);
  });

  test('empty states: nothing yet, and a filter without matches', async ({ page }) => {
    await installMock(page, new MockApi(structuredClone([alpha])));
    await page.goto('/executions');
    await expect(page.getByText('Không có execution nào đang chạy hoặc chờ')).toBeVisible();
    await expect(page.getByText('Chưa có execution nào')).toBeVisible();

    const api = seeded(exOk);
    const filtered = await page.context().newPage();
    await installMock(filtered, api);
    await filtered.goto('/executions');
    await filtered.getByLabel('Lọc theo trạng thái execution').click();
    await filtered.getByTitle('Quá thời gian').click();
    await expect(filtered.getByText('Không có execution khớp bộ lọc')).toBeVisible();
    await filtered.getByRole('button', { name: 'Xóa bộ lọc' }).click();
    await expect(historyRows(filtered)).toHaveCount(1);
  });

  test('loading and error states with retry', async ({ page }) => {
    const api = seeded();
    api.executionsLatencyMs = 600;
    api.queueFailures = 1;
    api.historyFailures = 1;
    await installMock(page, api);
    await page.goto('/executions');
    await expect(page.getByText('Đang tải hàng đợi')).toBeAttached();
    const queue = page.getByRole('region', { name: 'Hàng đợi và đang chạy' });
    const history = page.getByRole('region', { name: 'Lịch sử' });
    await expect(queue.getByText('Không tải được hàng đợi')).toBeVisible();
    await expect(queue.getByText('Không đọc được hàng đợi.')).toBeVisible();
    await expect(history.getByText('Không tải được lịch sử execution')).toBeVisible();
    await queue.getByRole('button', { name: 'Thử lại' }).click();
    await history.getByRole('button', { name: 'Thử lại' }).click();
    await expect(queueRows(page)).toHaveCount(2);
    await expect(historyRows(page)).toHaveCount(allExecutions.length);
  });
});

// ---------------------------------------------------------------------------
// Execution detail
// ---------------------------------------------------------------------------

test.describe('execution detail (mocked API)', () => {
  test('metadata, attempts, command snapshot and masked environment', async ({ page }) => {
    const errors = captureRuntimeErrors(page);
    await installMock(page, seeded());
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/executions/exec-fail');

    await expect(page.getByRole('heading', { name: 'Build', level: 2 })).toBeVisible();
    await expect(page.getByText('Thất bại').first()).toBeVisible();
    await expect(page.getByText('2/3', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'alpha-web' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'exec-ok' })).toBeVisible();

    const attempts = page.getByRole('list', { name: 'Các lần thử' }).getByRole('listitem');
    await expect(attempts).toHaveCount(2);
    await expect(attempts.first()).toContainText('Lần 1');
    await expect(attempts.last()).toContainText('Lần 2');

    await expect(page.getByRole('region', { name: 'Command snapshot' })).toHaveText(
      'npm run build',
    );
    await expect(page.getByText('/work/alpha-web', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('không qua shell')).toBeVisible();

    await page.getByText('Xem 3 biến').click();
    await expect(page.getByText('API_TOKEN', { exact: true })).toBeVisible();
    await expect(page.locator('.dwp-exec-env dd').filter({ hasText: '***' })).toHaveCount(1);

    await expect(page.getByRole('link', { name: 'Tải log' })).toHaveAttribute(
      'href',
      '/api/v1/executions/exec-fail/log',
    );
    // A finished execution offers Rerun (and says which command it re-runs) and no Cancel.
    await expect(page.getByRole('button', { name: 'Chạy lại' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chạy lại' })).toHaveAccessibleDescription(
      /đúng lệnh ở mục “Lệnh đã chạy”, không dùng cấu hình action hiện tại/,
    );
    // The state is shown once (tag) and announced through a status region, not repeated as text.
    await expect(page.getByText('thất bại', { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole('status').filter({ hasText: 'Execution kết thúc: thất bại, exit code 1' }),
    ).toBeAttached();
    await expect(page.getByRole('button', { name: 'Hủy execution' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('output keeps stdout/stderr identity and filters by channel', async ({ page }) => {
    await installMock(page, seeded());
    await page.goto('/executions/exec-fail');
    const log = page.getByRole('log', { name: 'Output' });
    await expect(log.locator('.dwp-output-line')).toHaveCount(4);
    await expect(log.locator('.is-stderr')).toHaveCount(2);
    // The channel is a text label, not only a colour.
    await expect(log.locator('.is-stderr').first()).toContainText('stderr');
    await expect(log.locator('.is-stdout').first()).toContainText('stdout');
    await expect(log).toHaveAttribute('aria-live', 'off');

    await page.getByText('stderr (2)', { exact: true }).click();
    await expect(log.locator('.dwp-output-line')).toHaveCount(2);
    await expect(log.locator('.is-stdout')).toHaveCount(0);
    await expect(log).toContainText('error: boom again');
    await page.getByText('stdout (2)', { exact: true }).click();
    await expect(log.locator('.is-stderr')).toHaveCount(0);
    await page.getByText(/^Tất cả \(4\)$/).click();
    await expect(log.locator('.dwp-output-line')).toHaveCount(4);
  });

  test('long output is bounded to the last rows and says what is hidden', async ({ page }) => {
    const long = makeExecution({
      id: 'exec-long',
      state: 'succeeded',
      exitCode: 0,
      output: manyLines(2500),
    });
    await installMock(page, seeded(long));
    await page.goto('/executions/exec-long');
    const log = page.getByRole('log', { name: 'Output' });
    await expect(log).toContainText('line 2499');
    await expect(log.locator('.dwp-output-line')).toHaveCount(2000);
    await expect(log.locator('.dwp-output-line').first()).toContainText('line 501');
    await expect(page.getByText('Đã ẩn 500 dòng cũ hơn')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Tải log đầy đủ' })).toHaveAttribute(
      'href',
      '/api/v1/executions/exec-long/log',
    );
    // Filtering applies to the whole buffer, not just the rendered window.
    await page.getByText(/^stderr \(\d+\)$/).click();
    await expect(log.locator('.dwp-output-line')).toHaveCount(25);
  });

  test('a rotated log is reported as truncated', async ({ page }) => {
    const rotated = makeExecution({
      id: 'exec-rotated',
      state: 'succeeded',
      exitCode: 0,
      outputTruncated: true,
      output: [entry(4001, 'stdout', 'tail only\n')],
    });
    await installMock(page, seeded(rotated));
    await page.goto('/executions/exec-rotated');
    await expect(page.getByText('Phần đầu output đã bị xoay vòng')).toBeVisible();
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('tail only');
  });

  test('live output over the polling fallback; auto-scroll can be paused and keyboard-scrolled', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const live = makeExecution({
      id: 'exec-live',
      state: 'running',
      output: manyLines(60).map((e) => (e.stream === 'stderr' ? { ...e, stream: 'stdout' } : e)),
    });
    const api = seeded(live);
    await installMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/executions/exec-live');
    const log = page.getByRole('log', { name: 'Output' });
    const slow = { timeout: 20_000 };
    const atBottom = () =>
      log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 30);

    await expect(log).toContainText('line 60');
    await expect.poll(atBottom).toBe(true);
    api.executions.get('exec-live')!.output.push(entry(61, 'stdout', 'tail-61\n'));
    await expect(log).toContainText('tail-61', slow);
    await expect.poll(atBottom).toBe(true);

    // Pause: new output is appended but the view stays where the reader put it.
    const pause = page.getByRole('button', { name: 'Tạm dừng tự cuộn' });
    await pause.click();
    await expect(page.getByRole('button', { name: 'Tiếp tục tự cuộn' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await log.evaluate((el) => {
      el.scrollTop = 0;
    });
    api.executions.get('exec-live')!.output.push(entry(62, 'stdout', 'tail-62\n'));
    await expect(log).toContainText('tail-62', slow);
    expect(await log.evaluate((el) => el.scrollTop)).toBe(0);

    // The log is a focusable region that scrolls with the keyboard.
    await log.focus();
    await page.keyboard.press('PageDown');
    await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Tiếp tục tự cuộn' }).click();
    await expect.poll(atBottom).toBe(true);

    // The execution finishing is picked up without a reload and offers Rerun.
    const stored = api.executions.get('exec-live')!;
    stored.state = 'succeeded';
    stored.exitCode = 0;
    stored.endedAt = T0 + 9000;
    stored.durationMs = 8500;
    await expect(page.getByText('Thành công').first()).toBeVisible(slow);
    await expect(page.getByRole('button', { name: 'Chạy lại' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hủy execution' })).toHaveCount(0);
  });

  test('cancel a running execution; a failed cancel is reported and Cancel stays', async ({
    page,
  }) => {
    const api = seeded(exRunning);
    api.cancelFails = true;
    await installMock(page, api);
    await page.goto('/executions/exec-running');
    await expect(page.getByText('serving on :3000')).toBeVisible();
    await page.getByRole('button', { name: 'Hủy execution' }).click();
    await confirmStop(page, 'Run');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Không thể dừng tiến trình.' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hủy execution' })).toBeVisible();

    api.cancelFails = false;
    await page.getByRole('button', { name: 'Hủy execution' }).click();
    await confirmStop(page);
    await expect
      .poll(() => api.calls('POST', /\/executions\/exec-running\/cancel$/))
      .toHaveLength(2);
    await expect(page.getByText('Đã hủy').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hủy execution' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Chạy lại' })).toBeVisible();
    // The status region announces the new state without a reload.
    await expect(
      page.getByRole('status').filter({ hasText: 'Execution kết thúc: đã hủy' }),
    ).toBeAttached();
  });

  test('a queued execution is cancelled from the detail page without a confirmation', async ({
    page,
  }) => {
    const api = seeded(exQueued);
    await installMock(page, api);
    await page.goto('/executions/exec-queued');
    await page.getByRole('button', { name: 'Hủy execution' }).click();
    await expect
      .poll(() => api.calls('POST', /\/executions\/exec-queued\/cancel$/))
      .toHaveLength(1);
    await expect(page.locator('.ant-popconfirm')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Chạy lại' })).toBeVisible();
  });

  test('rerun creates a new execution linked to the original and opens it', async ({ page }) => {
    const api = seeded(exOk);
    await installMock(page, api);
    await page.goto('/executions/exec-ok');
    await page.getByRole('button', { name: 'Chạy lại' }).click();
    await expect.poll(() => api.calls('POST', /\/executions\/exec-ok\/rerun$/)).toHaveLength(1);
    await expect(page).toHaveURL(/\/executions\/exec-rerun-1$/);
    await expect(page.getByRole('button', { name: 'exec-ok' })).toBeVisible();
    await expect(page.getByText('Trong hàng đợi').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hủy execution' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Chạy lại' })).toHaveCount(0);
  });

  test('missing execution and a failing load with retry', async ({ page }) => {
    const api = seeded(exOk);
    api.detailFailures = 1;
    await installMock(page, api);
    await page.goto('/executions/exec-ok');
    await expect(page.getByText('Không tải được execution')).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('heading', { name: 'Build', level: 2 })).toBeVisible();

    await page.goto('/executions/exec-missing');
    await expect(page.getByText('Không tìm thấy execution')).toBeVisible();
    await page.getByRole('button', { name: 'Quay lại Executions' }).click();
    await expect(page).toHaveURL(/\/executions$/);
  });
});

// ---------------------------------------------------------------------------
// Action configuration (project detail)
// ---------------------------------------------------------------------------

function projectWithShellAction() {
  return mockProject({
    ...alpha,
    actions: [
      ...alpha.actions,
      {
        id: 'a-alpha-clean',
        category: 'run',
        name: 'Clean',
        executable: 'rm',
        args: ['-rf', 'dist'],
        useShell: true,
        timeoutMs: 30_000,
        maxAttempts: 3,
      },
    ],
  });
}

test.describe('action configuration (mocked API)', () => {
  test('create with validation, shell warning and PATH_NOT_ALLOWED; then edit and delete', async ({
    page,
  }) => {
    const errors = captureRuntimeErrors(page);
    const api = new MockApi(structuredClone([alpha]));
    await installMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Thêm action' }).click();

    const dialog = page.getByRole('dialog', { name: 'Thêm action' });
    await dialog.getByRole('button', { name: 'Thêm action' }).click();
    await expect(dialog.getByText('Nhập tên action.')).toBeVisible();
    await expect(dialog.getByText('Nhập lệnh thực thi (ví dụ npm).')).toBeVisible();
    expect(api.calls('POST', /\/projects\/p-alpha\/actions$/)).toHaveLength(0);

    await dialog.locator('#name').fill('Lint');
    await dialog.locator('#category').fill('lint');
    await dialog.locator('#executable').fill('npm');
    await dialog.getByLabel('Tham số', { exact: true }).fill('run\nlint');
    await expect(dialog.getByText('npm run lint')).toBeVisible();

    // Shell is opt-in and the consequence is spelled out while it is on.
    const shell = dialog.getByRole('switch', { name: 'Chạy qua shell' });
    await expect(shell).not.toBeChecked();
    await shell.click();
    await expect(
      dialog.getByText('Chạy qua shell có thể thực thi thêm lệnh ngoài ý muốn'),
    ).toBeVisible();
    await expect(dialog.getByText('(qua shell)')).toBeVisible();
    await shell.click();
    await expect(
      dialog.getByText('Chạy qua shell có thể thực thi thêm lệnh ngoài ý muốn'),
    ).toHaveCount(0);

    await dialog.getByLabel('Thư mục làm việc', { exact: true }).fill('/etc');
    await dialog.getByRole('button', { name: 'Thêm action' }).click();
    await expect(dialog.getByText('Thư mục làm việc phải nằm trong thư mục project')).toBeVisible();
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Thư mục làm việc', { exact: true }).fill('/work/alpha-web/apps/web');
    await dialog.getByRole('button', { name: 'Thêm action' }).click();
    await expect(dialog).toBeHidden();
    const creates = api.calls('POST', /\/projects\/p-alpha\/actions$/);
    expect(creates).toHaveLength(2);
    expect(creates[1]?.body).toEqual({
      name: 'Lint',
      category: 'lint',
      executable: 'npm',
      args: ['run', 'lint'],
      useShell: false,
      timeoutMs: null,
      maxAttempts: 1,
      workingDirectory: '/work/alpha-web/apps/web',
    });
    const list = page.getByRole('region', { name: /^Actions/ });
    await expect(list).toContainText('Lint');
    await expect(list).toContainText('npm run lint');

    // Edit sends only the changed fields.
    await page.getByRole('button', { name: 'Sửa Lint' }).click();
    const editDialog = page.getByRole('dialog', { name: 'Sửa action Lint' });
    await editDialog.locator('#name').fill('Lint all');
    await editDialog.getByRole('button', { name: 'Lưu action' }).click();
    await expect(editDialog).toBeHidden();
    await expect.poll(() => api.calls('PATCH', /\/actions\/a-new-1$/)).toHaveLength(1);
    expect(api.calls('PATCH', /\/actions\/a-new-1$/)[0]?.body).toEqual({ name: 'Lint all' });
    await expect(list).toContainText('Lint all');

    // Delete names the consequence and keeps history.
    await page.getByRole('button', { name: 'Xóa Lint all' }).click();
    const deleteDialog = page.getByRole('dialog', { name: 'Xóa action Lint all?' });
    await expect(deleteDialog).toContainText('vẫn được giữ');
    await deleteDialog.getByRole('button', { name: 'Xóa action' }).click();
    await expect.poll(() => api.calls('DELETE', /\/actions\/a-new-1$/)).toHaveLength(1);
    await expect(list).not.toContainText('Lint all');
    expect(errors.filter((message) => !message.includes('403'))).toEqual([]);
  });

  test('a shell action is flagged in the list and in its edit form', async ({ page }) => {
    const api = new MockApi([projectWithShellAction()]);
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    const list = page.getByRole('region', { name: /^Actions/ });
    await expect(list.getByText('shell', { exact: true })).toBeVisible();
    await expect(list).toContainText('rm -rf dist');
    await expect(list).toContainText('tối đa 3 lần');
    await page.getByRole('button', { name: 'Sửa Clean' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sửa action Clean' });
    await expect(dialog.getByRole('switch', { name: 'Chạy qua shell' })).toBeChecked();
    await expect(
      dialog.getByText('Chạy qua shell có thể thực thi thêm lệnh ngoài ý muốn'),
    ).toBeVisible();
    await expect(dialog.getByLabel('Timeout (ms)')).toHaveValue('30000');
    await expect(dialog.getByLabel('Số lần thử tối đa')).toHaveValue('3');
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    await expect(dialog).toBeHidden();
    expect(api.calls('PATCH', /./)).toHaveLength(0);
  });

  test('run mode: concurrent by default, sequential on request', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.runResult = makeExecution({ id: 'exec-1', state: 'succeeded', exitCode: 0 });
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByRole('button', { name: 'Chạy Run' }).click();
    await expect.poll(() => api.calls('POST', /\/actions\/a-alpha-run\/run$/)).toHaveLength(1);
    expect(api.calls('POST', /\/run$/)[0]?.body).toEqual({ mode: 'concurrent' });

    await page.getByText('Tuần tự', { exact: true }).click();
    await page.getByRole('button', { name: 'Chạy Build' }).click();
    await expect.poll(() => api.calls('POST', /\/actions\/a-alpha-build\/run$/)).toHaveLength(1);
    expect(api.calls('POST', /\/actions\/a-alpha-build\/run$/)[0]?.body).toEqual({
      mode: 'sequential',
      groupKey: 'ui-sequential',
    });
  });

  test('an empty project invites adding the first action', async ({ page }) => {
    await installMock(page, new MockApi([mockProject({ id: 'p-empty', name: 'empty-app' })]));
    await page.goto('/projects/p-empty');
    await expect(page.getByText('Chưa có action', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Thêm action' })).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Several executions in one project (concurrent / sequential)
// ---------------------------------------------------------------------------

test.describe('project runs (mocked API)', () => {
  const runButton = (page: Page, name: string) =>
    page.getByRole('button', { name: `Chạy ${name}` });
  const executionPicker = (page: Page) => page.getByRole('group', { name: /Execution đang xem/ });

  test('concurrent: only the running action is locked, the others still run', async ({ page }) => {
    const errors = captureRuntimeErrors(page);
    const api = new MockApi(structuredClone([alpha]));
    await installMock(page, api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/projects/p-alpha');

    await runButton(page, 'Run').click();
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('starting');
    // The reason is visible text next to the button and its accessible description.
    await expect(runButton(page, 'Run')).toBeDisabled();
    await expect(runButton(page, 'Run')).toHaveAccessibleDescription(/Action này đang chạy/);
    await expect(page.getByText(/Action này đang chạy; chờ kết thúc hoặc Stop/)).toBeVisible();
    await expect(
      page.getByText(/hãy dừng hoặc chờ nó kết thúc trước khi chạy action khác/),
    ).toHaveCount(0);
    await expect(runButton(page, 'Build')).toBeEnabled();

    // A second action starts at the same time, in the chosen (concurrent) mode.
    await runButton(page, 'Build').click();
    await expect.poll(() => api.calls('POST', /\/actions\/a-alpha-build\/run$/)).toHaveLength(1);
    expect(api.calls('POST', /\/run$/).map((r) => r.body)).toEqual([
      { mode: 'concurrent' },
      { mode: 'concurrent' },
    ]);
    await expect(runButton(page, 'Build')).toBeDisabled();
    await expect(runButton(page, 'Run')).toBeDisabled();

    // The panel lets the user switch between the project's active executions.
    const picker = executionPicker(page);
    await expect(picker.getByText('Build · đang chạy')).toBeVisible();
    await expect(picker.getByText('Run · đang chạy')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Thực thi' }).locator('..')).toContainText(
      'Build',
    );
    await picker.getByText('Run · đang chạy').click();
    await expect(page.getByRole('heading', { name: 'Thực thi' }).locator('..')).toContainText(
      'Run',
    );

    // Stopping one execution frees only its own action; the other keeps running.
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await confirmStop(page, 'Run');
    await expect.poll(() => api.calls('POST', /\/executions\/exec-1\/cancel$/)).toHaveLength(1);
    await expect(runButton(page, 'Run')).toBeEnabled();
    await expect(runButton(page, 'Build')).toBeDisabled();
    await expect(page.getByText(/Kết thúc: đã hủy/)).toBeVisible();
    expect(api.calls('POST', /\/executions\/exec-1-\d+\/cancel$/)).toHaveLength(0);

    // Deleting the record stays blocked while any execution of the project is active.
    await page.getByRole('button', { name: 'Xóa record project' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xóa record project?' });
    await expect(dialog).toContainText('Đang có action chạy');
    await expect(dialog.getByRole('button', { name: 'Xóa record' })).toBeDisabled();
    expect(errors.filter((message) => !message.includes('409'))).toEqual([]);
  });

  test('sequential: the second action queues behind the first and can be cancelled directly', async ({
    page,
  }) => {
    const api = new MockApi(structuredClone([alpha]));
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await page.getByText('Tuần tự', { exact: true }).click();

    await runButton(page, 'Run').click();
    await expect(runButton(page, 'Run')).toBeDisabled();
    await runButton(page, 'Build').click();
    await expect.poll(() => api.calls('POST', /\/actions\/a-alpha-build\/run$/)).toHaveLength(1);
    for (const call of api.calls('POST', /\/run$/)) {
      expect(call.body).toEqual({ mode: 'sequential', groupKey: 'ui-sequential' });
    }

    // Build waits its turn: locked, with the reason, while Run is locked too.
    await expect(runButton(page, 'Build')).toBeDisabled();
    await expect(runButton(page, 'Build')).toHaveAccessibleDescription(/hàng đợi/);
    await expect(page.getByText('Đang chờ tới lượt chạy.')).toBeVisible();
    await expect(executionPicker(page).getByText('Build · trong hàng đợi')).toBeVisible();

    // Cancelling the queued one needs no confirmation and frees only Build.
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(() => api.calls('POST', /\/cancel$/)).toHaveLength(1);
    await expect(page.locator('.ant-popconfirm')).toHaveCount(0);
    await expect(runButton(page, 'Build')).toBeEnabled();
    await expect(runButton(page, 'Run')).toBeDisabled();

    // The running one asks first; declining sends nothing.
    await executionPicker(page).getByText('Run · đang chạy').click();
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.locator('.ant-popconfirm').getByRole('button', { name: 'Không dừng' }).click();
    expect(api.calls('POST', /\/executions\/exec-1\/cancel$/)).toHaveLength(0);
    await expect(runButton(page, 'Run')).toBeDisabled();

    // When the first finishes on its own its action is free again.
    api.settle('exec-1', 'succeeded');
    await expect(runButton(page, 'Run')).toBeEnabled({ timeout: 10_000 });
  });

  test('active executions are restored from the queue after a reload', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    api.seed(exRunning);
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    // Seeded from the queue (e.g. after a reload): the locked action and the panel are restored.
    await expect(runButton(page, 'Run')).toBeDisabled();
    await expect(runButton(page, 'Build')).toBeEnabled();
    await expect(page.getByRole('log', { name: 'Output' })).toContainText('serving on :3000');
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  });

  test('deleting an action that is running warns that it is not stopped', async ({ page }) => {
    const api = new MockApi(structuredClone([alpha]));
    await installMock(page, api);
    await page.goto('/projects/p-alpha');
    await runButton(page, 'Run').click();
    await expect(runButton(page, 'Run')).toBeDisabled();

    await page.getByRole('button', { name: 'Xóa Run' }).click();
    const running = page.getByRole('dialog', { name: 'Xóa action Run?' });
    await expect(running.getByRole('alert')).toContainText('Action đang có lượt chạy');
    await expect(running.getByRole('alert')).toContainText('không bị dừng khi xóa action');
    await running.getByRole('button', { name: 'Hủy' }).click();

    // An idle action shows no such warning.
    await page.getByRole('button', { name: 'Xóa Build' }).click();
    const idle = page.getByRole('dialog', { name: 'Xóa action Build?' });
    await expect(idle).toContainText('vẫn được giữ');
    await expect(idle.getByRole('alert')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------
// Visual + a11y matrix
// ---------------------------------------------------------------------------

for (const colorScheme of ['dark', 'light'] as const) {
  test(`executions, detail and action form: ${colorScheme} across viewports (overflow + axe)`, async ({
    page,
  }, testInfo) => {
    // 3 screens x 4 viewports, each with a full-page screenshot and an axe scan.
    test.setTimeout(300_000);
    const errors = captureRuntimeErrors(page);
    const api = new MockApi([projectWithShellAction(), structuredClone(beta)]);
    api.seed(...allExecutions);
    await installMock(page, api);
    await page.emulateMedia({ colorScheme });

    const screens: Array<{ name: string; path: string; ready: () => Promise<void> }> = [
      {
        name: 'executions',
        path: '/executions',
        ready: async () => {
          await expect(historyRows(page)).toHaveCount(allExecutions.length);
          await expect(queueRows(page)).toHaveCount(2);
        },
      },
      {
        name: 'execution-detail',
        path: '/executions/exec-fail',
        ready: async () => {
          await expect(page.getByRole('log', { name: 'Output' })).toContainText(
            'error: boom again',
          );
          await page.getByText('Xem 3 biến').click();
        },
      },
      {
        name: 'action-form',
        path: '/projects/p-alpha',
        ready: async () => {
          await page.getByRole('button', { name: 'Sửa Clean' }).click();
          await expect(
            page.getByRole('dialog', { name: 'Sửa action Clean' }).getByRole('alert'),
          ).toBeVisible();
        },
      },
    ];

    for (const screen of screens) {
      for (const viewport of viewports) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto(screen.path);
        await screen.ready();
        const label = `${screen.name}/${colorScheme}/${viewport.name}`;
        await expectNoHorizontalOverflow(page, label);
        const fileName = `${label.replaceAll('/', '-')}.png`;
        // UX_EVIDENCE_DIR stores review evidence in the repository; otherwise keep it in test output.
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
