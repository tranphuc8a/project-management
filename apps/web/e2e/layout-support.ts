import type { Page, Route } from '@playwright/test';
import { MockApi, mockProject, type MockProject } from './support';
import { MonitoringFilesBackupApi } from './monitoring-files-backup-support';
import { allProcesses, ProcessPortsApi } from './processes-ports-support';
import { ReposApi } from './repos-support';
import { makeTerminal, TerminalsApi } from './terminals-support';
import { WorkspacesWorkflowsApi } from './workspaces-workflows-support';

// ---------------------------------------------------------------------------
// Layout checks (LR-0/LR-1): one mocked backend that answers every one of the 13 routes, plus the
// measurement used for the baseline and for "no page scroll" (AC-1). The API classes of the
// per-feature specs are reused through a dispatcher keyed by URL, so nothing here duplicates a
// mock and a route that has no data still renders its own empty state.
// ---------------------------------------------------------------------------

export type LayoutRoute = { key: string; path: string };

/** The 13 sidebar entries of `shell/navigation.tsx`, in order. */
export const layoutRoutes: LayoutRoute[] = [
  { key: 'overview', path: '/' },
  { key: 'projects', path: '/projects' },
  { key: 'workspaces', path: '/workspaces' },
  { key: 'executions', path: '/executions' },
  { key: 'terminals', path: '/terminals' },
  { key: 'processes', path: '/processes' },
  { key: 'ports', path: '/ports' },
  { key: 'repositories', path: '/repositories' },
  { key: 'environments', path: '/environments' },
  { key: 'workflows', path: '/workflows' },
  { key: 'files', path: '/files' },
  { key: 'notifications', path: '/notifications' },
  { key: 'settings', path: '/settings/appearance' },
];

const languages = ['TypeScript', 'Python', 'Go', 'Rust'];

/** Enough projects for a long list: the case that used to stretch the whole page. */
export function manyProjects(count: number): MockProject[] {
  return Array.from({ length: count }, (_, index) => {
    const number = String(index + 1).padStart(3, '0');
    return mockProject({
      id: `p-${number}`,
      name: `proj-${number}`,
      language: languages[index % languages.length] ?? null,
      framework: index % 2 === 0 ? 'Express' : null,
      tags: index % 3 === 0 ? ['web', 'frontend'] : ['api'],
      description: `Dịch vụ số ${number}: mô tả đủ dài để thẻ phải cắt dòng thay vì tràn ra ngoài khung.`,
      defaultPort: 3000 + index,
      updatedAt: 1_700_000_000_000 + index * 60_000,
      actions: [
        { id: `a-${number}-build`, category: 'build', name: 'Build' },
        { id: `a-${number}-run`, category: 'run', name: 'Run' },
      ],
    });
  });
}

/** Routes each request to the mock that owns its URL space; everything else is the base mock. */
export class LayoutApi {
  readonly base: MockApi;
  readonly processes: ProcessPortsApi;
  readonly terminals: TerminalsApi;
  readonly workspaces: WorkspacesWorkflowsApi;
  readonly monitoring: MonitoringFilesBackupApi;
  readonly repos: ReposApi;

  constructor(projects: MockProject[] = manyProjects(60)) {
    this.base = new MockApi(structuredClone(projects));
    this.processes = new ProcessPortsApi(structuredClone(projects));
    this.processes.seedProcesses(...allProcesses);
    this.terminals = new TerminalsApi(structuredClone(projects));
    this.terminals.seedTerminal(makeTerminal({ id: 'term-1' }));
    this.workspaces = new WorkspacesWorkflowsApi(structuredClone(projects));
    this.monitoring = new MonitoringFilesBackupApi(structuredClone(projects));
    this.repos = new ReposApi(structuredClone(projects));
  }

  private owner(path: string): MockApi {
    if (/^\/(processes|ports)(\/|$)/.test(path)) return this.processes;
    if (/^\/(terminals|terminal-profiles)(\/|$)/.test(path)) return this.terminals;
    if (/^\/(workspaces|workflows|workflow-runs)(\/|$)/.test(path)) return this.workspaces;
    if (
      /^\/(analytics|notifications|notification-preferences|events|editors|config|profiles)(\/|$)/.test(
        path,
      ) ||
      /^\/projects\/[^/]+\/files(\/|$)/.test(path)
    ) {
      return this.monitoring;
    }
    if (
      path.startsWith('/env-profiles') ||
      path === '/repos' ||
      path.startsWith('/repos/') ||
      /^\/projects\/[^/]+\/(repo|git)(\/|$)/.test(path) ||
      /^\/actions\/[^/]+\/env-(profile|preview)$/.test(path)
    ) {
      return this.repos;
    }
    return this.base;
  }

  async handle(route: Route) {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    return this.owner(path).handle(route);
  }
}

export async function installLayoutMock(page: Page, api: LayoutApi) {
  await page.route('**/api/v1/**', (route) => api.handle(route));
  await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => api.terminals.attachSocket(ws));
}

/** Opens (or closes) the docked bottom panel before the app boots, with its default size. */
export async function presetBottomPanel(page: Page, open: boolean) {
  await page.addInitScript((value) => {
    try {
      window.localStorage.setItem(
        'dwp.bottomPanel.v2',
        JSON.stringify({
          open: value,
          tab: 'output',
          ratio: 0.3,
          maximized: false,
          autoFollow: true,
        }),
      );
    } catch {
      // The app falls back to its defaults when storage is unavailable.
    }
  }, open);
}

export type Box = { height: number; top: number; bottom: number };

export type LayoutMetrics = {
  /** `document.scrollingElement.scrollHeight` / `window.innerHeight`: AC-1 is scrollHeight <= innerHeight. */
  scrollHeight: number;
  innerHeight: number;
  scrollWidth: number;
  innerWidth: number;
  /** The scrollable region that holds the route (`#main-content`). */
  content: (Box & { scrollHeight: number; clientHeight: number }) | null;
  /** The docked bottom panel, when mounted. */
  panel: Box | null;
  /** The xterm host of the first pane (Terminals only). */
  terminalHost: Box | null;
};

/** Reads the geometry the layout rules are about; runs in the page. */
export async function measureLayout(page: Page): Promise<LayoutMetrics> {
  return page.evaluate(() => {
    const box = (element: Element | null) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        height: Math.round(rect.height),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
      };
    };
    const scrolling = document.scrollingElement ?? document.documentElement;
    const main = document.getElementById('main-content');
    const mainBox = box(main);
    return {
      scrollHeight: scrolling.scrollHeight,
      innerHeight: window.innerHeight,
      scrollWidth: scrolling.scrollWidth,
      innerWidth: window.innerWidth,
      content:
        main && mainBox
          ? { ...mainBox, scrollHeight: main.scrollHeight, clientHeight: main.clientHeight }
          : null,
      panel: box(document.querySelector('.dwp-bottom-panel')),
      terminalHost: box(document.querySelector('.dwp-terminal-host')),
    };
  });
}
