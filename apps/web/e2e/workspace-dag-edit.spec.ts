import { expect, test, type Page } from '@playwright/test';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
} from './support';
import {
  DAG_WS,
  dagEditApi,
  emptyGraph,
  node,
  openCanvas,
  openEditor,
  pickMode,
  seedRun,
  smallGraph,
  type DagEditApi,
} from './workspace-dag-support';

// Workspace DAG canvas, edit mode (FB-D4): draw a graph, connect (drag and keys), conditions,
// cycles, properties, settings, undo, save with baseRevision, 409 stale, run lock, axe, 390px.
// Everything runs against the mocked API (`DagEditApi` answers PUT /graph and POST /graph/validate).

const stage = (page: Page) => page.getByTestId('dag-stage');
const named = (page: Page, name: string) =>
  page.locator('.dwp-dag-node').filter({ hasText: name }).first();
const status = (page: Page) => page.getByTestId('dag-edit-status');
const edges = (page: Page) => page.locator('.react-flow__edge');

async function pick(page: Page, testId: string, option: string) {
  await page.getByTestId(testId).click();
  await page.locator('.ant-select-dropdown:visible').getByTitle(option, { exact: true }).click();
}

async function addMember(page: Page, project: string) {
  await pick(page, 'dag-palette-project', project);
  await page.getByTestId('dag-palette-add').click();
  await expect(named(page, project)).toBeVisible();
}

/** Drags from the right handle of one card to the left handle of another with the mouse. */
async function dragEdge(page: Page, from: ReturnType<typeof named>, to: ReturnType<typeof named>) {
  const a = await from.locator('.react-flow__handle.source').boundingBox();
  const b = await to.locator('.react-flow__handle.target').boundingBox();
  if (!a || !b) throw new Error('handles not found');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 20, b.y + b.height / 2, { steps: 6 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
  await page.mouse.up();
}

test.describe('workspace canvas edit mode (mocked API)', () => {
  // The first test also pays for Vite's cold start; the machine may be loaded.
  test.describe.configure({ timeout: 120_000 });

  test('draws a 3-node graph, connects by keys and by drag, blocks a cycle, saves', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = captureRuntimeErrors(page);
    const api = dagEditApi(emptyGraph(['a', 'b', 'c']));
    await openCanvas(page, api, { realtime: true, stage: false });
    // An empty workspace still offers the Edit mode.
    await pickMode(page, 'Sửa');
    await expect(page.getByTestId('dag-edit-toolbar')).toBeVisible({ timeout: 30_000 });
    await expect(status(page)).toHaveText('Chưa có thay đổi');

    await addMember(page, 'svc-a');
    await addMember(page, 'svc-b');
    await addMember(page, 'svc-c');
    await expect(page.locator('.react-flow__node')).toHaveCount(3);
    await expect(status(page)).toHaveAttribute('data-dirty', 'true');

    // Keyboard: C on a, arrow to b, Enter => b depends on a.
    await named(page, 'svc-a').click();
    await stage(page).focus();
    await page.keyboard.press('c');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(edges(page)).toHaveCount(1);
    await expect(page.getByTestId('dag-edge-sentence')).toContainText('svc-b');

    // Mouse: drag from b to c.
    await dragEdge(page, named(page, 'svc-b'), named(page, 'svc-c'));
    await expect(edges(page)).toHaveCount(2);

    // A cycle (a depends on c) is refused instantly, by keys and by drag, and nothing changes.
    await named(page, 'svc-c').click();
    await stage(page).focus();
    await page.keyboard.press('c');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('dag-edit-refusal')).toContainText('vòng');
    await expect(edges(page)).toHaveCount(2);
    await page.keyboard.press('Escape');

    // Save: validate first, then PUT with baseRevision.
    await page.getByTestId('dag-edit-save').click();
    await expect(status(page)).toHaveText('Chưa có thay đổi');
    expect(api.puts).toHaveLength(1);
    const body = api.puts[0]!;
    expect(body.baseRevision).toBe(1);
    expect(body.members).toHaveLength(3);
    expect(body.dependencies).toHaveLength(2);
    expect(body.members.every((m) => typeof m.id === 'string' && m.id.length > 0)).toBe(true);
    expect(api.workspace(DAG_WS).dto.graphRevision).toBe(2);
    const saved = api.workspace(DAG_WS);
    expect(saved.members.map((m) => m.projectId)).toEqual(['p-a', 'p-b', 'p-c']);
    expect(saved.dependencies).toHaveLength(2);

    // The Run mode shows the saved graph.
    await pickMode(page, 'Chạy / Xem');
    await expect(page.locator('.react-flow__node')).toHaveCount(3);
    await expect(page.locator('.react-flow__edge')).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('a cycle cannot be made from the panel or by dragging', async ({ page }) => {
    const api = dagEditApi(smallGraph());
    await openEditor(page, api);
    await node(page, 'db').click();
    await page.getByTestId('dag-node-add-dependency').click();
    // web (a transitive dependent of db) is offered but disabled, with the reason in its name.
    const option = page
      .locator('.ant-select-dropdown:visible')
      .getByTitle(/svc-web.*(vòng)/)
      .first();
    await expect(option).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
    // The inspector narrows the canvas: zoom out so both handles are well inside the viewport.
    await page.getByRole('button', { name: 'Thu nhỏ' }).click();
    // The zoom animates; wait until the handle stops moving before dragging from it.
    const handle = node(page, 'web').locator('.react-flow__handle.source');
    let last = '';
    await expect
      .poll(async () => {
        const now = JSON.stringify(await handle.boundingBox());
        const settled = now === last;
        last = now;
        return settled;
      })
      .toBe(true);
    await dragEdge(page, node(page, 'web'), node(page, 'db'));
    await expect(page.getByTestId('dag-edit-refusal')).toContainText('vòng');
    await expect(edges(page)).toHaveCount(6);
    await expect(status(page)).toHaveText('Chưa có thay đổi');
  });

  test('chooses the condition of an edge and removes edges and nodes; undo and redo', async ({
    page,
  }) => {
    const api = dagEditApi(smallGraph());
    await openEditor(page, api);

    // Edge db -> api: click it, change the condition.
    await page
      .locator('[data-testid="rf__edge-db→api"] .react-flow__edge-interaction')
      .click({ force: true });
    await expect(page.getByTestId('dag-edge-sentence')).toContainText('phụ thuộc');
    await pick(page, 'dag-edge-condition', 'khi thành công');
    await expect(page.locator('.dwp-dag-edge--on_success')).toHaveCount(3);
    await page.getByTestId('dag-edge-remove').click();
    await expect(edges(page)).toHaveCount(5);

    // Delete a node with the key: its edges go with it.
    await node(page, 'alert').click();
    await stage(page).focus();
    await page.keyboard.press('Delete');
    await expect(node(page, 'alert')).toHaveCount(0);
    await expect(edges(page)).toHaveCount(4);

    // Undo twice restores both, redo removes the node again.
    await page.keyboard.press('Control+z');
    await expect(node(page, 'alert')).toBeVisible();
    await page.keyboard.press('Control+z');
    await expect(edges(page)).toHaveCount(6);
    await expect(page.locator('.dwp-dag-edge--on_success')).toHaveCount(3);
    await expect(status(page)).toHaveAttribute('data-dirty', 'true');
    await page.keyboard.press('Control+z');
    await expect(page.locator('.dwp-dag-edge--on_success')).toHaveCount(2);
    await expect(status(page)).toHaveText('Chưa có thay đổi');
    await page.keyboard.press('Control+Shift+z');
    await expect(page.locator('.dwp-dag-edge--on_success')).toHaveCount(3);
  });

  test('edits node properties and workspace settings; saves them all', async ({ page }) => {
    test.setTimeout(90_000);
    const api = dagEditApi(smallGraph());
    await openEditor(page, api);

    await node(page, 'api').click();
    await page.getByTestId('dag-node-label').fill('API gateway');
    await expect(node(page, 'api')).toContainText('API gateway');
    await page.getByTestId('dag-node-timeout').fill('30000');
    await page.getByTestId('dag-node-retry').click();
    await page.getByTestId('dag-node-attempts').fill('3');
    await page.getByTestId('dag-node-enabled').click();
    await expect(node(page, 'api')).toHaveAttribute('data-disabled', 'true');

    await page.getByRole('button', { name: 'Cài đặt workspace' }).click();
    await pick(page, 'dag-settings-concurrency', '4');
    await pick(page, 'dag-settings-policy', 'Dừng nhanh: bỏ phần còn lại');

    await page.getByTestId('dag-edit-save').click();
    await expect(status(page)).toHaveText('Chưa có thay đổi');
    const body = api.puts[0]!;
    expect(body.settings).toEqual({ maxConcurrency: 4, failurePolicy: 'fail_fast' });
    const sent = body.members.find((m) => m.id === 'api')!;
    expect(sent).toMatchObject({
      label: 'API gateway',
      timeoutMs: 30_000,
      retry: { maxAttempts: 3 },
      enabled: false,
    });
    // Untouched nodes are sent in full too (the server keeps only what is listed).
    expect(body.members.find((m) => m.id === 'db')).toMatchObject({
      label: null,
      timeoutMs: null,
      retry: null,
      enabled: true,
    });
    await pickMode(page, 'Chạy / Xem');
    await expect(node(page, 'api')).toContainText('API gateway');
  });

  test('auto layout pins the positions and a moved node is saved', async ({ page }) => {
    const api = dagEditApi(smallGraph());
    await openEditor(page, api);
    await page.getByRole('button', { name: 'Sắp xếp tự động' }).click();
    await expect(status(page)).toHaveAttribute('data-dirty', 'true');
    // Alt+arrow moves the focused node by one step.
    await node(page, 'web').click();
    await stage(page).focus();
    const before = await node(page, 'web').boundingBox();
    await page.keyboard.press('Alt+ArrowDown');
    await expect
      .poll(async () => (await node(page, 'web').boundingBox())?.y)
      .toBeGreaterThan(before!.y);
    await page.getByTestId('dag-edit-save').click();
    await expect(status(page)).toHaveText('Chưa có thay đổi');
    const positions = api.puts[0]!.members.map((m) => m.position);
    expect(positions.every((p) => p !== null && p !== undefined)).toBe(true);
  });

  test('leaving the edit mode with unsaved changes asks first', async ({ page }) => {
    const api = dagEditApi(smallGraph());
    await openEditor(page, api);
    await node(page, 'db').click();
    await page.getByTestId('dag-node-label').fill('DB primary');
    await pickMode(page, 'Chạy / Xem');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Bỏ thay đổi chưa lưu?');
    await dialog.getByRole('button', { name: 'Tiếp tục sửa' }).click();
    await expect(page.getByTestId('dag-edit-toolbar')).toBeVisible();
    await pickMode(page, 'Chạy / Xem');
    await page.getByRole('dialog').getByRole('button', { name: 'Bỏ thay đổi' }).click();
    await expect(page.getByTestId('dag-edit-toolbar')).toHaveCount(0);
    await expect(node(page, 'db')).not.toContainText('DB primary');
    expect(api.puts).toHaveLength(0);
  });

  test('a stale save keeps the draft and offers overwrite or reload', async ({ page }) => {
    test.setTimeout(90_000);
    const api = dagEditApi(smallGraph());
    await openEditor(page, api);
    await node(page, 'db').click();
    await page.getByTestId('dag-node-label').fill('mine');
    api.staleNext = true;
    await page.getByTestId('dag-edit-save').click();
    await expect(page.getByTestId('dag-edit-overwrite')).toBeVisible();
    await expect(page.getByTestId('dag-edit-notices')).toContainText('thay đổi ở nơi khác');
    // The unsaved change is still there.
    await expect(node(page, 'db')).toContainText('mine');
    await expect(status(page)).toHaveAttribute('data-dirty', 'true');

    await page.getByTestId('dag-edit-overwrite').click();
    await expect(status(page)).toHaveText('Chưa có thay đổi');
    expect(api.puts).toHaveLength(2);
    expect(api.puts[1]!.baseRevision).toBe(api.workspace(DAG_WS).dto.graphRevision - 1);
    expect(api.workspace(DAG_WS).members.find((m) => m.id === 'db')?.label).toBe('mine');
  });

  test('a stale save can drop the draft and load the other version', async ({ page }) => {
    const api = dagEditApi(smallGraph());
    await openEditor(page, api);
    await node(page, 'cache').click();
    await page.getByTestId('dag-node-label').fill('mine');
    api.staleNext = true;
    await page.getByTestId('dag-edit-save').click();
    await page.getByTestId('dag-edit-reload').click();
    await expect(status(page)).toHaveText('Chưa có thay đổi');
    await expect(node(page, 'cache')).not.toContainText('mine');
    // The other user's label (set on the first member by the mock) is now what the canvas shows.
    await expect(node(page, 'db')).toContainText('elsewhere');
  });

  test('another save while editing an unchanged draft refreshes it', async ({ page }) => {
    const api = dagEditApi(smallGraph());
    await openEditor(page, api);
    api.saveElsewhere('remote');
    await expect(node(page, 'db')).toContainText('remote', { timeout: 15_000 });
  });

  test('is locked, with the reason, while a run is active', async ({ page }) => {
    const api = dagEditApi(smallGraph());
    seedRun(api);
    await openCanvas(page, api);
    await expect(page.getByRole('radio', { name: 'Sửa' })).toBeDisabled();
    await expect(page.getByTestId('dag-mode-locked')).toContainText('đang chạy');
    await expectNoSeriousAxeViolations(page, 'locked edit switch');
  });

  test('a run that starts while editing keeps the draft but blocks saving', async ({ page }) => {
    test.setTimeout(90_000);
    const api = dagEditApi(smallGraph());
    await openEditor(page, api);
    await node(page, 'db').click();
    await page.getByTestId('dag-node-label').fill('kept');
    seedRun(api);
    api.publish('workspaces', 'workspaces.changed', { id: DAG_WS, change: 'run' });
    await expect(page.getByTestId('dag-edit-notices')).toContainText('đang chạy', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('dag-edit-save')).toBeDisabled();
    await expect(node(page, 'db')).toContainText('kept');
    expect(api.puts).toHaveLength(0);
  });

  test('the server check still works when /validate fails (the save reports it)', async ({
    page,
  }) => {
    const api = dagEditApi(smallGraph());
    api.validateFails = true;
    await openEditor(page, api);
    await node(page, 'db').click();
    await page.getByTestId('dag-node-label').fill('x');
    await page.getByTestId('dag-edit-save').click();
    await expect(page.getByTestId('dag-edit-notices')).toContainText('Không lưu được');
    expect(api.puts).toHaveLength(0);
  });
});

test.describe('workspace canvas edit mode: screens', () => {
  test.describe.configure({ timeout: 120_000 });

  test('is view only below 768px, with the reason; the List tab stays an alternative', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    const api = dagEditApi(smallGraph());
    await openCanvas(page, api);
    await expect(page.getByRole('radio', { name: 'Sửa' })).toBeDisabled();
    await expect(page.getByTestId('dag-mode-locked')).toContainText('768');
    await expectNoHorizontalOverflow(page, 'canvas 390 mode switch');
    await page.getByRole('tab', { name: 'Danh sách' }).click();
    await expect(page.getByRole('button', { name: /Thêm member/ }).first()).toBeVisible();
  });

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`edit mode: ${colorScheme} has no serious axe violations`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.emulateMedia({ colorScheme });
      const api: DagEditApi = dagEditApi(smallGraph());
      await openEditor(page, api);
      await expectNoSeriousAxeViolations(page, `edit ${colorScheme}`);
      await node(page, 'api').click();
      await page.getByTestId('dag-node-retry').click();
      await expect(page.getByTestId('dag-edit-panel')).toBeVisible();
      await expectNoSeriousAxeViolations(page, `edit ${colorScheme} with node panel`);
      await page
        .locator('[data-testid="rf__edge-db→api"] .react-flow__edge-interaction')
        .click({ force: true });
      await expectNoSeriousAxeViolations(page, `edit ${colorScheme} with edge panel`);
      await expectNoHorizontalOverflow(page, `edit ${colorScheme}`);
    });
  }
});
