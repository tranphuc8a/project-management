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
import type { PageKind } from '../design-system/layout/page-model';

export type NavigationRoute = {
  key: string;
  path: string;
  label: string;
  icon: ReactNode;
  shortcut?: string;
  /**
   * How the route's page behaves in the shell: `flow` reads top to bottom and scrolls inside the
   * page body; `workbench` does not scroll and hands its height to panes. A screen under a `flow`
   * route that is really a workbench (Repository detail) switches with `usePageKind('workbench')`.
   */
  kind: PageKind;
};

export const navigationRoutes: NavigationRoute[] = [
  {
    key: 'overview',
    kind: 'flow',
    path: '/',
    label: 'Tổng quan',
    icon: <DashboardOutlined />,
    shortcut: 'o',
  },
  {
    key: 'projects',
    kind: 'flow',
    path: '/projects',
    label: 'Projects',
    icon: <ProjectOutlined />,
    shortcut: 'p',
  },
  {
    key: 'workspaces',
    kind: 'flow',
    path: '/workspaces',
    label: 'Workspaces',
    icon: <ApartmentOutlined />,
    shortcut: 'w',
  },
  {
    key: 'executions',
    kind: 'flow',
    path: '/executions',
    label: 'Executions',
    icon: <ThunderboltOutlined />,
    shortcut: 'e',
  },
  {
    key: 'terminals',
    kind: 'flow',
    path: '/terminals',
    label: 'Terminals',
    icon: <DesktopOutlined />,
    shortcut: 't',
  },
  {
    key: 'processes',
    kind: 'flow',
    path: '/processes',
    label: 'Processes',
    icon: <ControlOutlined />,
  },
  { key: 'ports', kind: 'flow', path: '/ports', label: 'Ports', icon: <ApiOutlined /> },
  {
    key: 'repositories',
    kind: 'flow',
    path: '/repositories',
    label: 'Repositories',
    icon: <BranchesOutlined />,
    shortcut: 'r',
  },
  {
    key: 'environments',
    kind: 'flow',
    path: '/environments',
    label: 'Environments',
    icon: <EnvironmentOutlined />,
    shortcut: 'n',
  },
  {
    key: 'workflows',
    kind: 'flow',
    path: '/workflows',
    label: 'Workflows',
    icon: <CodeOutlined />,
  },
  {
    key: 'files',
    kind: 'flow',
    path: '/files',
    label: 'Files',
    icon: <FileTextOutlined />,
    shortcut: 'f',
  },
  {
    key: 'notifications',
    kind: 'flow',
    path: '/notifications',
    label: 'Thông báo',
    icon: <BellOutlined />,
    shortcut: 'i',
  },
  {
    key: 'settings',
    kind: 'flow',
    path: '/settings/appearance',
    label: 'Settings',
    icon: <SettingOutlined />,
    shortcut: 's',
  },
];

export function routeForPath(pathname: string): NavigationRoute {
  if (pathname === '/_ds') {
    return {
      key: 'design-system',
      path: '/_ds',
      label: 'Design System',
      icon: <ControlOutlined />,
      kind: 'flow',
    };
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
    route ?? {
      key: 'not-found',
      path: pathname,
      label: 'Không tìm thấy',
      icon: <ControlOutlined />,
      kind: 'flow',
    }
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
