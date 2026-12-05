import { beforeEach, describe, expect, it, vi } from 'vitest';

// Every screen module is replaced by an empty one whose factory records that it was loaded.
const loaded = vi.hoisted(() => [] as string[]);
const SCREENS: Record<string, string> = {
  overview: '../../src/screens/overview/OverviewScreen',
  projects: '../../src/screens/projects/ProjectsRoutes',
  workspaces: '../../src/screens/workspaces/WorkspacesRoutes',
  executions: '../../src/screens/executions/ExecutionsRoutes',
  terminals: '../../src/screens/terminals/TerminalsRoutes',
  processes: '../../src/screens/processes/ProcessesRoutes',
  ports: '../../src/screens/ports/PortsRoutes',
  repositories: '../../src/screens/repositories/RepositoriesRoutes',
  environments: '../../src/screens/environments/EnvironmentsRoutes',
  workflows: '../../src/screens/workflows/WorkflowsRoutes',
  files: '../../src/screens/files/FilesRoutes',
  notifications: '../../src/screens/notifications/NotificationsScreen',
  settings: '../../src/screens/settings/SettingsRoutes',
};

type Loaders = typeof import('../../src/route-loaders');
let loaders: Loaders;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  // A fresh module registry: mocked screens (and the request memory) start unloaded each test.
  vi.resetModules();
  loaded.length = 0;
  for (const [key, path] of Object.entries(SCREENS)) {
    vi.doMock(path, () => {
      loaded.push(key);
      return {};
    });
  }
  loaders = await import('../../src/route-loaders');
});

describe('preloadRoute', () => {
  it('loads a screen once however many times it is asked', async () => {
    loaders.preloadRoute('ports');
    loaders.preloadRoute('ports');
    await flush();
    loaders.preloadRoute('ports');
    await flush();
    expect(loaded.filter((name) => name === 'ports')).toHaveLength(1);
  });

  it('ignores a key that is not a screen', async () => {
    loaders.preloadRoute('design-system');
    loaders.preloadRoute('not-found');
    await flush();
    expect(loaded).toEqual([]);
  });
});

describe('preloadRoutesWhenIdle', () => {
  it('warms every screen, one per idle slot, the most used first', async () => {
    const queue: Array<() => void> = [];
    loaders.preloadRoutesWhenIdle((callback) => {
      queue.push(callback);
      return () => undefined;
    });
    expect(loaded).toEqual([]); // nothing until the browser is idle
    let slots = 0;
    while (queue.length > 0) {
      queue.shift()?.();
      slots += 1;
      await flush();
    }
    expect(loaded).toHaveLength(13);
    expect(new Set(loaded).size).toBe(13);
    expect(loaded[0]).toBe('projects');
    expect(slots).toBe(14); // 13 screens + the final empty slot that ends the chain
  });

  it('asks for the next idle slot only after the current chunk has arrived', async () => {
    const queue: Array<() => void> = [];
    loaders.preloadRoutesWhenIdle((callback) => {
      queue.push(callback);
      return () => undefined;
    });
    queue.shift()?.();
    expect(queue).toHaveLength(0); // the import has not settled yet: one warm-up in flight at most
    await flush();
    expect(queue).toHaveLength(1);
  });

  it('stops warming once cancelled', async () => {
    const queue: Array<() => void> = [];
    const cancel = loaders.preloadRoutesWhenIdle((callback) => {
      queue.push(callback);
      return () => undefined;
    });
    queue.shift()?.();
    await flush();
    cancel();
    queue.shift()?.();
    await flush();
    expect(loaded).toEqual(['projects']);
  });
});
