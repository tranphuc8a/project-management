import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getDashboard,
  getExecutionSummary,
  getMetricSeries,
  sampleMetrics,
} from '../../src/api/analytics';
import {
  createBackup,
  exportConfig,
  getBackup,
  previewRestore,
  restoreConfig,
  validateSnapshot,
} from '../../src/api/backup';
import {
  listDirectory,
  openInEditor,
  readFile,
  requestOutsideAccess,
  restoreFileBackup,
  searchFiles,
  writeFile,
} from '../../src/api/files';
import {
  deleteProjectPreference,
  getUnreadCount,
  markNotificationsRead,
  reportBrowserDelivery,
  updateProjectPreference,
} from '../../src/api/notifications';
import { activateProfile, checkEditors, createEditorConfig } from '../../src/api/profiles';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function stub(response: Response | (() => Response) = json(200, { data: {} })) {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(() =>
      Promise.resolve(typeof response === 'function' ? response() : response.clone()),
    );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const call = (fetchMock: ReturnType<typeof stub>, index = 0) => ({
  url: String(fetchMock.mock.calls[index]?.[0]),
  init: fetchMock.mock.calls[index]?.[1],
});

describe('analytics api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('builds dashboard, series and execution summary requests', async () => {
    const fetchMock = stub(json(200, { data: { ok: true } }));
    await getDashboard(30);
    await getDashboard();
    await getMetricSeries({ kind: 'system.cpu_percent', maxPoints: 60 });
    await getExecutionSummary('exec/1');
    await sampleMetrics();
    expect(call(fetchMock, 0).url).toBe('/api/v1/analytics/dashboard?recentMinutes=30');
    expect(call(fetchMock, 1).url).toBe('/api/v1/analytics/dashboard');
    expect(call(fetchMock, 2).url).toBe(
      '/api/v1/analytics/metrics/series?kind=system.cpu_percent&maxPoints=60',
    );
    expect(call(fetchMock, 3).url).toBe('/api/v1/analytics/executions/exec%2F1');
    expect(call(fetchMock, 4)).toMatchObject({
      url: '/api/v1/analytics/metrics/sample',
      init: { method: 'POST' },
    });
  });
});

describe('notifications api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the unread count, marks read and reports browser delivery', async () => {
    const fetchMock = stub(json(200, { data: { unread: 3, changed: 1 } }));
    await expect(getUnreadCount()).resolves.toMatchObject({ unread: 3 });
    await getUnreadCount('p 1');
    await markNotificationsRead({ ids: ['a', 'b'] });
    await markNotificationsRead({ all: true, projectId: 'p1' });
    await reportBrowserDelivery('n/1', { permission: 'denied' });
    expect(call(fetchMock, 0).url).toBe('/api/v1/notifications/unread-count');
    expect(call(fetchMock, 1).url).toBe('/api/v1/notifications/unread-count?projectId=p+1');
    expect(call(fetchMock, 2)).toMatchObject({ url: '/api/v1/notifications/read' });
    expect(JSON.parse(call(fetchMock, 2).init?.body as string)).toEqual({ ids: ['a', 'b'] });
    expect(JSON.parse(call(fetchMock, 3).init?.body as string)).toEqual({
      all: true,
      projectId: 'p1',
    });
    expect(call(fetchMock, 4).url).toBe('/api/v1/notifications/n%2F1/browser-delivery');
    expect(JSON.parse(call(fetchMock, 4).init?.body as string)).toEqual({ permission: 'denied' });
  });

  it('project preferences use PUT and DELETE on the project path', async () => {
    const fetchMock = stub(json(200, { data: {} }));
    await updateProjectPreference('p1', { browser: true });
    await deleteProjectPreference('p1');
    expect(call(fetchMock, 0)).toMatchObject({
      url: '/api/v1/notification-preferences/p1',
      init: { method: 'PUT' },
    });
    expect(call(fetchMock, 1).init?.method).toBe('DELETE');
  });
});

describe('files api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('browses, reads and searches with project-relative query params', async () => {
    const fetchMock = stub(json(200, { data: {} }));
    await listDirectory('p1');
    await listDirectory('p1', 'src/app');
    await readFile('p1', 'src/a b.ts');
    await searchFiles('p1', {
      query: 'TODO',
      mode: 'content',
      path: 'src',
      includeIgnored: false,
      caseSensitive: true,
      maxResults: 100,
    });
    expect(call(fetchMock, 0).url).toBe('/api/v1/projects/p1/files');
    expect(call(fetchMock, 1).url).toBe('/api/v1/projects/p1/files?path=src%2Fapp');
    expect(call(fetchMock, 2).url).toBe('/api/v1/projects/p1/files/content?path=src%2Fa+b.ts');
    // search is a GET with `true`/`false` flags (not a POST body)
    expect(call(fetchMock, 3).url).toBe(
      '/api/v1/projects/p1/files/search?query=TODO&mode=content&path=src&includeIgnored=false&caseSensitive=true&maxResults=100',
    );
    expect(call(fetchMock, 3).init?.method).toBeUndefined();
  });

  it('writes with the etag the edit started from (null only for new files)', async () => {
    const fetchMock = stub(json(200, { data: {} }));
    await writeFile('p1', { path: 'a.ts', content: 'x', etag: 'e1' });
    await writeFile('p1', { path: 'new.ts', content: 'y', etag: null });
    expect(call(fetchMock, 0)).toMatchObject({
      url: '/api/v1/projects/p1/files/content',
      init: { method: 'PUT' },
    });
    expect(JSON.parse(call(fetchMock, 0).init?.body as string)).toEqual({
      path: 'a.ts',
      content: 'x',
      etag: 'e1',
    });
    expect(JSON.parse(call(fetchMock, 1).init?.body as string).etag).toBeNull();
  });

  it('restores a backup, grants outside access with confirm:true and opens in the editor', async () => {
    const fetchMock = stub(json(200, { data: {} }));
    await restoreFileBackup('p1', { path: 'a.ts', backupId: '1700000000000', etag: 'e1' });
    await requestOutsideAccess('p1', '/home/u/notes.txt');
    await openInEditor('p1', { path: '/home/u/notes.txt', editorId: 'ed', outsideToken: 't' });
    expect(call(fetchMock, 0).url).toBe('/api/v1/projects/p1/files/backups/restore');
    expect(call(fetchMock, 1).url).toBe('/api/v1/projects/p1/files/outside-access');
    expect(JSON.parse(call(fetchMock, 1).init?.body as string)).toEqual({
      path: '/home/u/notes.txt',
      confirm: true,
    });
    expect(JSON.parse(call(fetchMock, 2).init?.body as string)).toEqual({
      path: '/home/u/notes.txt',
      editorId: 'ed',
      outsideToken: 't',
    });
  });
});

describe('backup api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('export never includes secrets unless asked, and then always with confirm', async () => {
    const fetchMock = stub(json(200, { data: {} }));
    await exportConfig();
    await exportConfig({ includeSecrets: false });
    await exportConfig({ includeSecrets: true });
    expect(call(fetchMock, 0).url).toBe('/api/v1/config/export?includeSecrets=false');
    expect(call(fetchMock, 1).url).toBe('/api/v1/config/export?includeSecrets=false');
    expect(call(fetchMock, 2).url).toBe('/api/v1/config/export?includeSecrets=true&confirm=true');
  });

  it('validate and preview send { snapshot }; restore sends { snapshot, token, acknowledgeActiveRuns? }', async () => {
    const fetchMock = stub(json(200, { data: {} }));
    const snapshot = { format: 'dwp-config-snapshot' };
    await validateSnapshot(snapshot);
    await previewRestore(snapshot);
    await restoreConfig({ snapshot, token: 't1' });
    await restoreConfig({ snapshot, token: 't2', acknowledgeActiveRuns: true });
    expect(call(fetchMock, 0).url).toBe('/api/v1/config/validate');
    expect(JSON.parse(call(fetchMock, 0).init?.body as string)).toEqual({ snapshot });
    expect(call(fetchMock, 1).url).toBe('/api/v1/config/restore/preview');
    expect(JSON.parse(call(fetchMock, 2).init?.body as string)).toEqual({ snapshot, token: 't1' });
    expect(JSON.parse(call(fetchMock, 3).init?.body as string)).toEqual({
      snapshot,
      token: 't2',
      acknowledgeActiveRuns: true,
    });
  });

  it('creates and reads backups by name', async () => {
    const fetchMock = stub(json(201, { data: {} }));
    await createBackup();
    await getBackup('pre-restore-2026.json');
    expect(call(fetchMock, 0)).toMatchObject({
      url: '/api/v1/config/backups',
      init: { method: 'POST' },
    });
    expect(call(fetchMock, 1).url).toBe('/api/v1/config/backups/pre-restore-2026.json');
  });
});

describe('profiles api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('activates a profile and checks one or all editors', async () => {
    const fetchMock = stub(json(200, { data: {} }));
    await activateProfile('prof 1');
    await checkEditors();
    await checkEditors('ed-1');
    await createEditorConfig({ name: 'Code', executable: 'code', argsTemplate: ['{file}'] });
    expect(call(fetchMock, 0)).toMatchObject({
      url: '/api/v1/profiles/prof%201/activate',
      init: { method: 'POST' },
    });
    expect(JSON.parse(call(fetchMock, 1).init?.body as string)).toEqual({});
    expect(JSON.parse(call(fetchMock, 2).init?.body as string)).toEqual({ editorId: 'ed-1' });
    expect(call(fetchMock, 3).url).toBe('/api/v1/editors/config');
  });
});
