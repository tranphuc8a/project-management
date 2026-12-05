import { expect, test, type Page } from '@playwright/test';
import {
  alpha,
  beta,
  captureRuntimeErrors,
  expectNoHorizontalOverflow,
  expectNoSeriousAxeViolations,
  installMock,
  makeExecution,
  mockProject,
  MockApi,
} from './support';
import {
  allProcesses,
  makeListener,
  makeProcess,
  ProcessPortsApi,
} from './processes-ports-support';
import {
  installWorkspaceMock,
  makeWorkflow,
  WorkspacesWorkflowsApi,
} from './workspaces-workflows-support';
import {
  installMonitoringMock,
  makeNotification,
  MonitoringFilesBackupApi,
} from './monitoring-files-backup-support';
import { ReposApi } from './repos-support';
import { expectCleanCards } from './card-geometry-support';
import { setSize } from './list-support';

// ---------------------------------------------------------------------------
// FB-E: no overlapping text in the cards of any list. A title next to a value of thousands of
// characters (VS Code's command line as the owner of a port) must keep its own room, the long value
// must end in an ellipsis, and the cards of one row stay equally tall. Mocked API; the check
// measures real boxes (card-geometry-support.ts), not class names.
// ---------------------------------------------------------------------------

const READY = { timeout: 30_000 };
const SIZES = ['small', 'normal', 'large', 'huge'] as const;
const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 768, height: 900 },
  { width: 390, height: 844 },
] as const;
const SCHEMES = ['dark', 'light'] as const;

/** One word of 3000 characters would be the worst case for a text that cannot wrap. */
const LONG_COMMAND = `Code ${Array.from({ length: 56 }, (_, i) => `--standard-schemes=vscode-webview,vscode-file,vscode-resource-${i}`).join(' ')}`;
const LONG_NAME = `an-extremely-long-name-without-a-break-${'x'.repeat(260)}`;
const LONG_WORDS = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');

test.describe.configure({ timeout: 480_000 });

async function openCards(page: Page, path: string, size: (typeof SIZES)[number], anchor: string) {
  await page.goto(`${path}${path.includes('?') ? '&' : '?'}view=grid&size=${size}`);
  // A screen that keeps its view out of the URL (Notifications) opens as a table: pick the grid.
  const grid = page.getByRole('button', { name: 'Lưới' });
  await expect(grid.or(page.locator(anchor).first()).first()).toBeVisible(READY);
  if ((await page.locator('.dwp-lv-card').count()) === 0 && (await grid.isVisible())) {
    await grid.click();
    await setSize(page, size);
  }
  await expect(page.locator(anchor).first()).toBeVisible(READY);
}

async function settle(page: Page) {
  // Fonts and the first refetch can move boxes once; measure after the layout has stopped.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.waitForTimeout(250);
}

// ----- Ports: the screen of the feedback, the whole matrix ------------------------------------

/** 27 ports as in the report: most owned by one editor with a huge command line. */
function portsApi() {
  const api = new ProcessPortsApi([structuredClone(alpha), structuredClone(beta)]);
  const editor = makeProcess({
    pid: 9100,
    name: 'Code',
    command: LONG_COMMAND,
    args: [],
    user: 'dev',
  });
  const spaced = makeProcess({
    pid: 9101,
    name: 'node',
    command: '/usr/bin/node',
    args: ['/srv/very/long/path/to/some/server-script.js', '--port=1'],
  });
  api.seedProcesses(...allProcesses, editor, spaced);
  const listeners = [
    makeListener(23677, editor),
    makeListener(38604, allProcesses[3] ?? null),
    makeListener(39995, editor),
    makeListener(41000, spaced),
    makeListener(41001, null, { pid: 77 }),
    ...Array.from({ length: 22 }, (_, i) => makeListener(42000 + i, i % 3 === 0 ? spaced : editor)),
  ];
  api.seedListeners(...listeners);
  return api;
}

for (const scheme of SCHEMES) {
  for (const viewport of VIEWPORTS) {
    test(`Ports cards: no overlapping text, 4 sizes (${scheme}, ${viewport.width}px)`, async ({
      page,
    }) => {
      const errors = captureRuntimeErrors(page);
      await page.emulateMedia({ colorScheme: scheme });
      await installMock(page, portsApi());
      await page.setViewportSize(viewport);
      for (const size of SIZES) {
        await openCards(page, '/ports', size, '.dwp-lv-card');
        await settle(page);
        await expectCleanCards(page, `ports/${size}/${scheme}/${viewport.width}`, 20);
        await expectNoHorizontalOverflow(page, `ports/${size}/${scheme}/${viewport.width}`);
      }
      await expectNoSeriousAxeViolations(page, `ports cards ${scheme} ${viewport.width}`);
      expect(errors).toEqual([]);
    });
  }
}

test('Ports cards: the port keeps its room, the owner is one line, the full command is on hover', async ({
  page,
}) => {
  await installMock(page, portsApi());
  await page.setViewportSize(VIEWPORTS[0]);
  await openCards(page, '/ports', 'normal', '.dwp-lv-card');
  await settle(page);
  const card = page.locator('.dwp-lv-card').first();
  const port = card.locator('[data-field="port"]');
  const owner = card.locator('[data-field="process"] .dwp-trunc');
  const portBox = (await port.boundingBox())!;
  const ownerBox = (await owner.boundingBox())!;
  // The number is on one line (about one text line high) and ends before the owner begins.
  expect(portBox.height).toBeLessThan(30);
  expect(portBox.x + portBox.width).toBeLessThanOrEqual(ownerBox.x + 1);
  // The owner is one line ending in an ellipsis.
  expect(ownerBox.height).toBeLessThan(30);
  await expect(owner).toHaveAttribute('data-truncated', 'true');
  // Hover shows the whole command line.
  await expect(async () => {
    await page.mouse.move(5, 5);
    await owner.hover();
    await expect(page.locator('.dwp-trunc-tip .dwp-trunc-tip-text')).toBeVisible({ timeout: 2500 });
  }).toPass({ timeout: 20_000 });
  expect(
    ((await page.locator('.dwp-trunc-tip .dwp-trunc-tip-text').textContent()) ?? '').length,
  ).toBeGreaterThan(2500);
  // Keyboard: focus does the same.
  await page.mouse.move(5, 5);
  await owner.focus();
  await expect(page.locator('.dwp-trunc-tip .dwp-trunc-tip-text')).toBeVisible();
});

// ----- The other screens with cards: long values in the title line -----------------------------

type Screen = {
  name: string;
  path: string;
  anchor?: string;
  install: (page: Page) => Promise<void>;
};

const longProject = mockProject({
  id: 'p-long',
  name: LONG_NAME,
  path: `/work/${LONG_NAME}`,
  description: LONG_WORDS,
  tags: ['a-tag-that-is-quite-long-indeed', 'second-tag'],
  language: 'TypeScript',
  framework: 'React',
});

const screens: Screen[] = [
  {
    name: 'Projects',
    path: '/projects',
    install: async (page) => {
      await installMock(
        page,
        new MockApi([longProject, structuredClone(alpha), structuredClone(beta)]),
      );
    },
  },
  {
    name: 'Executions',
    path: '/executions',
    install: async (page) => {
      const api = new MockApi([longProject, structuredClone(alpha)]);
      api.executions.set(
        'e-long',
        makeExecution({
          id: 'e-long',
          projectId: 'p-long',
          actionName: LONG_NAME,
          state: 'failed',
          exitCode: 1,
          endedAt: 1_700_000_900_000,
          durationMs: 400_000,
        }),
      );
      api.executions.set(
        'e-short',
        makeExecution({
          id: 'e-short',
          actionName: 'Run',
          state: 'succeeded',
          exitCode: 0,
          endedAt: 1_700_000_900_000,
          durationMs: 4000,
        }),
      );
      await installMock(page, api);
    },
  },
  {
    name: 'Processes',
    path: '/processes',
    install: async (page) => {
      const api = new ProcessPortsApi([structuredClone(alpha), structuredClone(beta)]);
      api.seedProcesses(
        ...allProcesses,
        makeProcess({
          pid: 9100,
          name: LONG_NAME,
          command: LONG_COMMAND,
          args: [],
          user: 'a-very-long-user-name-that-needs-room',
        }),
        makeProcess({
          pid: 9101,
          name: 'node',
          command: '/usr/bin/node',
          args: [`/srv/${LONG_NAME}/server.js`],
          status: 'running',
        }),
      );
      await installMock(page, api);
    },
  },
  {
    name: 'Workspaces',
    path: '/workspaces',
    install: async (page) => {
      const api = new WorkspacesWorkflowsApi([structuredClone(alpha), structuredClone(beta)]);
      api.seedDiamond('ws-long', LONG_NAME);
      api.seedDiamond('ws-short', 'short');
      const dto = api.workspaces.get('ws-long')!.dto;
      dto.description = LONG_WORDS;
      await installWorkspaceMock(page, api);
    },
  },
  {
    name: 'Workflows',
    path: '/workflows',
    install: async (page) => {
      const api = new WorkspacesWorkflowsApi([structuredClone(alpha), structuredClone(beta)]);
      api.seedWorkflow(
        makeWorkflow({ id: 'w-long', name: LONG_NAME, description: LONG_WORDS }),
        makeWorkflow({ id: 'w-short', name: 'build', description: 'short' }),
      );
      await installWorkspaceMock(page, api);
    },
  },
  {
    name: 'Repositories',
    path: '/repositories',
    install: async (page) => {
      const api = new ReposApi([structuredClone(alpha)]);
      api.addRepo({
        id: 'r-long',
        name: LONG_NAME,
        path: `/home/dev/${LONG_NAME}`,
        description: LONG_WORDS,
        tags: ['long-tag-name-here', 'other'],
      });
      api.addRepo({ id: 'r-short', name: 'tiny', path: '/home/dev/tiny' });
      await installMock(page, api);
    },
  },
  {
    name: 'Notifications',
    path: '/notifications',
    install: async (page) => {
      const api = new MonitoringFilesBackupApi();
      api.notifications = [
        makeNotification({ id: 'n-long', title: LONG_NAME, body: LONG_WORDS, severity: 'error' }),
        makeNotification({ id: 'n-short', title: 'Xong', body: 'ok' }),
      ];
      await installMonitoringMock(page, api);
    },
  },
];

for (const screen of screens) {
  test(`${screen.name} cards: long title and values never overlap (4 sizes)`, async ({ page }) => {
    const errors = captureRuntimeErrors(page);
    await screen.install(page);
    // The Ports matrix above is exhaustive; here the two extremes: wide + dark, narrow + light.
    for (const [scheme, viewport] of [
      ['dark', VIEWPORTS[0]],
      ['light', VIEWPORTS[2]],
    ] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(viewport);
      for (const size of SIZES) {
        await openCards(page, screen.path, size, screen.anchor ?? '.dwp-lv-card, .dwp-lv-row');
        await settle(page);
        await expectCleanCards(page, `${screen.name}/${size}/${scheme}/${viewport.width}`);
        await expectNoHorizontalOverflow(
          page,
          `${screen.name}/${size}/${scheme}/${viewport.width}`,
        );
      }
      await expectNoSeriousAxeViolations(page, `${screen.name} cards ${scheme} ${viewport.width}`);
    }
    expect(errors).toEqual([]);
  });
}
