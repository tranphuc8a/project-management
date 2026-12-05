// One place that knows how to load each route's code. App lazy-loads through these functions and the
// shell can call them early (hover/focus on a menu entry, browser idle time after the first paint),
// so a click usually finds the chunk already fetched instead of waiting on a skeleton. A dynamic
// `import()` is memoised by the module system: preloading and rendering share one request.

export const loadOverview = () => import('./screens/overview/OverviewScreen');
export const loadProjects = () => import('./screens/projects/ProjectsRoutes');
export const loadWorkspaces = () => import('./screens/workspaces/WorkspacesRoutes');
export const loadExecutions = () => import('./screens/executions/ExecutionsRoutes');
export const loadTerminals = () => import('./screens/terminals/TerminalsRoutes');
export const loadProcesses = () => import('./screens/processes/ProcessesRoutes');
export const loadPorts = () => import('./screens/ports/PortsRoutes');
export const loadRepositories = () => import('./screens/repositories/RepositoriesRoutes');
export const loadEnvironments = () => import('./screens/environments/EnvironmentsRoutes');
export const loadWorkflows = () => import('./screens/workflows/WorkflowsRoutes');
export const loadFiles = () => import('./screens/files/FilesRoutes');
export const loadNotifications = () => import('./screens/notifications/NotificationsScreen');
export const loadSettings = () => import('./screens/settings/SettingsRoutes');

/** Route key (`navigationRoutes[].key`) → loader. */
const ROUTE_LOADERS: Readonly<Record<string, () => Promise<unknown>>> = {
  overview: loadOverview,
  projects: loadProjects,
  workspaces: loadWorkspaces,
  executions: loadExecutions,
  terminals: loadTerminals,
  processes: loadProcesses,
  ports: loadPorts,
  repositories: loadRepositories,
  environments: loadEnvironments,
  workflows: loadWorkflows,
  files: loadFiles,
  notifications: loadNotifications,
  settings: loadSettings,
};

/** Order of the idle warm-up: the screens opened most often first. */
const IDLE_ORDER = [
  'projects',
  'executions',
  'repositories',
  'workspaces',
  'terminals',
  'processes',
  'ports',
  'workflows',
  'environments',
  'files',
  'notifications',
  'settings',
  'overview',
] as const;

const requested = new Set<string>();

/** Starts loading a route's chunk (once); a failure is forgotten so the real navigation retries. */
export function preloadRoute(key: string): Promise<void> {
  const load = ROUTE_LOADERS[key];
  if (!load || requested.has(key)) return Promise.resolve();
  requested.add(key);
  return load().then(
    () => undefined,
    () => {
      requested.delete(key);
    },
  );
}

type IdleScheduler = (callback: () => void) => () => void;

function browserIdle(callback: () => void): () => void {
  const idle = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    }
  ).requestIdleCallback;
  if (idle) {
    const handle = idle.call(window, callback, { timeout: 3000 });
    return () => window.cancelIdleCallback?.(handle);
  }
  const handle = window.setTimeout(callback, 800);
  return () => window.clearTimeout(handle);
}

/**
 * Warms every route chunk one at a time (each after the previous has arrived) while the browser is idle, so the first visit to any screen
 * costs no download. Returns a cancel function. Skipped on data-saver connections.
 */
export function preloadRoutesWhenIdle(schedule: IdleScheduler = browserIdle): () => void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return () => undefined;
  let cancelled = false;
  let cancelPending: (() => void) | null = null;
  let index = 0;
  const step = () => {
    if (cancelled) return;
    const key = IDLE_ORDER[index];
    index += 1;
    if (key === undefined) return;
    // The next chunk starts only after this one has arrived: at most one warm-up request is in flight,
    // so a click (or the dev server compiling a screen on demand) never queues behind a pile of them.
    void preloadRoute(key).then(() => {
      if (!cancelled) cancelPending = schedule(step);
    });
  };
  cancelPending = schedule(step);
  return () => {
    cancelled = true;
    cancelPending?.();
  };
}
