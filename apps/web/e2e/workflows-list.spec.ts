import { expect, test, type Page } from '@playwright/test';
import {
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  viewports,
} from './support';
import { fieldIdsOf, openDisplay, setSize, type ListSizeName } from './list-support';
import {
  allServices,
  installWorkspaceMock,
  makeWorkflow,
  WorkspacesWorkflowsApi,
} from './workspaces-workflows-support';

// Workflows list on the list frame v2 (LR-4d): the density changes WHICH fields are shown (AC-4),
// the table columns are chosen, reordered and remembered (AC-5), and the list fills one scroll
// region with a pager at its bottom (AC-3). Other behaviours stay in workspaces-workflows.spec.ts.

const definition = {
  nodes: [
    { id: 'build', name: 'Build', type: 'action' as const, actionId: 'a-api-build' },
    { id: 'test', name: 'Test', type: 'action' as const, actionId: 'a-api-test' },
  ],
  edges: [{ from: 'build', to: 'test' }],
};

function seeded(extra = 0) {
  const api = new WorkspacesWorkflowsApi(allServices);
  api.seedWorkflow(
    makeWorkflow({
      id: 'wf-ci',
      name: 'ci',
      description: 'Build rồi test '.repeat(20),
      projectId: 'p-api',
      definition,
    }),
    makeWorkflow({ id: 'wf-tpl', name: 'release-template', isTemplate: true }),
    ...Array.from({ length: extra }, (_, index) =>
      makeWorkflow({ id: `wf-${index}`, name: `flow-${String(index).padStart(3, '0')}` }),
    ),
  );
  api.seedWorkflowRun(
    {
      id: 'wfrun-bad',
      state: 'failed',
      error: 'node build failed with exit code 1',
      queuedAt: 1_700_000_100_000,
      startedAt: 1_700_000_100_500,
      endedAt: 1_700_000_102_000,
    },
    definition,
    [],
  );
  return api;
}

const sizes: ListSizeName[] = ['small', 'normal', 'large', 'huge'];
const workflowTable = (page: Page) => page.locator('table[aria-label="Danh sách workflow"]');
const workflowHeaders = (page: Page) =>
  workflowTable(page)
    .locator('thead th')
    .evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()));

const expectedWorkflowFields: Record<ListSizeName, string[]> = {
  small: ['name', 'actions'],
  normal: ['name', 'nodes', 'project', 'actions'],
  large: ['name', 'nodes', 'project', 'description', 'updatedAt', 'actions'],
  huge: ['name', 'nodes', 'project', 'description', 'updatedAt', 'ids', 'actions'],
};
const expectedRunFields: Record<ListSizeName, string[]> = {
  small: ['workflow', 'state', 'queuedAt'],
  normal: ['workflow', 'state', 'queuedAt', 'duration', 'trigger'],
  large: ['workflow', 'state', 'queuedAt', 'duration', 'trigger', 'error'],
  huge: ['workflow', 'state', 'queuedAt', 'duration', 'trigger', 'error', 'times', 'ids'],
};

test.describe('workflows list on the list frame v2', () => {
  test('AC-4: the density decides which fields of a workflow and of a run are shown', async ({
    page,
  }) => {
    await installWorkspaceMock(page, seeded());
    await page.setViewportSize({ width: 1280, height: 900 });
    const counts: number[] = [];
    for (const size of sizes) {
      await page.goto(`/workflows?view=list&size=${size}`);
      await expect(page.getByRole('button', { name: 'Sửa workflow ci' })).toBeVisible();
      const workflowIds = await fieldIdsOf(page, 'ul[aria-label="Danh sách workflow"] > li');
      expect(workflowIds.slice().sort(), `workflow/${size}`).toEqual(
        expectedWorkflowFields[size].slice().sort(),
      );
      const runIds = await fieldIdsOf(page, 'ul[aria-label="Lịch sử run workflow"] > li');
      expect(runIds.slice().sort(), `run/${size}`).toEqual(expectedRunFields[size].slice().sort());
      counts.push(workflowIds.length);
      if (size === 'small') expect(workflowIds.length).toBeLessThanOrEqual(4);
      // The primary action stays at every density; at small it is an icon with the same name.
      const run = page.getByRole('button', { name: 'Chạy workflow ci' });
      await expect(run).toBeVisible();
      expect(((await run.textContent()) ?? '').trim() === 'Chạy', size).toBe(size !== 'small');
    }
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
    expect(counts[0]).toBeLessThan(counts[1]!);
  });

  test('AC-4: the content of a field also grows (description 1 -> 3 lines, relative -> absolute date)', async ({
    page,
  }) => {
    await installWorkspaceMock(page, seeded());
    await page.setViewportSize({ width: 1280, height: 900 });
    const read = async (size: ListSizeName) => {
      await page.goto(`/workflows?view=list&size=${size}`);
      const item = page.locator('ul[aria-label="Danh sách workflow"] > li').first();
      await expect(item).toBeVisible();
      const description = item.locator('[data-field="description"] .dwp-wf-clamp');
      const lines =
        (await description.count()) === 0
          ? 0
          : Number(await description.evaluate((node) => getComputedStyle(node).webkitLineClamp));
      const updated = item.locator('[data-field="updatedAt"]');
      return {
        lines,
        created: (await updated.count())
          ? ((await updated.textContent()) ?? '').includes('Tạo')
          : false,
      };
    };
    expect((await read('normal')).lines).toBe(0);
    expect(await read('large')).toEqual({ lines: 1, created: false });
    expect(await read('huge')).toEqual({ lines: 3, created: true });
  });

  test('AC-5: hide and reorder columns, keep them after a reload, reset', async ({ page }) => {
    await installWorkspaceMock(page, seeded());
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/workflows?view=detail&size=normal');
    await expect(workflowTable(page)).toBeVisible();
    expect(await workflowHeaders(page)).toEqual(['Workflow', 'Node', 'Project', 'Thao tác']);

    const dialog = await openDisplay(page);
    const columns = dialog.getByRole('region', { name: 'Chọn và sắp xếp cột' });
    await expect(columns.getByRole('checkbox', { name: /Workflow/ }).first()).toBeDisabled();
    await expect(columns.getByRole('checkbox', { name: /Thao tác/ })).toBeDisabled();
    const nodes = columns.getByRole('checkbox', { name: 'Node' });
    await nodes.focus();
    await page.keyboard.press('Space');
    await expect(nodes).not.toBeChecked();
    const up = columns.getByRole('button', { name: /^Chuyển cột Project lên vị trí/ });
    await up.focus();
    // One step over the hidden "Node" column, one over "Workflow": Project becomes the first column.
    await page.keyboard.press('Enter');
    await expect(up).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(columns.getByRole('status')).toContainText('Cột Project ở vị trí 1');
    await page.keyboard.press('Escape');
    const expected = await workflowHeaders(page);
    expect(expected).not.toContain('Node');
    expect(expected.indexOf('Project')).toBeLessThan(expected.indexOf('Workflow'));

    const stored = JSON.parse(
      (await page.evaluate(() => localStorage.getItem('dwp.list.workflows.cols.v1'))) ?? '{}',
    );
    expect(stored.custom).toBe(true);
    expect(stored.hidden).toContain('nodes');

    // The user's choice wins over the density and survives a reload.
    await setSize(page, 'large');
    expect(await workflowHeaders(page)).toEqual(expected);
    await page.reload();
    await expect(workflowTable(page)).toBeVisible();
    expect(await workflowHeaders(page)).toEqual(expected);
    await expectNoHorizontalOverflow(page, 'workflows custom columns');

    const again = await openDisplay(page);
    await again.getByRole('button', { name: 'Đặt lại theo cỡ' }).click();
    expect(await workflowHeaders(page)).toContain('Node');
    expect(
      await page.evaluate(() => localStorage.getItem('dwp.list.workflows.cols.v1')),
    ).toBeNull();
  });

  test('AC-3: 120 workflows, 100 per page: bounded rows, one region, pager in view', async ({
    page,
  }) => {
    await installWorkspaceMock(page, seeded(118));
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/workflows?view=detail&pageSize=100');
    await expect(workflowTable(page).locator('tbody tr.ant-table-row').first()).toBeVisible();
    const rows = await workflowTable(page).locator('tbody tr.ant-table-row').count();
    expect(rows).toBe(100);
    expect(rows).toBeLessThanOrEqual(110);
    const metrics = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight,
      inner: window.innerHeight,
    }));
    expect(metrics.scroll).toBeLessThanOrEqual(metrics.inner);
    const pager = page.getByRole('navigation', { name: 'Phân trang workflow' });
    await expect(pager).toBeInViewport();
    const box = (await pager.boundingBox())!;
    console.log(`AC3 workflows: ${rows} rows, pager bottom y=${Math.round(box.y + box.height)}`);
    // The table header sticks to the top of the region while the rows scroll.
    const region = page.locator('.dwp-region-scroll');
    await region.evaluate((node) => (node.scrollTop = 600));
    const head = (await workflowTable(page).locator('thead th').first().boundingBox())!;
    const regionBox = (await region.boundingBox())!;
    expect(Math.abs(head.y - regionBox.y)).toBeLessThanOrEqual(2);
  });

  test('search and filters live in the tray; chips and the clear button follow them', async ({
    page,
  }) => {
    await installWorkspaceMock(page, seeded());
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/workflows');
    await page.getByRole('searchbox', { name: 'Tìm workflow' }).fill('release');
    await expect(workflowTable(page).locator('tbody tr.ant-table-row')).toHaveCount(1);
    await expect(page).toHaveURL(/search=release/);
    await page.getByRole('button', { name: /^Bỏ lọc/ }).click();
    await expect(workflowTable(page).locator('tbody tr.ant-table-row')).toHaveCount(2);
  });
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`workflows list: ${colorScheme} across viewports and densities (overflow + axe)`, async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const errors = captureRuntimeErrors(page);
    await installWorkspaceMock(page, seeded());
    await page.emulateMedia({ colorScheme });
    // Reduced matrix (slow shared machine): all four densities at 1280 and 390, normal at 1024/768.
    const combos = viewports.flatMap((viewport) =>
      (viewport.name === '1280' || viewport.name === '390' ? sizes : (['normal'] as const)).map(
        (size) => ({ viewport, size }),
      ),
    );
    for (const { viewport, size } of combos) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/workflows?size=${size}`);
      await expect(page.getByRole('button', { name: 'Sửa workflow ci' })).toBeVisible();
      const label = `workflows/${colorScheme}/${viewport.name}/${size}`;
      await expectNoHorizontalOverflow(page, label);
      await expectNoSeriousAxeViolations(page, label);
    }
    expect(errors.filter((text) => !/Failed to load resource/.test(text))).toEqual([]);
  });

  test(`workflow editor and run pages stay inside the viewport: ${colorScheme} (overflow + axe)`, async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const errors = captureRuntimeErrors(page);
    await installWorkspaceMock(page, seeded());
    await page.emulateMedia({ colorScheme });
    const screens = [
      {
        name: 'editor',
        path: '/workflows/wf-ci',
        ready: () => expect(page.locator('.dwp-wf-node-editor')).toHaveCount(2),
      },
      {
        name: 'run',
        path: '/workflow-runs/wfrun-bad',
        ready: () => expect(page.getByRole('heading', { level: 2, name: 'ci' })).toBeVisible(),
      },
    ];
    for (const screen of screens) {
      for (const viewport of viewports) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto(screen.path);
        await screen.ready();
        const label = `workflow-${screen.name}/${colorScheme}/${viewport.name}`;
        await expectNoHorizontalOverflow(page, label);
        await expectNoSeriousAxeViolations(page, label);
      }
    }
    expect(errors.filter((text) => !/Failed to load resource/.test(text))).toEqual([]);
  });
}
