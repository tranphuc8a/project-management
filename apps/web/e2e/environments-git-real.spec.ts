import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

// Real API + real child processes + a real temporary Git repository (T050, US5). Covers layered
// environment values, execution snapshot stability, secret-safe history/export/reveal (audit), a
// missing required variable, Git status/diff, SC-006 (stage + commit in <= 4 interactions) and the
// destructive-operation confirmation protocol. Names are unique per run because the e2e database
// is shared.

type Api = APIRequestContext;

/** A row of the Changes list (the select button of one file). */
const fileRow = (page: Page, path: string): Locator =>
  page.locator('.dwp-cfile-select').filter({ hasText: path });

type ExecutionLite = { id: string; state: string };

async function createSession(page: Page): Promise<Api> {
  const response = await page.request.post('/api/v1/session');
  expect(response.ok()).toBe(true);
  return page.request;
}

async function dataOf<T>(response: Awaited<ReturnType<Api['get']>>): Promise<T> {
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { data: T }).data;
}

async function createProject(api: Api, name: string, path: string): Promise<string> {
  const response = await api.post('/api/v1/projects', { data: { name, path } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data.id;
}

async function createAction(
  api: Api,
  projectId: string,
  name: string,
  script: string,
): Promise<string> {
  const response = await api.post(`/api/v1/projects/${projectId}/actions`, {
    data: { category: 'run', name, executable: process.execPath, args: ['-e', script] },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { data: { id: string } }).data.id;
}

async function listExecutions(api: Api, projectId: string): Promise<ExecutionLite[]> {
  return dataOf<ExecutionLite[]>(await api.get(`/api/v1/executions?projectId=${projectId}`));
}

async function waitForSuccess(api: Api, executionId: string): Promise<void> {
  await expect
    .poll(
      async () =>
        (await dataOf<{ state: string }>(await api.get(`/api/v1/executions/${executionId}`))).state,
      { timeout: 30_000 },
    )
    .toBe('succeeded');
}

async function executionEnvironment(
  api: Api,
  executionId: string,
): Promise<Record<string, string>> {
  return (
    await dataOf<{ environment: Record<string, string> }>(
      await api.get(`/api/v1/executions/${executionId}`),
    )
  ).environment;
}

/** No trace of a secret anywhere in the page: markup, visible text and browser storage. */
async function expectNoSecret(page: Page, secret: string): Promise<void> {
  expect(await page.content()).not.toContain(secret);
  expect(await page.locator('body').innerText()).not.toContain(secret);
  const stored = await page.evaluate(() =>
    JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
  );
  expect(stored).not.toContain(secret);
}

/** Picks an option of an antd Select; `search` types the label first (for searchable selects). */
async function chooseOption(
  page: Page,
  selectId: string,
  label: string,
  search = false,
): Promise<void> {
  await page.locator(selectId).click();
  if (search) await page.locator(selectId).fill(label);
  await page
    .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')
    .filter({ hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
    .first()
    .click();
}

type VariableInput = { key: string; value?: string; secret?: boolean; required?: boolean };

/** Adds one row in the variables editor (row number = its position, starting at 1). */
async function addVariable(page: Page, position: number, variable: VariableInput): Promise<void> {
  await page.getByRole('button', { name: 'Thêm biến' }).click();
  await page.getByLabel(`Tên biến ${position}`).fill(variable.key);
  if (variable.secret)
    await page.getByRole('switch', { name: `${variable.key} là secret` }).click();
  if (variable.required) {
    await page.getByRole('checkbox', { name: `${variable.key} là bắt buộc` }).check();
  }
  if (variable.value !== undefined) {
    await page.getByLabel(`Giá trị của ${variable.key}`).fill(variable.value);
  }
}

async function saveVariables(page: Page): Promise<void> {
  const saved = page.getByText('Đã lưu biến.');
  // A toast of the previous save may still be on screen; wait it out so only this save's toast
  // can satisfy the assertion (and strict mode never sees two).
  await expect(saved).toHaveCount(0, { timeout: 15_000 });
  await page.getByRole('button', { name: 'Lưu biến' }).click();
  await expect(saved).toBeVisible();
}

async function createProfileViaUi(page: Page, name: string, parent?: string): Promise<void> {
  await page.getByRole('button', { name: 'Tạo profile' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Tạo profile' });
  await dialog.locator('#name').fill(name);
  if (parent) await chooseOption(page, '#parentId', parent);
  await dialog.getByRole('button', { name: 'Tạo profile' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
}

async function openProfile(page: Page, name: string): Promise<void> {
  await page
    .getByRole('list', { name: 'Danh sách env profile' })
    .getByRole('button', { name: new RegExp(`^${name} `) })
    .click();
  await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
}

/** The value cell of one key in the "Environment" section of the execution detail. */
function snapshotValue(page: Page, key: string): Locator {
  return page
    .locator('dl.dwp-exec-env dt')
    .filter({ hasText: new RegExp(`^${key}$`) })
    .locator('xpath=following-sibling::dd[1]');
}

async function openSnapshot(page: Page): Promise<void> {
  const details = page.locator('section[aria-labelledby="env-heading"] details');
  await expect(details).toBeVisible();
  if ((await details.getAttribute('open')) === null) await details.locator('summary').click();
}

test.describe('environments (real server)', () => {
  let directory: string;
  let suffix: string;
  let api: Api | null;
  const profileIds: string[] = [];

  test.beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dwp-e2e-env-'));
    suffix = Math.random().toString(36).slice(2, 8);
    api = null;
  });

  test.afterEach(async () => {
    // Children before parents.
    for (const id of profileIds.splice(0).reverse()) {
      await api?.delete(`/api/v1/env-profiles/${id}`).catch(() => undefined);
    }
    await rm(directory, { recursive: true, force: true });
  });

  async function profileIdByName(name: string): Promise<string> {
    const profiles = await dataOf<Array<{ id: string; name: string }>>(
      await api!.get('/api/v1/env-profiles'),
    );
    const found = profiles.find((profile) => profile.name === name);
    expect(found, `profile ${name}`).toBeDefined();
    return found!.id;
  }

  test('layered values reach the child process, the execution snapshot stays fixed and masks secrets', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    api = await createSession(page);
    const secret = `s3cret-${suffix}-VALUE`;
    const base = `e2e-base-${suffix}`;
    const child = `e2e-child-${suffix}`;
    const outFile = join(directory, 'seen.json');
    // One line: the portal splits an argument on newlines into several arguments.
    const script = `const k = ['E2E_PLAIN','E2E_LAYER','E2E_TOP','E2E_PROJECT_ONLY','E2E_SECRET','E2E_REQUIRED']; require('node:fs').writeFileSync(${JSON.stringify(outFile)}, JSON.stringify(Object.fromEntries(k.map((key) => [key, process.env[key] ?? null]))));`;

    const projectId = await createProject(api, `env-layers-${suffix}`, directory);
    const actionId = await createAction(api, projectId, `Print ${suffix}`, script);
    // Lowest layers set through the API: project (below the profile) and action (above it).
    await dataOf(
      await api.put(`/api/v1/projects/${projectId}/env`, {
        data: {
          variables: [
            { key: 'E2E_LAYER', value: 'from-project' },
            { key: 'E2E_PROJECT_ONLY', value: 'project-only' },
          ],
        },
      }),
    );
    await dataOf(
      await api.put(`/api/v1/actions/${actionId}/env`, {
        data: { variables: [{ key: 'E2E_TOP', value: 'from-action' }] },
      }),
    );

    // Profiles through the UI: a base with plain + secret + required values, a child that overrides.
    await page.goto('/environments');
    await createProfileViaUi(page, base);
    profileIds.push(await profileIdByName(base));
    await addVariable(page, 1, { key: 'E2E_PLAIN', value: 'base-plain' });
    await addVariable(page, 2, { key: 'E2E_LAYER', value: 'from-base' });
    await addVariable(page, 3, { key: 'E2E_SECRET', value: secret, secret: true });
    await addVariable(page, 4, { key: 'E2E_REQUIRED', value: 'required-ok', required: true });
    await saveVariables(page);
    await expect(page.getByRole('img', { name: 'Giá trị của E2E_SECRET được che' })).toBeVisible();
    await expectNoSecret(page, secret);

    await createProfileViaUi(page, child, base);
    profileIds.push(await profileIdByName(child));
    await expect(page.getByText(`${base} → ${child}`, { exact: false })).toBeVisible();
    await addVariable(page, 1, { key: 'E2E_LAYER', value: 'from-child' });
    await addVariable(page, 2, { key: 'E2E_TOP', value: 'from-child-top' });
    await saveVariables(page);

    // The action picks the child profile in its form.
    await page.goto(`/projects/${projectId}`);
    await page.getByRole('button', { name: `Sửa Print ${suffix}` }).click();
    const form = page.getByRole('dialog', { name: `Sửa action Print ${suffix}` });
    await chooseOption(page, '#action-env-profile', child);
    await form.getByRole('button', { name: 'Lưu action' }).click();
    await expect(form).toBeHidden();
    expect(
      await dataOf<{ profileId: string }>(await api.get(`/api/v1/actions/${actionId}/env-profile`)),
    ).toMatchObject({ profileId: await profileIdByName(child) });

    // The preview already shows the winning layer per key, with the secret masked.
    await page.getByRole('button', { name: `Xem biến môi trường của Print ${suffix}` }).click();
    const preview = page.getByRole('dialog', { name: `Biến môi trường của Print ${suffix}` });
    await expect(preview.getByRole('row').filter({ hasText: 'E2E_LAYER' })).toContainText(
      'from-child',
    );
    await expect(preview.getByRole('row').filter({ hasText: 'E2E_TOP' })).toContainText(
      'from-action',
    );
    await expect(preview.getByRole('row').filter({ hasText: 'E2E_SECRET' })).toContainText('••••');
    await expectNoSecret(page, secret);
    await page.keyboard.press('Escape');
    await expect(preview).toBeHidden();

    // Run it: the real child process sees the values by precedence.
    await page.getByRole('button', { name: `Chạy Print ${suffix}`, exact: true }).click();
    await expect.poll(async () => (await listExecutions(api!, projectId)).length).toBe(1);
    const first = (await listExecutions(api, projectId))[0]!;
    await waitForSuccess(api, first.id);
    const expected = {
      E2E_PLAIN: 'base-plain',
      E2E_LAYER: 'from-child',
      E2E_TOP: 'from-action',
      E2E_PROJECT_ONLY: 'project-only',
      E2E_SECRET: secret,
      E2E_REQUIRED: 'required-ok',
    };
    expect(JSON.parse(await readFile(outFile, 'utf8'))).toEqual(expected);

    // The execution detail shows the snapshot with the secret masked as ***.
    await page.goto(`/executions/${first.id}`);
    await openSnapshot(page);
    await expect(snapshotValue(page, 'E2E_LAYER')).toHaveText('from-child');
    await expect(snapshotValue(page, 'E2E_TOP')).toHaveText('from-action');
    await expect(snapshotValue(page, 'E2E_PLAIN')).toHaveText('base-plain');
    await expect(snapshotValue(page, 'E2E_SECRET')).toHaveText('***');
    await expectNoSecret(page, secret);
    const snapshotBefore = await executionEnvironment(api, first.id);
    expect(snapshotBefore.E2E_SECRET).toBe('***');
    expect(JSON.stringify(snapshotBefore)).not.toContain(secret);

    // Editing the profile afterwards never changes the old execution.
    await page.goto('/environments');
    await openProfile(page, child);
    const layer = page.getByLabel('Giá trị của E2E_LAYER');
    await expect(layer).toHaveValue('from-child');
    await layer.fill('changed-after');
    await saveVariables(page);
    await page.goto(`/executions/${first.id}`);
    await openSnapshot(page);
    await expect(snapshotValue(page, 'E2E_LAYER')).toHaveText('from-child');
    expect(await executionEnvironment(api, first.id)).toEqual(snapshotBefore);

    // ...while a new run picks the edited value up.
    await page.goto(`/projects/${projectId}`);
    await page.getByRole('button', { name: `Chạy Print ${suffix}`, exact: true }).click();
    await expect.poll(async () => (await listExecutions(api!, projectId)).length).toBe(2);
    const second = (await listExecutions(api, projectId)).find((item) => item.id !== first.id)!;
    await waitForSuccess(api, second.id);
    expect(JSON.parse(await readFile(outFile, 'utf8'))).toEqual({
      ...expected,
      E2E_LAYER: 'changed-after',
    });
    expect((await executionEnvironment(api, second.id)).E2E_LAYER).toBe('changed-after');
    expect((await executionEnvironment(api, first.id)).E2E_LAYER).toBe('from-child');
  });

  test('secrets stay out of the DOM, history and default export; reveal needs confirmation and is audited', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    api = await createSession(page);
    const secret = `s3cret-${suffix}-HIDDEN`;
    const name = `e2e-secret-${suffix}`;
    const created = await dataOf<{ id: string }>(
      await api.post('/api/v1/env-profiles', { data: { name } }),
    );
    profileIds.push(created.id);
    await dataOf(
      await api.put(`/api/v1/env-profiles/${created.id}/variables`, {
        data: {
          variables: [
            { key: 'E2E_PLAIN', value: 'plain-value' },
            { key: 'E2E_SECRET', value: secret, secret: true },
          ],
        },
      }),
    );

    await page.goto('/environments');
    await openProfile(page, name);
    const mask = page.getByRole('img', { name: 'Giá trị của E2E_SECRET được che' });
    await expect(mask).toContainText('••••');
    await expect(page.getByLabel('Giá trị của E2E_PLAIN')).toHaveValue('plain-value');
    await expectNoSecret(page, secret);

    // History lists the change with the secret masked.
    const history = page.getByRole('list', { name: 'Lịch sử thay đổi' });
    await expect(history.getByText('Sửa biến').first()).toBeVisible();
    await history.locator('summary').first().click();
    await expect(history).toContainText('E2E_SECRET = •••• (secret)');
    await expect(history).not.toContainText(secret);
    await expectNoSecret(page, secret);

    // The preview tab (profile -> action) keeps it masked too.
    const response = await api.get(`/api/v1/env-profiles/${created.id}/history`);
    expect(await response.text()).not.toContain(secret);

    // Default export (UI download + API) has no secret value.
    await page.getByRole('button', { name: 'Xuất', exact: true }).click();
    const exportDialog = page.getByRole('dialog', { name: `Xuất profile ${name}` });
    await expect(exportDialog).toContainText('không có giá trị secret');
    await expect(
      exportDialog.getByRole('checkbox', { name: /Kèm giá trị secret/ }),
    ).not.toBeChecked();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      exportDialog.getByRole('button', { name: 'Tải tệp xuất' }).click(),
    ]);
    const exported = await readFile((await download.path()) as string, 'utf8');
    expect(exported).not.toContain(secret);
    const parsed = JSON.parse(exported) as {
      includesSecrets: boolean;
      variables: Array<{ key: string; value: string | null; secret: boolean }>;
    };
    expect(parsed.includesSecrets).toBe(false);
    expect(parsed.variables.find((variable) => variable.key === 'E2E_SECRET')).toMatchObject({
      value: null,
      secret: true,
    });
    await exportDialog
      .getByRole('button', { name: /Hủy|Đóng/ })
      .first()
      .click();
    await expect(exportDialog).toBeHidden();
    const apiExport = await api.get(`/api/v1/env-profiles/${created.id}/export`);
    expect(apiExport.ok()).toBe(true);
    expect(await apiExport.text()).not.toContain(secret);
    // Asking for the secrets without the confirmation is refused.
    const refused = await api.get(`/api/v1/env-profiles/${created.id}/export?includeSecrets=true`);
    expect(refused.status()).toBe(412);
    expect(await refused.text()).not.toContain(secret);

    // Reveal: cancelling leaves no trace, confirming shows the value once and writes an audit line.
    const auditCount = async () =>
      (
        await dataOf<unknown[]>(
          await api!.get(`/api/v1/env-profiles/secret-audit?profileId=${created.id}`),
        )
      ).length;
    expect(await auditCount()).toBe(0);
    await page.getByRole('button', { name: 'Hiện giá trị của E2E_SECRET' }).click();
    const dialog = page.getByRole('dialog', { name: 'Xem giá trị của E2E_SECRET?' });
    await expect(dialog).toContainText('ghi vào nhật ký audit');
    await dialog.getByRole('button', { name: 'Hủy' }).click();
    await expect(dialog).toBeHidden();
    expect(await auditCount()).toBe(0);
    await expectNoSecret(page, secret);

    await page.getByRole('button', { name: 'Hiện giá trị của E2E_SECRET' }).click();
    await page.getByRole('button', { name: 'Xem và ghi audit' }).click();
    await expect(page.getByTestId('revealed-value')).toHaveText(secret);
    await expect.poll(auditCount).toBe(1);
    await page.getByRole('button', { name: 'Che lại giá trị của E2E_SECRET' }).click();
    await expect(page.getByTestId('revealed-value')).toHaveCount(0);
    await expectNoSecret(page, secret);

    // The audit line says who/when/which key, never the value.
    const audit = await dataOf<Array<{ key: string; action: string; profileId: string }>>(
      await api.get(`/api/v1/env-profiles/secret-audit?profileId=${created.id}`),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ key: 'E2E_SECRET', action: 'reveal', profileId: created.id });
    expect(JSON.stringify(audit)).not.toContain(secret);
    await page.getByRole('tab', { name: 'Nhật ký secret' }).click();
    const table = page.getByRole('table', { name: 'Nhật ký secret' });
    await expect(table.getByRole('row').filter({ hasText: 'E2E_SECRET' })).toContainText(
      'Xem giá trị',
    );
    await expect(table).not.toContainText(secret);
    await expectNoSecret(page, secret);
  });

  test('a missing required variable refuses the run with a clear message and creates no execution', async ({
    page,
  }) => {
    api = await createSession(page);
    const name = `e2e-need-${suffix}`;
    const outFile = join(directory, 'needed.txt');
    const created = await dataOf<{ id: string }>(
      await api.post('/api/v1/env-profiles', { data: { name } }),
    );
    profileIds.push(created.id);
    await dataOf(
      await api.put(`/api/v1/env-profiles/${created.id}/variables`, {
        data: {
          variables: [
            { key: 'E2E_NEEDED', required: true },
            { key: 'E2E_OTHER', value: 'other' },
          ],
        },
      }),
    );
    const projectId = await createProject(api, `env-required-${suffix}`, directory);
    const actionId = await createAction(
      api,
      projectId,
      `Needs ${suffix}`,
      `require('node:fs').writeFileSync(${JSON.stringify(outFile)}, process.env.E2E_NEEDED ?? 'missing');`,
    );
    await dataOf(
      await api.put(`/api/v1/actions/${actionId}/env-profile`, { data: { profileId: created.id } }),
    );

    await page.goto(`/projects/${projectId}`);
    await page.getByRole('button', { name: `Chạy Needs ${suffix}`, exact: true }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'thiếu biến môi trường bắt buộc' });
    await expect(alert).toContainText('E2E_NEEDED');
    await expect(alert).toContainText('Chưa có execution nào được tạo');
    expect(await listExecutions(api, projectId)).toHaveLength(0);
    // The server agrees with the screen: 422 and still nothing created.
    const direct = await api.post(`/api/v1/actions/${actionId}/run`, { data: {} });
    expect(direct.status()).toBe(422);
    expect(await listExecutions(api, projectId)).toHaveLength(0);

    // The preview names the same variable.
    await page.getByRole('button', { name: `Xem biến môi trường của Needs ${suffix}` }).click();
    const preview = page.getByRole('dialog', { name: `Biến môi trường của Needs ${suffix}` });
    await expect(preview).toContainText('Thiếu 1 biến bắt buộc');
    await expect(preview).toContainText('E2E_NEEDED');
    await page.keyboard.press('Escape');

    // Providing the value makes the same click work.
    await dataOf(
      await api.put(`/api/v1/env-profiles/${created.id}/variables/E2E_NEEDED`, {
        data: { value: 'now-set', required: true },
      }),
    );
    await page.getByRole('button', { name: `Chạy Needs ${suffix}`, exact: true }).click();
    await expect.poll(async () => (await listExecutions(api!, projectId)).length).toBe(1);
    await waitForSuccess(api, (await listExecutions(api, projectId))[0]!.id);
    expect(await readFile(outFile, 'utf8')).toBe('now-set');
  });
});

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

test.describe('git repositories (real server)', () => {
  let root: string;
  let suffix: string;
  let api: Api | null;

  /** Runs real git in the repository, isolated from the developer's own configuration. */
  const git = (...args: string[]): string =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        LC_ALL: 'C',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const write = async (name: string, content: string) => {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  };
  const read = (name: string) => readFile(join(root, name), 'utf8');

  test.beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dwp-e2e-git-'));
    suffix = Math.random().toString(36).slice(2, 8);
    api = null;
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'E2E User');
    git('config', 'user.email', 'e2e@example.com');
    git('config', 'commit.gpgsign', 'false');
    await write('README.md', 'readme v1\n');
    await write('src/app.ts', 'export const answer = 1;\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'chore: initial commit');
  });

  test.afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function registerProject(page: Page, name: string): Promise<string> {
    api = await createSession(page);
    return createProject(api, name, root);
  }

  test('shows the real status and diff, and SC-006: select, stage all, message, commit in 4 interactions', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const name = `git-commit-${suffix}`;
    const projectId = await registerProject(page, name);
    await write('README.md', 'readme v1\nreadme line two\n');
    await write('src/app.ts', 'export const answer = 42;\n');
    await write(`notes-${suffix}.txt`, 'a new file\n');

    // Opening the repository of a project is one interaction (the list entry / deep link).
    await page.goto(`/repositories?project=${projectId}`);
    let interactions = 1;
    await expect(page.locator('.dwp-repobar-name')).toHaveText(name, { timeout: 30_000 });

    // Status is the real one.
    await expect(
      page.getByText('0 đã stage · 2 chưa stage · 1 chưa theo dõi · 0 xung đột'),
    ).toBeVisible();
    await expect(fileRow(page, `notes-${suffix}.txt`)).toBeVisible();

    // The diff is the real one (`+` for added lines, `-` for removed).
    await fileRow(page, 'README.md').click();
    const readmeDiff = page.getByRole('region', { name: 'Diff của README.md' });
    await expect(readmeDiff.locator('.dwp-diff-line.is-add')).toHaveCount(1);
    await expect(readmeDiff.locator('.dwp-diff-line.is-add')).toContainText('readme line two');
    await expect(readmeDiff.locator('.dwp-diff-line.is-del')).toHaveCount(0);
    await fileRow(page, 'src/app.ts').click();
    const appDiff = page.getByRole('region', { name: 'Diff của src/app.ts' });
    await expect(appDiff.locator('.dwp-diff-line.is-add')).toContainText('answer = 42');
    await expect(appDiff.locator('.dwp-diff-line.is-del')).toContainText('answer = 1');

    // SC-006: stage all, type the message, commit.
    await page.getByRole('button', { name: /^Stage tất cả \(3\)/ }).click();
    interactions += 1;
    await expect(
      page.getByText('3 đã stage · 0 chưa stage · 0 chưa theo dõi · 0 xung đột'),
    ).toBeVisible();
    const message = `feat: real commit ${suffix}`;
    await page.getByLabel('Thông điệp commit').fill(message);
    interactions += 1;
    await page.getByRole('button', { name: /^Commit \(3 file\)/ }).click();
    interactions += 1;
    expect(interactions).toBeLessThanOrEqual(4);

    // The banner repeats the server's summary ("Created a commit." from the real backend).
    await expect(
      page
        .locator('.ant-message')
        .getByText(/Created a commit|Đã commit/)
        .first(),
    ).toBeVisible();
    await expect(page.getByText('Working tree sạch: không có thay đổi nào.')).toBeVisible();
    await page.getByRole('tab', { name: 'Lịch sử', exact: true }).click();
    await expect(
      page.getByRole('grid', { name: 'Đồ thị lịch sử commit' }).getByText(message),
    ).toBeVisible();

    // The repository on disk really has the new commit with every change.
    expect(git('log', '--format=%s').trim().split('\n')).toEqual([
      message,
      'chore: initial commit',
    ]);
    expect(git('status', '--porcelain').trim()).toBe('');
    expect(git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort()).toEqual(
      ['README.md', `notes-${suffix}.txt`, 'src/app.ts'].sort(),
    );
  });

  test('discard: the dialog lists the exact file, cancel keeps it, a stale token needs a fresh confirmation', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const name = `git-discard-${suffix}`;
    const projectId = await registerProject(page, name);
    const edited = 'readme v1\nunsaved work\n';
    await write('README.md', edited);
    await write('src/app.ts', 'export const answer = 7;\n');

    const executeRequests: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/git/operations/execute')) {
        executeRequests.push(request.url());
      }
    });

    await page.goto(`/repositories?project=${projectId}`);
    await expect(page.locator('.dwp-repobar-name')).toHaveText(name, { timeout: 30_000 });
    await expect(page.getByText('0 đã stage · 2 chưa stage')).toBeVisible();

    // Open: only the chosen file is listed, the consequence is explicit, nothing ran yet.
    await page.getByRole('button', { name: 'Bỏ thay đổi của README.md', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận: Bỏ thay đổi' });
    await expect(
      dialog.getByRole('list', { name: 'File bị ảnh hưởng' }).getByRole('listitem'),
    ).toHaveText(['README.md']);
    await expect(dialog).toContainText('hết hạn sau');
    await expect(dialog.getByRole('button', { name: 'Hủy, giữ nguyên' })).toBeFocused();
    expect(executeRequests).toHaveLength(0);
    expect(await read('README.md')).toBe(edited);

    // "Hủy, giữ nguyên": the file is untouched on disk.
    await dialog.getByRole('button', { name: 'Hủy, giữ nguyên' }).click();
    await expect(dialog).toBeHidden();
    expect(executeRequests).toHaveLength(0);
    expect(await read('README.md')).toBe(edited);
    await expect(fileRow(page, 'README.md')).toBeVisible();

    // Open again, then something else changes the repository before the user confirms.
    await page.getByRole('button', { name: 'Bỏ thay đổi của README.md', exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('list', { name: 'File bị ảnh hưởng' }).getByRole('listitem'),
    ).toHaveText(['README.md']);
    await write(`late-${suffix}.txt`, 'created behind the dialog\n');
    await dialog.getByRole('button', { name: 'Bỏ thay đổi', exact: true }).click();

    // The server refuses the old token: the description is re-read, nothing is retried by itself.
    await expect(dialog.getByRole('alert').filter({ hasText: 'Mô tả đã thay đổi' })).toBeVisible();
    await expect(dialog).toBeVisible();
    expect(executeRequests).toHaveLength(1);
    await page.waitForTimeout(800);
    expect(executeRequests).toHaveLength(1);
    expect(await read('README.md')).toBe(edited);
    await expect(
      dialog.getByRole('list', { name: 'File bị ảnh hưởng' }).getByRole('listitem'),
    ).toHaveText(['README.md']);

    // A new explicit confirmation with the fresh token discards exactly that file.
    await dialog.getByRole('button', { name: 'Bỏ thay đổi', exact: true }).click();
    await expect.poll(() => executeRequests.length).toBe(2);
    await expect(dialog).toBeHidden();
    expect(await read('README.md')).toBe('readme v1\n');
    expect(await read('src/app.ts')).toBe('export const answer = 7;\n');
    expect(await read(`late-${suffix}.txt`)).toBe('created behind the dialog\n');
    const porcelain = git('status', '--porcelain').trimEnd().split('\n').sort();
    expect(porcelain).toEqual([` M src/app.ts`, `?? late-${suffix}.txt`].sort());
    await expect(fileRow(page, 'README.md')).toHaveCount(0);
    await expect(fileRow(page, 'src/app.ts')).toBeVisible();
  });
});
