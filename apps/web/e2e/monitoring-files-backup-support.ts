import type { Page, Route, WebSocketRoute } from '@playwright/test';
import type {
  AlertDto,
  AppProfileDto,
  BackupFileDto,
  ConfigSnapshotDto,
  DashboardSummaryDto,
  EditorConfigDto,
  ExecutionSummaryDto,
  ExternalEditorInfoDto,
  FileBackupDto,
  MetricPointDto,
  MetricsSeriesDto,
  NotificationDto,
  NotificationPreferenceDto,
  ValidationReportDto,
} from '@dwp/contracts';
import { MockApi, mockProject, type MockProject } from './support';

// ---------------------------------------------------------------------------------------------
// Mocked monitoring / notifications / files / backup / profiles API
// (docs/18-monitoring-files-backup-contract.md). It mirrors the rules the UI depends on: honest
// unavailable metrics, the first error line of failed executions, etag conflicts (409), blocked
// paths, binary/oversized files, read-only `.git`, one-time outside access, editors that cannot run
// (409, never replaced), export without secrets by default, restore tokens (412), active runs
// (409) and a restore that fails halfway (500 with the previous configuration intact).
// ---------------------------------------------------------------------------------------------

export const SECRET_VALUE = 'topsecret-value-never-exported';

type Envelope = { v: 1; seq: number; ts: number; topic: string; type: string; data: unknown };

export const files = {
  alpha: mockProject({
    id: 'p-alpha',
    name: 'alpha-web',
    actions: [{ id: 'a-alpha-run', category: 'run', name: 'Run' }],
  }),
  beta: mockProject({ id: 'p-beta', name: 'beta-api' }),
} satisfies Record<string, MockProject>;

type MockFile = { content: string; mtimeMs: number; etag: string };

export function series(
  kind: string,
  values: number[],
  endTs = 1_700_000_600_000,
): MetricsSeriesDto {
  const points: MetricPointDto[] = values.map((value, index) => ({
    ts: endTs - (values.length - 1 - index) * 30_000,
    value,
  }));
  return {
    kind,
    points,
    from: points[0]?.ts ?? null,
    to: points[points.length - 1]?.ts ?? null,
    downsampled: false,
    samples: points.length,
    latest: points[points.length - 1] ?? null,
  };
}

export function emptyDashboard(overrides: Partial<DashboardSummaryDto> = {}): DashboardSummaryDto {
  return {
    generatedAt: 1_700_000_600_000,
    system: {
      cpu: { available: true, value: 34.5, ts: 1_700_000_600_000 },
      memory: { available: true, value: 61.2, ts: 1_700_000_600_000 },
      disk: { available: true, value: 48, ts: 1_700_000_600_000 },
      platform: 'linux x64',
      uptimeSeconds: 93_600,
    },
    projects: { total: 2, archived: 0 },
    executions: {
      running: 1,
      queued: 0,
      recentFailed: 0,
      recentWindowMs: 3_600_000,
      recentFailures: [],
    },
    processes: {
      status: 'live',
      asOf: 1_700_000_600_000,
      reason: null,
      managed: 2,
      orphan: 0,
      lost: 0,
    },
    ports: { status: 'live', asOf: 1_700_000_600_000, reason: null, listening: 4, conflicts: [] },
    workspaces: { total: 1, active: 1, items: [] },
    notifications: { unread: 0 },
    alerts: [],
    ...overrides,
  };
}

export function makeNotification(
  overrides: Partial<NotificationDto> & { id: string },
): NotificationDto {
  return {
    severity: 'info',
    type: 'workflow.run_succeeded',
    title: 'Workflow hoàn tất',
    body: '',
    projectId: null,
    executionId: null,
    workspaceId: null,
    data: {},
    notified: true,
    createdAt: 1_700_000_500_000,
    readAt: null,
    read: false,
    deliveredVia: 'in-app',
    browserDelivery: { requested: false, permission: null, delivered: false },
    ...overrides,
  };
}

const defaultPreference = (projectId: string | null): NotificationPreferenceDto => ({
  projectId,
  enabled: true,
  minSeverity: 'info',
  browser: false,
  updatedAt: null,
  source: 'default',
});

export class MonitoringFilesBackupApi extends MockApi {
  // --- Analytics -----------------------------------------------------------------------------
  dashboard: DashboardSummaryDto = emptyDashboard();
  dashboardFailures = 0;
  dashboardLatencyMs = 0;
  seriesByKind = new Map<string, MetricsSeriesDto>();
  summaries = new Map<string, ExecutionSummaryDto>();
  sampleUnavailable: { kind: string; reason: string }[] = [];

  // --- Notifications -------------------------------------------------------------------------
  notifications: NotificationDto[] = [];
  globalPreference = defaultPreference(null);
  overrides = new Map<string, NotificationPreferenceDto>();
  browserReports: Array<{ id: string; permission: string; shown?: boolean }> = [];
  notificationsFail = false;

  // --- Files ---------------------------------------------------------------------------------
  private readonly tree = new Map<string, Map<string, MockFile>>();
  private readonly backupsByFile = new Map<string, Array<FileBackupDto & { content: string }>>();
  editors: ExternalEditorInfoDto[] = [
    { id: 'ed-code', name: 'Code', available: true, unavailableReason: null },
    { id: 'ed-ghost', name: 'Ghost', available: false, unavailableReason: 'executable_not_found' },
  ];
  openedInEditor: Array<{ editorId: string; path: string; line?: number }> = [];
  private outsideTokens = new Map<string, { path: string; used: boolean }>();
  private fileCounter = 0;
  filesLatencyMs = 0;

  // --- Config backup -------------------------------------------------------------------------
  activeRuns = { executions: 0, workflowRuns: 0 };
  restoreFailsMidway = false;
  tokenExpired = false;
  backupFiles: BackupFileDto[] = [
    {
      name: 'backup-2026-01-01T00-00-00Z.json',
      kind: 'backup',
      sizeBytes: 2048,
      createdAt: 1_700_000_100_000,
    },
  ];
  restored: unknown[] = [];
  exportCalls: string[] = [];
  private tokens = new Map<string, string>();
  private tokenCounter = 0;

  // --- Profiles / editor configs -------------------------------------------------------------
  profiles: AppProfileDto[] = [];
  editorConfigs: EditorConfigDto[] = [
    {
      id: 'ed-code',
      name: 'Code',
      executable: 'code',
      argsTemplate: ['--goto', '{file}:{line}'],
      available: true,
      unavailableReason: null,
      availableCheckedAt: 1_700_000_300_000,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'ed-ghost',
      name: 'Ghost',
      executable: '/opt/ghost/bin/ghost',
      argsTemplate: ['{file}'],
      available: false,
      unavailableReason: 'executable_not_found',
      availableCheckedAt: 1_700_000_300_000,
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  constructor(projects: MockProject[] = [files.alpha, files.beta]) {
    super(projects);
  }

  // --- Seeding helpers -----------------------------------------------------------------------

  seedFile(projectId: string, path: string, content: string) {
    const project = this.tree.get(projectId) ?? new Map<string, MockFile>();
    this.tree.set(projectId, project);
    project.set(path, this.stamp(content));
  }

  readSeeded(projectId: string, path: string): string | undefined {
    return this.tree.get(projectId)?.get(path)?.content;
  }

  /** Simulates another tool changing the file on disk after the user opened it. */
  touchFile(projectId: string, path: string, content: string) {
    this.seedFile(projectId, path, content);
  }

  removeFile(projectId: string, path: string) {
    this.tree.get(projectId)?.delete(path);
  }

  backupsOf(projectId: string, path: string) {
    return this.backupsByFile.get(`${projectId}:${path}`) ?? [];
  }

  seedBackup(projectId: string, path: string, content: string, createdAt: number) {
    const key = `${projectId}:${path}`;
    const list = this.backupsByFile.get(key) ?? [];
    list.unshift({
      id: String(createdAt),
      path,
      createdAt,
      size: content.length,
      etag: `bk-${createdAt}`,
      reason: 'write',
      content,
    });
    this.backupsByFile.set(key, list);
  }

  seedFirstError(execution: {
    id: string;
    projectId: string;
    actionName: string;
    state: 'failed' | 'timed_out';
    seq: number;
    text: string;
  }) {
    this.summaries.set(execution.id, {
      id: execution.id,
      projectId: execution.projectId,
      actionName: execution.actionName,
      state: execution.state,
      exitCode: 1,
      endedAt: 1_700_000_550_000,
      durationMs: 4200,
      actionId: 'a-alpha-run',
      startedAt: 1_700_000_545_800,
      queuedAt: 1_700_000_545_000,
      firstError: {
        executionId: execution.id,
        seq: execution.seq,
        stream: 'stderr',
        text: execution.text,
      },
    });
  }

  addNotification(notification: NotificationDto) {
    this.notifications.unshift(notification);
  }

  private stamp(content: string): MockFile {
    this.fileCounter += 1;
    return {
      content,
      mtimeMs: 1_700_000_000_000 + this.fileCounter * 1000,
      etag: `etag-${this.fileCounter}`,
    };
  }

  private unread(projectId?: string | null) {
    return this.notifications.filter((n) => !n.read && (!projectId || n.projectId === projectId))
      .length;
  }

  // --- Realtime ------------------------------------------------------------------------------

  private readonly sockets: Array<{ ws: WebSocketRoute; topics: Set<string> }> = [];
  private readonly seqs = new Map<string, number>();

  attachSocket(ws: WebSocketRoute) {
    const entry = { ws, topics: new Set<string>() };
    this.sockets.push(entry);
    ws.send(
      JSON.stringify({
        v: 1,
        seq: 1,
        ts: Date.now(),
        topic: 'system',
        type: 'server.hello',
        data: { bootId: 'boot-e2e' },
      }),
    );
    ws.onMessage((raw) => {
      try {
        const message = JSON.parse(String(raw)) as { type?: string; topic?: string };
        if ((message.type === 'subscribe' || message.type === 'resume') && message.topic) {
          entry.topics.add(message.topic);
        } else if (message.type === 'unsubscribe' && message.topic) {
          entry.topics.delete(message.topic);
        }
      } catch {
        // ignore
      }
    });
  }

  isSubscribed(topic: string) {
    return this.sockets.some((entry) => entry.topics.has(topic));
  }

  publish(topic: string, type: string, data: unknown) {
    const seq = (this.seqs.get(topic) ?? 0) + 1;
    this.seqs.set(topic, seq);
    const envelope: Envelope = { v: 1, seq, ts: Date.now(), topic, type, data };
    for (const entry of this.sockets) {
      if (entry.topics.has(topic)) entry.ws.send(JSON.stringify(envelope));
    }
  }

  /** A new notification arrives: stored, counted and pushed over the socket. */
  pushNotification(notification: NotificationDto) {
    this.addNotification(notification);
    this.publish('notifications', 'notification.created', {
      notification,
      unread: this.unread(),
    });
  }

  // --- HTTP ----------------------------------------------------------------------------------

  override async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    const owned =
      /^\/(analytics|notifications|notification-preferences|events|editors|config|profiles)(\/|$)/.test(
        path,
      ) || /^\/projects\/[^/]+\/files(\/|$)/.test(path);
    if (!owned) return super.handle(route);

    const method = request.method();
    const body = request.postData() ? (JSON.parse(request.postData() as string) as unknown) : null;
    this.requests.push({ method, path, search: url.search, body });
    const json = (status: number, payload: unknown, headers?: Record<string, string>) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        ...(headers ? { headers } : {}),
        body: JSON.stringify(payload),
      });
    const data = (payload: unknown, status = 200) => json(status, { data: payload });
    const error = (status: number, code: string, message: string, details?: unknown) =>
      json(status, { error: { code, message, details, requestId: 'req-mock' } });
    const query = url.searchParams;
    const send = { json, data, error, noContent: () => route.fulfill({ status: 204 }) };

    if (path.startsWith('/analytics')) return this.handleAnalytics(method, path, query, send);
    if (/^\/(notifications|notification-preferences|events)/.test(path)) {
      if (this.notificationsFail) {
        return error(500, 'INTERNAL_ERROR', 'Máy chủ gặp lỗi khi đọc thông báo.');
      }
      return this.handleNotifications(method, path, query, body, send);
    }
    if (path.startsWith('/projects/')) {
      if (this.filesLatencyMs > 0) await new Promise((r) => setTimeout(r, this.filesLatencyMs));
      return this.handleFiles(method, path, query, body, send);
    }
    if (path.startsWith('/config')) return this.handleConfig(method, path, query, body, send);
    return this.handleProfiles(method, path, body, send);
  }

  private async handleAnalytics(method: string, path: string, query: URLSearchParams, send: Send) {
    if (method === 'GET' && path === '/analytics/dashboard') {
      if (this.dashboardLatencyMs > 0)
        await new Promise((r) => setTimeout(r, this.dashboardLatencyMs));
      if (this.dashboardFailures > 0) {
        this.dashboardFailures -= 1;
        return send.error(500, 'INTERNAL_ERROR', 'Máy chủ không đọc được tổng quan.');
      }
      return send.data({
        ...this.dashboard,
        notifications: { unread: this.unread() },
      });
    }
    if (method === 'GET' && path === '/analytics/metrics/series') {
      const kind = query.get('kind') ?? 'system.cpu_percent';
      return send.data(
        this.seriesByKind.get(kind) ?? {
          kind,
          points: [],
          from: null,
          to: null,
          downsampled: false,
          samples: 0,
          latest: null,
        },
      );
    }
    if (method === 'POST' && path === '/analytics/metrics/sample') {
      return send.data({ ts: Date.now(), stored: 3, unavailable: this.sampleUnavailable });
    }
    const execution = path.match(/^\/analytics\/executions\/([^/]+)$/);
    if (method === 'GET' && execution) {
      const summary = this.summaries.get(decodeURIComponent(execution[1] as string));
      if (!summary) {
        return send.error(404, 'NOT_FOUND', 'The execution was not found.', {
          errorCode: 'EXECUTION_NOT_FOUND',
        });
      }
      return send.data(summary);
    }
    return send.error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }

  private effectivePreference(projectId: string): NotificationPreferenceDto {
    const own = this.overrides.get(projectId);
    if (own) return own;
    return {
      ...this.globalPreference,
      projectId,
      source: this.globalPreference.updatedAt ? 'global' : 'default',
    };
  }

  private handleNotifications(
    method: string,
    path: string,
    query: URLSearchParams,
    body: unknown,
    send: Send,
  ) {
    if (method === 'GET' && path === '/notifications') {
      const severity = query.get('severity');
      const unreadOnly = query.get('unreadOnly') === 'true';
      const projectId = query.get('projectId');
      const limit = Number(query.get('limit') ?? 50);
      const offset = Number(query.get('cursor') ?? 0);
      const matching = this.notifications
        .filter((n) => !severity || n.severity === severity)
        .filter((n) => !unreadOnly || !n.read)
        .filter((n) => !projectId || n.projectId === projectId);
      const items = matching.slice(offset, offset + limit);
      return send.data({
        items,
        nextCursor: offset + limit < matching.length ? String(offset + limit) : null,
        unread: this.unread(projectId),
      });
    }
    if (method === 'GET' && path === '/notifications/unread-count') {
      return send.data({ unread: this.unread(query.get('projectId')) });
    }
    if (method === 'POST' && path === '/notifications/read') {
      const request = body as { ids?: string[]; all?: boolean; projectId?: string };
      let changed = 0;
      for (const n of this.notifications) {
        const hit = request.all
          ? !request.projectId || n.projectId === request.projectId
          : (request.ids ?? []).includes(n.id);
        if (hit && !n.read) {
          n.read = true;
          n.readAt = Date.now();
          changed += 1;
        }
      }
      if (changed > 0) {
        this.publish('notifications', 'notifications.changed', {
          unread: this.unread(),
          ids: request.ids ?? [],
        });
      }
      return send.data({ changed, unread: this.unread() });
    }
    if (method === 'GET' && path === '/notifications/browser-config') {
      return send.data({
        requested: this.globalPreference.browser,
        preference: this.globalPreference,
      });
    }
    const delivery = path.match(/^\/notifications\/([^/]+)\/browser-delivery$/);
    if (method === 'POST' && delivery) {
      const id = decodeURIComponent(delivery[1] as string);
      const report = body as { permission: string; shown?: boolean };
      this.browserReports.push({
        id,
        permission: report.permission,
        ...(report.shown !== undefined ? { shown: report.shown } : {}),
      });
      const notification = this.notifications.find((n) => n.id === id);
      if (!notification) {
        return send.error(404, 'NOT_FOUND', 'Notification not found.', {
          errorCode: 'NOTIFICATION_NOT_FOUND',
        });
      }
      notification.browserDelivery = {
        requested: notification.browserDelivery.requested,
        permission: report.permission as 'granted' | 'denied' | 'default' | 'unsupported',
        delivered: report.permission === 'granted' && report.shown !== false,
      };
      if (notification.browserDelivery.delivered) notification.deliveredVia = 'browser';
      return send.data(notification);
    }
    if (method === 'GET' && path === '/notification-preferences') {
      return send.data({ global: this.globalPreference, overrides: [...this.overrides.values()] });
    }
    if (method === 'PUT' && path === '/notification-preferences') {
      this.globalPreference = {
        ...this.globalPreference,
        ...(body as object),
        updatedAt: Date.now(),
        source: 'global',
      };
      return send.data(this.globalPreference);
    }
    const project = path.match(/^\/notification-preferences\/([^/]+)$/);
    if (project) {
      const projectId = decodeURIComponent(project[1] as string);
      if (!this.projects.some((p) => p.id === projectId)) {
        return send.error(404, 'NOT_FOUND', 'Project not found.', {
          errorCode: 'PROJECT_NOT_FOUND',
        });
      }
      if (method === 'GET') return send.data(this.effectivePreference(projectId));
      if (method === 'PUT') {
        const next: NotificationPreferenceDto = {
          ...this.effectivePreference(projectId),
          ...(body as object),
          projectId,
          updatedAt: Date.now(),
          source: 'project',
        };
        this.overrides.set(projectId, next);
        return send.data(next);
      }
      if (method === 'DELETE') {
        this.overrides.delete(projectId);
        return send.data(this.effectivePreference(projectId));
      }
    }
    return send.error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }

  // --- Files -----------------------------------------------------------------------------------

  private handleFiles(
    method: string,
    path: string,
    query: URLSearchParams,
    body: unknown,
    send: Send,
  ) {
    const match = path.match(/^\/projects\/([^/]+)\/files(\/.*)?$/);
    const projectId = decodeURIComponent(match?.[1] as string);
    const sub = match?.[2] ?? '';
    const project = this.projects.find((p) => p.id === projectId);
    if (!project) return send.error(404, 'NOT_FOUND', 'The project was not found.');
    const tree = this.tree.get(projectId) ?? new Map<string, MockFile>();

    const invalid = (value: string) =>
      value.startsWith('/') || value.split('/').includes('..') || value.includes('\0');
    const blocked = (value: string) =>
      invalid(value)
        ? send.error(403, 'PATH_NOT_ALLOWED', 'Đường dẫn không hợp lệ.', {
            errorCode: 'INVALID_PATH',
          })
        : null;

    if (method === 'GET' && sub === '') {
      const dir = query.get('path') ?? '';
      const refused = blocked(dir);
      if (refused) return refused;
      const prefix = dir === '' ? '' : `${dir}/`;
      const entries = new Map<string, { kind: string; size: number; mtimeMs: number }>();
      for (const [filePath, file] of tree) {
        if (!filePath.startsWith(prefix)) continue;
        const rest = filePath.slice(prefix.length);
        const [head, ...tail] = rest.split('/');
        if (!head) continue;
        if (tail.length > 0)
          entries.set(head, { kind: 'directory', size: 0, mtimeMs: file.mtimeMs });
        else entries.set(head, { kind: 'file', size: file.content.length, mtimeMs: file.mtimeMs });
      }
      if (dir === '' && tree.size > 0) {
        entries.set('link-out', { kind: 'symlink', size: 0, mtimeMs: 1 });
        entries.set('link-in', { kind: 'symlink', size: 0, mtimeMs: 1 });
      }
      if (dir !== '' && ![...tree.keys()].some((k) => k.startsWith(prefix))) {
        return send.error(404, 'NOT_FOUND', 'Không có thư mục.', { errorCode: 'FILE_NOT_FOUND' });
      }
      return send.data({
        path: dir,
        entries: [...entries.entries()].map(([name, entry]) => ({
          name,
          path: dir === '' ? name : `${dir}/${name}`,
          kind: entry.kind,
          size: entry.size,
          mtimeMs: entry.mtimeMs,
          linkTarget: name === 'link-out' ? '/etc' : name === 'link-in' ? 'src/index.ts' : null,
          linkEscapes: name === 'link-out',
        })),
        truncated: false,
      });
    }

    if (method === 'GET' && sub === '/content') {
      const filePath = query.get('path') ?? '';
      const refused = blocked(filePath);
      if (refused) return refused;
      if (filePath === 'link-out' || filePath.startsWith('link-out/')) {
        return send.error(403, 'PATH_NOT_ALLOWED', 'Symlink thoát project.', {
          errorCode: 'PATH_NOT_ALLOWED',
        });
      }
      if (filePath.endsWith('.bin')) {
        return send.error(422, 'VALIDATION_FAILED', 'Binary file.', { errorCode: 'FILE_BINARY' });
      }
      if (filePath.endsWith('huge.log')) {
        return send.error(413, 'VALIDATION_FAILED', 'Too large.', { errorCode: 'FILE_TOO_LARGE' });
      }
      const file = tree.get(filePath);
      if (!file) return send.error(404, 'NOT_FOUND', 'No file.', { errorCode: 'FILE_NOT_FOUND' });
      return send.data({
        path: filePath,
        content: file.content,
        encoding: 'utf-8',
        size: file.content.length,
        mtimeMs: file.mtimeMs,
        etag: file.etag,
        readOnly: filePath.split('/').includes('.git'),
      });
    }

    if (method === 'GET' && sub === '/search') {
      const term = query.get('query') ?? '';
      const mode = query.get('mode') ?? 'name';
      const includeIgnored = query.get('includeIgnored') === 'true';
      const matches: Array<{
        path: string;
        kind: string;
        line: number | null;
        column: number | null;
        preview: string | null;
      }> = [];
      for (const [filePath, file] of tree) {
        if (!includeIgnored && filePath.startsWith('.git/')) continue;
        if (mode === 'name') {
          if (filePath.toLowerCase().includes(term.toLowerCase())) {
            matches.push({ path: filePath, kind: 'name', line: null, column: null, preview: null });
          }
        } else {
          file.content.split('\n').forEach((text, index) => {
            const column = text.toLowerCase().indexOf(term.toLowerCase());
            if (column >= 0) {
              matches.push({
                path: filePath,
                kind: 'content',
                line: index + 1,
                column: column + 1,
                preview: text.trim(),
              });
            }
          });
        }
      }
      const max = Number(query.get('maxResults') ?? 100);
      return send.data({
        query: term,
        mode,
        matches: matches.slice(0, max),
        truncated: matches.length > max,
        truncatedReason: matches.length > max ? 'results' : null,
        scannedFiles: tree.size,
      });
    }

    if (method === 'PUT' && sub === '/content') {
      const request = body as { path: string; content: string; etag: string | null };
      const refused = blocked(request.path);
      if (refused) return refused;
      if (request.path.split('/').includes('.git')) {
        return send.error(403, 'PATH_NOT_ALLOWED', '.git chỉ đọc.', {
          errorCode: 'PROTECTED_PATH',
        });
      }
      const current = tree.get(request.path);
      const conflict = (existing: MockFile | undefined) =>
        send.error(409, 'CONFLICT', 'File đã đổi.', {
          errorCode: 'FILE_CONFLICT',
          path: request.path,
          currentEtag: existing?.etag ?? null,
          currentMtimeMs: existing?.mtimeMs ?? null,
        });
      if (request.etag === null) {
        if (current) return conflict(current);
      } else if (!current || current.etag !== request.etag) {
        return conflict(current);
      }
      if (current && current.content === request.content) {
        return send.data({
          path: request.path,
          etag: current.etag,
          mtimeMs: current.mtimeMs,
          size: current.content.length,
          changed: false,
          backup: null,
        });
      }
      let backup: FileBackupDto | null = null;
      if (current) {
        const createdAt = 1_700_000_800_000 + this.fileCounter * 1000;
        this.seedBackup(projectId, request.path, current.content, createdAt);
        const stored = this.backupsOf(projectId, request.path)[0];
        backup = stored
          ? {
              id: stored.id,
              path: stored.path,
              createdAt: stored.createdAt,
              size: stored.size,
              etag: stored.etag,
              reason: 'write',
            }
          : null;
      }
      this.seedFile(projectId, request.path, request.content);
      const next = this.tree.get(projectId)?.get(request.path) as MockFile;
      return send.data({
        path: request.path,
        etag: next.etag,
        mtimeMs: next.mtimeMs,
        size: next.content.length,
        changed: true,
        backup,
      });
    }

    if (method === 'GET' && sub === '/backups') {
      const filePath = query.get('path') ?? '';
      return send.data({
        path: filePath,
        backups: this.backupsOf(projectId, filePath).map((backup) => {
          const { content, ...rest } = backup;
          void content;
          return rest;
        }),
      });
    }
    if (method === 'POST' && sub === '/backups/restore') {
      const request = body as { path: string; backupId: string; etag: string | null };
      const backup = this.backupsOf(projectId, request.path).find((b) => b.id === request.backupId);
      if (!backup) {
        return send.error(404, 'NOT_FOUND', 'No backup.', { errorCode: 'BACKUP_NOT_FOUND' });
      }
      const current = tree.get(request.path);
      if ((current?.etag ?? null) !== request.etag) {
        return send.error(409, 'CONFLICT', 'File đã đổi.', {
          errorCode: 'FILE_CONFLICT',
          path: request.path,
          currentEtag: current?.etag ?? null,
          currentMtimeMs: current?.mtimeMs ?? null,
        });
      }
      if (current)
        this.seedBackup(
          projectId,
          request.path,
          current.content,
          1_700_000_900_000 + this.fileCounter,
        );
      this.seedFile(projectId, request.path, backup.content);
      const next = this.tree.get(projectId)?.get(request.path) as MockFile;
      return send.data({
        path: request.path,
        etag: next.etag,
        mtimeMs: next.mtimeMs,
        size: next.content.length,
        changed: true,
        backup: null,
      });
    }

    if (method === 'POST' && sub === '/outside-access') {
      const request = body as { path: string; confirm?: boolean };
      if (request.confirm !== true) {
        return send.error(403, 'CONFIRMATION_REQUIRED', 'Cần xác nhận.', {
          errorCode: 'OUTSIDE_ACCESS_DENIED',
          reason: 'missing',
        });
      }
      const token = `tok-${(this.outsideTokens.size + 1).toString()}`;
      this.outsideTokens.set(token, { path: request.path, used: false });
      return send.data({ token, path: request.path, expiresAt: Date.now() + 60_000 });
    }

    if (method === 'POST' && sub === '/open-in-editor') {
      const request = body as {
        path: string;
        editorId: string;
        line?: number;
        outsideToken?: string;
      };
      const editor = this.editors.find((e) => e.id === request.editorId);
      if (!editor || !editor.available) {
        return send.error(409, 'CONFLICT', 'Editor không khả dụng.', {
          errorCode: 'EDITOR_UNAVAILABLE',
          editorId: request.editorId,
          reason: editor?.unavailableReason ?? 'not_configured',
        });
      }
      if (request.path.startsWith('/')) {
        const grant = request.outsideToken
          ? this.outsideTokens.get(request.outsideToken)
          : undefined;
        if (!grant || grant.used || grant.path !== request.path) {
          return send.error(403, 'CONFIRMATION_REQUIRED', 'Token không hợp lệ.', {
            errorCode: 'OUTSIDE_ACCESS_DENIED',
            reason: grant?.used ? 'used' : 'invalid',
          });
        }
        grant.used = true;
      } else if (!tree.has(request.path)) {
        return send.error(404, 'NOT_FOUND', 'No file.', { errorCode: 'FILE_NOT_FOUND' });
      }
      this.openedInEditor.push({
        editorId: request.editorId,
        path: request.path,
        ...(request.line ? { line: request.line } : {}),
      });
      return send.data({ editorId: request.editorId, pid: 4242 });
    }

    return send.error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }

  // --- Config backup ---------------------------------------------------------------------------

  private makeSnapshot(includeSecrets: boolean): ConfigSnapshotDto {
    return {
      format: 'dwp-config-snapshot',
      schemaVersion: 1,
      exportedAt: new Date(1_700_000_700_000).toISOString(),
      secrets: includeSecrets ? 'plaintext' : 'none',
      excludes: ['executions', 'logs', 'events', 'metrics'],
      data: {
        projects: [{ id: 'p-alpha', name: 'alpha-web' }],
        actions: [{ id: 'a-alpha-run', name: 'Run' }],
        env_variables: [
          { key: 'API_TOKEN', secret: true, value: includeSecrets ? SECRET_VALUE : null },
          { key: 'NODE_ENV', secret: false, value: 'development' },
        ],
      },
      checksum: includeSecrets ? 'sha-secret' : 'sha-plain',
    };
  }

  private reportFor(snapshot: unknown): ValidationReportDto {
    const value = snapshot as Partial<ConfigSnapshotDto> | null;
    if (!value || typeof value !== 'object' || value.format !== 'dwp-config-snapshot') {
      return {
        valid: false,
        schemaVersion: null,
        secrets: null,
        counts: {},
        warnings: [],
        errors: ['Thiếu hoặc sai trường "format".'],
      };
    }
    if (value.schemaVersion !== 1) {
      return {
        valid: false,
        schemaVersion: typeof value.schemaVersion === 'number' ? value.schemaVersion : null,
        secrets: value.secrets ?? null,
        counts: {},
        warnings: [],
        errors: [`schemaVersion ${String(value.schemaVersion)} không được hỗ trợ.`],
      };
    }
    const counts: Record<string, number> = {};
    for (const [table, rows] of Object.entries(value.data ?? {})) counts[table] = rows.length;
    const brokenTable = Object.entries(value.data ?? {}).find(([, rows]) =>
      rows.some((row) => row.__broken === true),
    );
    return {
      valid: brokenTable === undefined,
      schemaVersion: 1,
      secrets: value.secrets ?? 'none',
      counts,
      warnings: value.secrets === 'plaintext' ? ['Snapshot chứa secret dạng rõ.'] : [],
      errors: brokenTable ? [`Bảng ${brokenTable[0]}: dòng 1 sai định dạng.`] : [],
    };
  }

  private handleConfig(
    method: string,
    path: string,
    query: URLSearchParams,
    body: unknown,
    send: Send,
  ) {
    if (method === 'GET' && path === '/config/export') {
      const includeSecrets = query.get('includeSecrets') === 'true';
      this.exportCalls.push(`${path}?${query.toString()}`);
      if (includeSecrets && query.get('confirm') !== 'true') {
        return send.error(412, 'CONFIRMATION_REQUIRED', 'Cần confirm.', {
          errorCode: 'CONFIRMATION_REQUIRED',
          requires: 'confirm',
        });
      }
      return send.json(
        200,
        { data: this.makeSnapshot(includeSecrets) },
        { 'cache-control': 'no-store' },
      );
    }
    if (method === 'POST' && path === '/config/validate') {
      return send.data(this.reportFor((body as { snapshot: unknown }).snapshot));
    }
    if (method === 'POST' && path === '/config/restore/preview') {
      const snapshot = (body as { snapshot: unknown }).snapshot;
      const report = this.reportFor(snapshot);
      if (!report.valid) {
        return send.error(422, 'VALIDATION_FAILED', 'Snapshot không dùng được.', {
          errorCode: 'SNAPSHOT_INVALID',
          report,
        });
      }
      this.tokenCounter += 1;
      const token = `restore-token-${this.tokenCounter}`;
      this.tokens.set(token, (snapshot as ConfigSnapshotDto).checksum);
      const active = this.activeRuns.executions + this.activeRuns.workflowRuns;
      return send.data({
        token,
        expiresAt: Date.now() + 300_000,
        checksum: (snapshot as ConfigSnapshotDto).checksum,
        report,
        impact: {
          current: { projects: 3, actions: 5, env_variables: 4 },
          incoming: report.counts,
          secrets: { current: 2, incoming: 1, retained: 0, lost: 2 },
        },
        consequences: [
          'Cấu hình hiện tại (3 project, 5 action) sẽ bị thay thế hoàn toàn.',
          'Bản sao cấu hình cũ được ghi trước khi thay.',
        ],
        activeRuns: this.activeRuns,
        requiresActiveRunsAcknowledgement: active > 0,
      });
    }
    if (method === 'POST' && path === '/config/restore') {
      const request = body as {
        snapshot: ConfigSnapshotDto;
        token: string;
        acknowledgeActiveRuns?: boolean;
      };
      const checksum = this.tokens.get(request.token);
      if (this.tokenExpired || checksum === undefined || checksum !== request.snapshot.checksum) {
        return send.error(412, 'CONFIRMATION_REQUIRED', 'Token không hợp lệ.', {
          errorCode: 'CONFIRMATION_INVALID',
          reason: this.tokenExpired ? 'expired' : checksum === undefined ? 'unknown' : 'mismatch',
        });
      }
      const active = this.activeRuns.executions + this.activeRuns.workflowRuns;
      if (active > 0 && request.acknowledgeActiveRuns !== true) {
        return send.error(409, 'CONFLICT', 'Đang có run.', {
          errorCode: 'ACTIVE_RUNS',
          executions: this.activeRuns.executions,
          workflowRuns: this.activeRuns.workflowRuns,
        });
      }
      this.tokens.delete(request.token);
      const name = 'pre-restore-2026-02-02T00-00-00Z.json';
      if (this.restoreFailsMidway) {
        return send.error(500, 'INTERNAL_ERROR', 'Khôi phục lỗi.', {
          errorCode: 'RESTORE_FAILED',
          preRestoreBackup: name,
          previousConfigurationIntact: true,
        });
      }
      this.restored.push(request.snapshot);
      this.backupFiles.unshift({
        name,
        kind: 'pre-restore',
        sizeBytes: 4096,
        createdAt: 1_700_000_800_000,
      });
      return send.data({
        restoredAt: 1_700_000_800_000,
        counts: { projects: 1, actions: 1, env_variables: 2 },
        retainedSecrets: 0,
        preRestoreBackup: name,
        warnings: [],
      });
    }
    if (method === 'GET' && path === '/config/backups')
      return send.data({ backups: this.backupFiles });
    if (method === 'POST' && path === '/config/backups') {
      const created: BackupFileDto = {
        name: 'backup-2026-03-03T00-00-00Z.json',
        kind: 'backup',
        sizeBytes: 1024,
        createdAt: 1_700_000_900_000,
      };
      this.backupFiles.unshift(created);
      return send.data(created, 201);
    }
    const named = path.match(/^\/config\/backups\/([^/]+)$/);
    if (method === 'GET' && named) {
      const name = decodeURIComponent(named[1] as string);
      if (!this.backupFiles.some((file) => file.name === name)) {
        return send.error(404, 'NOT_FOUND', 'No backup.', { errorCode: 'BACKUP_NOT_FOUND' });
      }
      return send.json(200, { data: this.makeSnapshot(false) }, { 'cache-control': 'no-store' });
    }
    return send.error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }

  // --- Profiles and editors --------------------------------------------------------------------

  private handleProfiles(method: string, path: string, body: unknown, send: Send) {
    let counter = this.profiles.length + this.editorConfigs.length + 10;
    if (method === 'GET' && path === '/editors') return send.data(this.editors);
    if (method === 'GET' && path === '/profiles') return send.data({ profiles: this.profiles });
    if (method === 'GET' && path === '/profiles/active') {
      return send.data({ profile: this.profiles.find((p) => p.isActive) ?? null });
    }
    if (method === 'POST' && path === '/profiles') {
      const request = body as { name: string; settings?: AppProfileDto['settings'] };
      if (this.profiles.some((p) => p.name.toLowerCase() === request.name.toLowerCase())) {
        return send.error(409, 'CONFLICT', 'Trùng tên.', { errorCode: 'PROFILE_NAME_CONFLICT' });
      }
      counter += 1;
      const created: AppProfileDto = {
        id: `prof-${counter}`,
        name: request.name,
        settings: request.settings ?? {},
        isActive: false,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      };
      this.profiles.push(created);
      return send.data(created, 201);
    }
    const profile = path.match(/^\/profiles\/([^/]+)(\/activate)?$/);
    if (profile) {
      const found = this.profiles.find((p) => p.id === profile[1]);
      if (!found)
        return send.error(404, 'NOT_FOUND', 'No profile.', { errorCode: 'PROFILE_NOT_FOUND' });
      if (method === 'POST' && profile[2]) {
        for (const p of this.profiles) p.isActive = p.id === found.id;
        const unavailable: Array<{
          kind: 'editor' | 'shell';
          ref: string;
          name: string | null;
          reason: 'executable_not_found';
        }> = [];
        const editorId = found.settings.defaultEditorId;
        if (editorId) {
          const editor = this.editors.find((e) => e.id === editorId);
          if (editor && !editor.available) {
            unavailable.push({
              kind: 'editor',
              ref: editorId,
              name: editor.name,
              reason: 'executable_not_found',
            });
          }
        }
        const applied = Object.keys(found.settings).filter(
          (key) => !(key === 'defaultEditorId' && unavailable.length > 0),
        );
        return send.data({ profile: found, applied, unavailable });
      }
      if (method === 'PATCH') {
        Object.assign(found, body as object, { updatedAt: Date.now() });
        return send.data(found);
      }
      if (method === 'DELETE') {
        this.profiles = this.profiles.filter((p) => p.id !== found.id);
        return send.noContent();
      }
    }
    if (method === 'GET' && path === '/editors/config')
      return send.data({ editors: this.editorConfigs });
    if (method === 'POST' && path === '/editors/config') {
      const request = body as { name: string; executable: string; argsTemplate?: string[] };
      if (this.editorConfigs.some((e) => e.name.toLowerCase() === request.name.toLowerCase())) {
        return send.error(409, 'CONFLICT', 'Trùng tên.', { errorCode: 'EDITOR_NAME_CONFLICT' });
      }
      counter += 1;
      const created: EditorConfigDto = {
        id: `ed-new-${counter}`,
        name: request.name,
        executable: request.executable,
        argsTemplate: request.argsTemplate ?? ['{file}'],
        available: null,
        unavailableReason: null,
        availableCheckedAt: null,
        createdAt: 1,
        updatedAt: 1,
      };
      this.editorConfigs.push(created);
      return send.data(created, 201);
    }
    const editor = path.match(/^\/editors\/config\/([^/]+)$/);
    if (editor) {
      const found = this.editorConfigs.find((e) => e.id === editor[1]);
      if (!found)
        return send.error(404, 'NOT_FOUND', 'No editor.', { errorCode: 'EDITOR_NOT_FOUND' });
      if (method === 'PATCH') {
        Object.assign(found, body as object, { updatedAt: Date.now() });
        if ((body as { executable?: string }).executable) {
          found.available = null;
          found.unavailableReason = null;
        }
        return send.data(found);
      }
      if (method === 'DELETE') {
        this.editorConfigs = this.editorConfigs.filter((e) => e.id !== found.id);
        return send.noContent();
      }
    }
    if (method === 'POST' && path === '/editors/check') {
      const request = (body ?? {}) as { editorId?: string };
      const targets = this.editorConfigs.filter(
        (e) => !request.editorId || e.id === request.editorId,
      );
      const checks = targets.map((e) => {
        const info = this.editors.find((x) => x.id === e.id);
        const available = info ? info.available : !e.executable.startsWith('/opt/ghost');
        e.available = available;
        e.unavailableReason = available ? null : 'executable_not_found';
        e.availableCheckedAt = 1_700_000_950_000;
        return {
          editorId: e.id,
          name: e.name,
          executable: e.executable,
          available,
          resolvedPath: available ? `/usr/bin/${e.executable}` : null,
          reason: available ? null : ('executable_not_found' as const),
          checkedAt: 1_700_000_950_000,
        };
      });
      return send.data({ checks });
    }
    return send.error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }
}

type Send = {
  json: (status: number, payload: unknown, headers?: Record<string, string>) => Promise<void>;
  data: (payload: unknown, status?: number) => Promise<void>;
  error: (status: number, code: string, message: string, details?: unknown) => Promise<void>;
  noContent: () => Promise<void>;
};

/**
 * Serves the mocked API. With `realtime: true` the `/ws` socket stays open and `api.publish`
 * reaches the page; otherwise it closes at once so screens fall back to polling.
 */
export async function installMonitoringMock(
  page: Page,
  api: MonitoringFilesBackupApi,
  options: { realtime?: boolean } = {},
) {
  await page.route('**/api/v1/**', (route) => api.handle(route));
  await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    if (options.realtime) api.attachSocket(ws);
    else void ws.close();
  });
}

/** Dashboard with one failed execution whose first error is line #7 (the SC-004 scenario). */
export function seedFailureScenario(api: MonitoringFilesBackupApi) {
  const alert: AlertDto = {
    id: 'alert-exec-fail',
    kind: 'execution_failed',
    severity: 'error',
    title: 'Run của alpha-web thất bại',
    detail: 'Exit code 1 sau 4,2 giây.',
    projectId: 'p-alpha',
    executionId: 'exec-fail-1',
    at: 1_700_000_550_000,
  };
  api.seedFirstError({
    id: 'exec-fail-1',
    projectId: 'p-alpha',
    actionName: 'Run',
    state: 'failed',
    seq: 7,
    text: 'TypeError: cannot read properties of undefined',
  });
  api.dashboard = emptyDashboard({
    executions: {
      running: 1,
      queued: 2,
      recentFailed: 1,
      recentWindowMs: 3_600_000,
      recentFailures: [
        {
          id: 'exec-fail-1',
          projectId: 'p-alpha',
          actionName: 'Run',
          state: 'failed',
          exitCode: 1,
          endedAt: 1_700_000_550_000,
          durationMs: 4200,
        },
      ],
    },
    alerts: [
      alert,
      {
        id: 'alert-port',
        kind: 'port_conflict',
        severity: 'warning',
        title: 'Cổng 3000 bị chiếm',
        detail: 'Một process ngoài portal đang giữ cổng 3000.',
        projectId: 'p-alpha',
        executionId: null,
        at: 1_700_000_540_000,
      },
    ],
    ports: {
      status: 'live',
      asOf: 1_700_000_600_000,
      reason: null,
      listening: 4,
      conflicts: [
        {
          port: 3000,
          projectIds: ['p-alpha'],
          owner: { pid: 4321, command: 'node server.js', managed: false },
        },
      ],
    },
    workspaces: {
      total: 1,
      active: 1,
      items: [
        {
          id: 'ws-1',
          name: 'fullstack',
          state: 'running',
          activeMembers: 2,
          members: 3,
          lastRunStatus: 'partial',
        },
      ],
    },
  });
  api.seriesByKind.set('system.cpu_percent', series('system.cpu_percent', [20, 35, 50, 42, 34.5]));
  api.seriesByKind.set(
    'system.memory_percent',
    series('system.memory_percent', [58, 60, 61, 61.2]),
  );
  api.seriesByKind.set('system.disk_percent', series('system.disk_percent', [47, 47.5, 48]));
  // The failed execution itself, with its output: line 7 is the first stderr line.
  api.seed({
    id: 'exec-fail-1',
    projectId: 'p-alpha',
    actionId: 'a-alpha-run',
    actionName: 'Run',
    rerunOf: null,
    state: 'failed',
    attempt: 1,
    maxAttempts: 1,
    exitCode: 1,
    signal: null,
    timeoutMs: null,
    command: { executable: 'npm', args: ['run', 'dev'], cwd: '/work/alpha-web', useShell: false },
    queuedAt: 1_700_000_545_000,
    startedAt: 1_700_000_545_800,
    endedAt: 1_700_000_550_000,
    durationMs: 4200,
    attempts: [],
    environment: { NODE_ENV: 'development' },
    output: Array.from({ length: 12 }, (_, index) => {
      const seq = index + 1;
      const isError = seq >= 7;
      return {
        seq,
        at: new Date(1_700_000_545_000 + seq * 1000).toISOString(),
        stream: isError ? ('stderr' as const) : ('stdout' as const),
        text:
          seq === 7
            ? 'TypeError: cannot read properties of undefined\n'
            : `${isError ? 'at frame' : 'line'} ${seq}\n`,
      };
    }),
    outputTruncated: false,
  });
}
