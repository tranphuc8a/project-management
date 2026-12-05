import {
  ApiOutlined,
  ApartmentOutlined,
  BellOutlined,
  BranchesOutlined,
  CodeOutlined,
  ControlOutlined,
  DashboardOutlined,
  DesktopOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  ProjectOutlined,
  SettingOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ReactNode } from 'react';
import { translate, type PlainKey } from '../i18n';
import type { PageKind } from '../design-system/layout/page-model';

export type NavigationRoute = {
  key: string;
  path: string;
  /** Dictionary key of the label (`nav.*`); the menu, palette and page title share it. */
  labelKey: PlainKey;
  /** The label in the language in effect when it is read. */
  readonly label: string;
  icon: ReactNode;
  shortcut?: string;
  /**
   * How the route's page behaves in the shell: `flow` reads top to bottom and scrolls inside the
   * page body; `workbench` does not scroll and hands its height to panes. A screen under a `flow`
   * route that is really a workbench (Repository detail) switches with `usePageKind('workbench')`.
   */
  kind: PageKind;
};

type RouteSpec = Omit<NavigationRoute, 'label'>;

/** Adds the translated `label` (a getter, so it follows the language at read time). */
function navRoute(spec: RouteSpec): NavigationRoute {
  return Object.defineProperty({ ...spec }, 'label', {
    enumerable: true,
    get: () => translate(spec.labelKey),
  }) as NavigationRoute;
}

export const navigationRoutes: NavigationRoute[] = [
  navRoute({
    key: 'overview',
    kind: 'flow',
    path: '/',
    labelKey: 'nav.overview',
    icon: <DashboardOutlined />,
    shortcut: 'o',
  }),
  navRoute({
    key: 'projects',
    kind: 'flow',
    path: '/projects',
    labelKey: 'nav.projects',
    icon: <ProjectOutlined />,
    shortcut: 'p',
  }),
  navRoute({
    key: 'workspaces',
    kind: 'flow',
    path: '/workspaces',
    labelKey: 'nav.workspaces',
    icon: <ApartmentOutlined />,
    shortcut: 'w',
  }),
  navRoute({
    key: 'executions',
    kind: 'flow',
    path: '/executions',
    labelKey: 'nav.executions',
    icon: <ThunderboltOutlined />,
    shortcut: 'e',
  }),
  navRoute({
    key: 'terminals',
    kind: 'flow',
    path: '/terminals',
    labelKey: 'nav.terminals',
    icon: <DesktopOutlined />,
    shortcut: 't',
  }),
  navRoute({
    key: 'processes',
    kind: 'flow',
    path: '/processes',
    labelKey: 'nav.processes',
    icon: <ControlOutlined />,
  }),
  navRoute({
    key: 'ports',
    kind: 'flow',
    path: '/ports',
    labelKey: 'nav.ports',
    icon: <ApiOutlined />,
  }),
  navRoute({
    key: 'repositories',
    kind: 'flow',
    path: '/repositories',
    labelKey: 'nav.repositories',
    icon: <BranchesOutlined />,
    shortcut: 'r',
  }),
  navRoute({
    key: 'environments',
    kind: 'flow',
    path: '/environments',
    labelKey: 'nav.environments',
    icon: <EnvironmentOutlined />,
    shortcut: 'n',
  }),
  navRoute({
    key: 'workflows',
    kind: 'flow',
    path: '/workflows',
    labelKey: 'nav.workflows',
    icon: <CodeOutlined />,
  }),
  navRoute({
    key: 'files',
    kind: 'flow',
    path: '/files',
    labelKey: 'nav.files',
    icon: <FileTextOutlined />,
    shortcut: 'f',
  }),
  navRoute({
    key: 'notifications',
    kind: 'flow',
    path: '/notifications',
    labelKey: 'nav.notifications',
    icon: <BellOutlined />,
    shortcut: 'i',
  }),
  navRoute({
    key: 'settings',
    kind: 'flow',
    path: '/settings/appearance',
    labelKey: 'nav.settings',
    icon: <SettingOutlined />,
    shortcut: 's',
  }),
];

export function routeForPath(pathname: string): NavigationRoute {
  if (pathname === '/_ds') {
    return navRoute({
      key: 'design-system',
      path: '/_ds',
      labelKey: 'nav.designSystem',
      icon: <ControlOutlined />,
      kind: 'flow',
    });
  }
  // Every settings tab (/settings/profiles…) belongs to the Settings entry.
  if (pathname === '/settings' || pathname.startsWith('/settings/')) {
    return navigationRoutes.find((item) => item.key === 'settings') as NavigationRoute;
  }
  // Workflow runs live under their own prefix but belong to the Workflows entry.
  if (pathname === '/workflow-runs' || pathname.startsWith('/workflow-runs/')) {
    return navigationRoutes.find((item) => item.key === 'workflows') as NavigationRoute;
  }
  const route = [...navigationRoutes]
    .sort((left, right) => right.path.length - left.path.length)
    .find((item) =>
      item.path === '/'
        ? pathname === '/'
        : pathname === item.path || pathname.startsWith(`${item.path}/`),
    );
  return (
    route ??
    navRoute({
      key: 'not-found',
      path: pathname,
      labelKey: 'nav.notFound',
      icon: <ControlOutlined />,
      kind: 'flow',
    })
  );
}

export function navigationKeyForPath(pathname: string): string {
  return routeForPath(pathname).key;
}

// --- Navigation guard -----------------------------------------------------------------------
// A screen with unsaved work registers a guard; every in-app navigation (menu, bell, command
// palette, `g x` chords, links) and the browser Back/Forward buttons ask it first.

export type NavigationGuard = () => boolean | Promise<boolean>;

let activeGuard: NavigationGuard | null = null;
let currentHref =
  typeof window === 'undefined' ? '/' : window.location.pathname + window.location.search;
let internalNavigation = false;

/** Registers the guard of the visible screen; returns the function that removes it. */
export function registerNavigationGuard(guard: NavigationGuard): () => void {
  activeGuard = guard;
  return () => {
    if (activeGuard === guard) activeGuard = null;
  };
}

/** Call after `history.replaceState` so Back-guarding restores the current URL, not a stale one. */
export function noteLocationReplaced(): void {
  currentHref = window.location.pathname + window.location.search;
}

function go(path: string): void {
  window.history.pushState({}, '', path);
  currentHref = window.location.pathname + window.location.search;
  internalNavigation = true;
  try {
    window.dispatchEvent(new PopStateEvent('popstate'));
  } finally {
    internalNavigation = false;
  }
}

if (typeof window !== 'undefined') {
  // Registered when this module loads, i.e. before App's own popstate listener, so the URL is
  // already restored when App reads it while the guard is being asked.
  window.addEventListener('popstate', () => {
    if (internalNavigation) return;
    const target = window.location.pathname + window.location.search;
    const guard = activeGuard;
    if (!guard || target === currentHref) {
      currentHref = target;
      return;
    }
    window.history.pushState({}, '', currentHref);
    void Promise.resolve(guard()).then((allowed) => {
      if (allowed) go(target);
    });
  });
}

export function navigateTo(path: string): void {
  if (window.location.pathname === path) return;
  const guard = activeGuard;
  if (!guard) {
    go(path);
    return;
  }
  void Promise.resolve(guard()).then((allowed) => {
    if (allowed) go(path);
  });
}
