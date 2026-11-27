import {
  ApiOutlined,
  ApartmentOutlined,
  BranchesOutlined,
  CodeOutlined,
  ControlOutlined,
  DashboardOutlined,
  DesktopOutlined,
  EnvironmentOutlined,
  ProjectOutlined,
  SettingOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ReactNode } from 'react';

export type NavigationRoute = {
  key: string;
  path: string;
  label: string;
  icon: ReactNode;
  shortcut?: string;
};

export const navigationRoutes: NavigationRoute[] = [
  { key: 'overview', path: '/', label: 'Tổng quan', icon: <DashboardOutlined />, shortcut: 'o' },
  {
    key: 'projects',
    path: '/projects',
    label: 'Projects',
    icon: <ProjectOutlined />,
    shortcut: 'p',
  },
  {
    key: 'workspaces',
    path: '/workspaces',
    label: 'Workspaces',
    icon: <ApartmentOutlined />,
    shortcut: 'w',
  },
  {
    key: 'executions',
    path: '/executions',
    label: 'Executions',
    icon: <ThunderboltOutlined />,
    shortcut: 'e',
  },
  {
    key: 'terminals',
    path: '/terminals',
    label: 'Terminals',
    icon: <DesktopOutlined />,
    shortcut: 't',
  },
  { key: 'processes', path: '/processes', label: 'Processes', icon: <ControlOutlined /> },
  { key: 'ports', path: '/ports', label: 'Ports', icon: <ApiOutlined /> },
  {
    key: 'repositories',
    path: '/repositories',
    label: 'Repositories',
    icon: <BranchesOutlined />,
    shortcut: 'r',
  },
  {
    key: 'environments',
    path: '/environments',
    label: 'Environments',
    icon: <EnvironmentOutlined />,
    shortcut: 'n',
  },
  { key: 'workflows', path: '/workflows', label: 'Workflows', icon: <CodeOutlined /> },
  {
    key: 'settings',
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
    };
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
    }
  );
}

export function navigationKeyForPath(pathname: string): string {
  return routeForPath(pathname).key;
}

export function navigateTo(path: string): void {
  if (window.location.pathname === path) return;
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
