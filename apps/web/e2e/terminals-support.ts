import type { Page, Route, WebSocketRoute } from '@playwright/test';
import { alpha, beta, MockApi, type MockProject } from './support';

// ---------------------------------------------------------------------------
// Mocked terminals backend (docs/19-terminals-contract.md): REST + the `/ws` protocol of
// `terminal:<id>` (snapshot / output / state / exit, soft error frames, subscribe / resume).
// A tiny scripted "shell" answers typed input so specs can assert echo, ANSI and Vietnamese text.
// ---------------------------------------------------------------------------

export type MockTerminalState = 'running' | 'exited' | 'closed' | 'lost';

export type MockTerminal = {
  id: string;
  profileId: string | null;
  projectId: string | null;
  name: string;
  cwd: string;
  state: MockTerminalState;
  cols: number | null;
  rows: number | null;
  exitCode: number | null;
  exitSignal: string | null;
  createdAt: number;
  chunks: Array<{ seq: number; data: string }>;
  lastSeq: number;
  /** Snapshots report that old output was cut. */
  truncated: boolean;
  droppedBytes: number;
  lineBuffer: string;
};

export type MockProfile = {
  id: string;
  name: string;
  executable: string;
  args: string[];
  env: Record<string, string>;
  cwdDefault: string | null;
  startupCommand: string | null;
  projectId: string | null;
  isDefault: boolean;
  available: boolean;
  unavailableReason: 'executable_not_found' | 'not_a_file' | 'not_executable' | null;
};

export type MockShell = {
  name: string;
  executable: string;
  available: boolean;
  reason: 'executable_not_found' | 'not_a_file' | 'not_executable' | null;
  source: 'env' | 'etc_shells' | 'path' | 'system';
  args: string[];
};

export type SocketAttach = { type: 'subscribe' | 'resume'; topic: string; afterSeq?: number };

export const PROMPT = '$ ';

export const bash: MockProfile = {
  id: 'prof-bash',
  name: 'bash',
  executable: '/bin/bash',
  args: ['-l'],
  env: {},
  cwdDefault: null,
  startupCommand: null,
  projectId: null,
  isDefault: true,
  available: true,
  unavailableReason: null,
};
export const zsh: MockProfile = {
  id: 'prof-zsh',
  name: 'zsh',
  executable: '/usr/bin/zsh',
  args: [],
  env: {},
  cwdDefault: null,
  startupCommand: null,
  projectId: null,
  isDefault: false,
  available: false,
  unavailableReason: 'executable_not_found',
};

export function makeTerminal(
  overrides: Partial<Omit<MockTerminal, 'chunks' | 'lastSeq'>> & {
    id: string;
    /** Output chunks already in the scrollback (each is one seq). */
    output?: string[];
  },
): MockTerminal {
  const { output = [PROMPT], ...rest } = overrides;
  const state = rest.state ?? 'running';
  const chunks = state === 'lost' ? [] : output.map((data, index) => ({ seq: index + 1, data }));
  return {
    profileId: 'prof-bash',
    projectId: 'p-alpha',
    name: 'bash',
    cwd: '/work/alpha-web',
    state,
    cols: state === 'running' ? 120 : null,
    rows: state === 'running' ? 30 : null,
    exitCode: null,
    exitSignal: null,
    createdAt: 1_700_000_000_000,
    truncated: false,
    droppedBytes: 0,
    lineBuffer: '',
    ...rest,
    chunks,
    lastSeq: chunks.length,
  };
}

const allProjects = [alpha, beta];

type SocketEntry = { ws: WebSocketRoute; subs: Set<string> };

export class TerminalsApi extends MockApi {
  terminals = new Map<string, MockTerminal>();
  profiles: MockProfile[] = [structuredClone(bash)];
  shells: MockShell[] = [
    {
      name: 'bash',
      executable: '/bin/bash',
      available: true,
      reason: null,
      source: 'env',
      args: ['-l'],
    },
  ];
  /** Running sessions allowed at once. */
  limit = 16;
  /** Answer for the next `POST /terminals`. */
  openError: { status: number; code: string; message: string; details?: unknown } | null = null;
  /** Answer for `GET /terminals` (screen-level failures). */
  listError: { status: number; code: string; message: string; details?: unknown } | null = null;
  terminalListFailures = 0;
  /** `GET /terminals/:id/log` answers 409 TERMINAL_OUTPUT_UNAVAILABLE. */
  logUnavailable = false;
  latencyMs = 0;
  /** New WebSocket connections are closed at once (the server is unreachable). */
  refuseSockets = false;

  readonly inputs: Array<{ topic: string; data: string }> = [];
  readonly resizes: Array<{ topic: string; cols: number; rows: number }> = [];
  readonly attaches: SocketAttach[] = [];
  readonly sockets: SocketEntry[] = [];
  connections = 0;
  bootId = 'boot-1';
  private hubSeq = 1;
  private counter = 0;

  constructor(projects: MockProject[] = allProjects) {
    super(structuredClone(projects));
  }

  seedTerminal(...items: MockTerminal[]) {
    for (const item of items) this.terminals.set(item.id, structuredClone(item));
  }

  terminal(id: string): MockTerminal {
    const found = this.terminals.get(id);
    if (!found) throw new Error(`Unknown terminal ${id}`);
    return found;
  }

  // --- DTOs ---------------------------------------------------------------------------------

  dto(t: MockTerminal) {
    return {
      id: t.id,
      profileId: t.profileId,
      projectId: t.projectId,
      name: t.name,
      cwd: t.cwd,
      state: t.state,
      cols: t.cols,
      rows: t.rows,
      lastSeq: t.lastSeq,
      exitCode: t.exitCode,
      exitSignal: t.exitSignal,
      recoverable: t.state === 'running',
      lostReason: t.state === 'lost' ? 'backend_restarted' : null,
      createdAt: t.createdAt,
      updatedAt: t.createdAt,
      closedAt: t.state === 'closed' ? t.createdAt : null,
    };
  }

  private profileDto(p: MockProfile) {
    return { ...p, createdAt: 1, updatedAt: 1 };
  }

  // --- WebSocket ----------------------------------------------------------------------------

  attachSocket(ws: WebSocketRoute) {
    const entry: SocketEntry = { ws, subs: new Set() };
    this.sockets.push(entry);
    this.connections += 1;
    ws.send(
      JSON.stringify({
        v: 1,
        seq: 1,
        ts: 0,
        topic: 'system',
        type: 'server.hello',
        data: { bootId: this.bootId },
      }),
    );
    ws.onClose(() => {
      const index = this.sockets.indexOf(entry);
      if (index !== -1) this.sockets.splice(index, 1);
    });
    ws.onMessage((raw) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }
      const topic = typeof message.topic === 'string' ? message.topic : '';
      const send = (value: unknown) => ws.send(JSON.stringify(value));
      const error = (code: string, text: string) =>
        send({ type: 'error', topic, code, message: text });
      switch (message.type) {
        case 'ping':
          send({ type: 'pong' });
          return;
        case 'unsubscribe':
          entry.subs.delete(topic);
          return;
        case 'subscribe':
        case 'resume': {
          entry.subs.add(topic);
          const afterSeq = typeof message.afterSeq === 'number' ? message.afterSeq : undefined;
          this.attaches.push({
            type: message.type,
            topic,
            ...(afterSeq === undefined ? {} : { afterSeq }),
          });
          const match = /^terminal:(.+)$/.exec(topic);
          if (!match) return;
          const t = this.terminals.get(match[1] as string);
          if (!t) {
            error('SESSION_NOT_FOUND', 'Phiên không tồn tại.');
            return;
          }
          send(this.snapshotEnvelope(t, afterSeq));
          return;
        }
        case 'terminal_input': {
          const match = /^terminal:(.+)$/.exec(topic);
          const t = match ? this.terminals.get(match[1] as string) : undefined;
          if (!entry.subs.has(topic)) return error('NOT_SUBSCRIBED', 'Chưa subscribe.');
          if (!t) return error('SESSION_NOT_FOUND', 'Phiên không tồn tại.');
          if (t.state !== 'running') return error('SESSION_NOT_RUNNING', 'Phiên không chạy.');
          const data = String(message.data ?? '');
          this.inputs.push({ topic, data });
          this.shell(t, data);
          return;
        }
        case 'terminal_resize': {
          const match = /^terminal:(.+)$/.exec(topic);
          const t = match ? this.terminals.get(match[1] as string) : undefined;
          if (!entry.subs.has(topic)) return error('NOT_SUBSCRIBED', 'Chưa subscribe.');
          if (!t) return error('SESSION_NOT_FOUND', 'Phiên không tồn tại.');
          if (t.state !== 'running') return error('SESSION_NOT_RUNNING', 'Phiên không chạy.');
          const cols = Number(message.cols);
          const rows = Number(message.rows);
          this.resizes.push({ topic, cols, rows });
          t.cols = cols;
          t.rows = rows;
          this.broadcastState(t);
          return;
        }
        default:
      }
    });
  }

  private envelope(topic: string, seq: number, type: string, data: unknown) {
    return { v: 1, seq, ts: 0, topic, type, data };
  }

  snapshotEnvelope(t: MockTerminal, afterSeq?: number) {
    const reset = t.state === 'lost' || (afterSeq !== undefined && afterSeq > t.lastSeq);
    const from = reset ? 0 : (afterSeq ?? 0);
    const data = reset
      ? ''
      : t.chunks
          .filter((chunk) => chunk.seq > from)
          .map((chunk) => chunk.data)
          .join('');
    return this.envelope(`terminal:${t.id}`, Math.max(1, t.lastSeq), 'terminal.snapshot', {
      session: this.dto(t),
      snapshot: {
        data,
        lastSeq: reset ? 0 : t.lastSeq,
        truncated: t.truncated && afterSeq === undefined,
        reset,
        droppedBytes: t.droppedBytes,
      },
    });
  }

  /** New output from the shell: stored in the scrollback and pushed to subscribed sockets. */
  emitOutput(id: string, data: string, options: { deliver?: boolean } = {}) {
    const t = this.terminal(id);
    t.lastSeq += 1;
    t.chunks.push({ seq: t.lastSeq, data });
    if (options.deliver === false) return;
    this.broadcast(`terminal:${id}`, (topic) =>
      this.envelope(topic, t.lastSeq, 'terminal.output', { sessionId: id, seq: t.lastSeq, data }),
    );
  }

  /** The same chunk twice (the client must ignore the repeat). */
  repeatLastChunk(id: string) {
    const t = this.terminal(id);
    const last = t.chunks[t.chunks.length - 1];
    if (!last) return;
    this.broadcast(`terminal:${id}`, (topic) =>
      this.envelope(topic, last.seq, 'terminal.output', {
        sessionId: id,
        seq: last.seq,
        data: last.data,
      }),
    );
  }

  broadcastState(t: MockTerminal) {
    this.broadcast(`terminal:${t.id}`, (topic) =>
      this.envelope(topic, Math.max(1, t.lastSeq), 'terminal.state', {
        sessionId: t.id,
        session: this.dto(t),
      }),
    );
  }

  /** The shell ends (the user typed `exit`, or the process died). */
  exitTerminal(id: string, exitCode = 0) {
    const t = this.terminal(id);
    t.state = 'exited';
    t.exitCode = exitCode;
    t.cols = null;
    t.rows = null;
    this.broadcast(`terminal:${id}`, (topic) =>
      this.envelope(topic, Math.max(1, t.lastSeq), 'terminal.exit', {
        sessionId: id,
        exitCode,
        signal: null,
      }),
    );
    this.broadcastState(t);
    this.listChanged(t);
  }

  sendError(id: string, code: string, text = 'lỗi') {
    const frame = JSON.stringify({ type: 'error', topic: `terminal:${id}`, code, message: text });
    for (const entry of this.sockets) {
      if (entry.subs.has(`terminal:${id}`)) entry.ws.send(frame);
    }
  }

  /** Closes every socket the way a network drop would (the client reconnects and resumes). */
  dropSockets(code = 1006) {
    for (const entry of [...this.sockets]) void entry.ws.close({ code, reason: 'test drop' });
    this.sockets.length = 0;
  }

  listChanged(t: MockTerminal) {
    this.hubSeq += 1;
    const frame = JSON.stringify(
      this.envelope('terminals', this.hubSeq, 'terminals.changed', {
        id: t.id,
        projectId: t.projectId,
        state: t.state,
      }),
    );
    for (const entry of this.sockets) {
      if (entry.subs.has('terminals')) entry.ws.send(frame);
    }
  }

  private broadcast(topic: string, build: (topic: string) => unknown) {
    const frame = JSON.stringify(build(topic));
    for (const entry of this.sockets) {
      if (entry.subs.has(topic)) entry.ws.send(frame);
    }
  }

  // --- scripted shell -----------------------------------------------------------------------

  private run(line: string): string {
    const text = line.trim();
    if (text.startsWith('echo ')) return `${text.slice(5)}\r\n`;
    if (text === 'colors') return '\u001b[31mđỏ\u001b[0m \u001b[1;32mxanh lá\u001b[0m\r\n';
    if (text === 'viet') return 'Xin chào, Việt Nam! Tiếng Việt có dấu: ắ ề ổ ữ ự\r\n';
    if (text === 'exit') return '';
    if (text === '') return '';
    return `bash: ${text}: command not found\r\n`;
  }

  private shell(t: MockTerminal, data: string) {
    let out = '';
    let exit = false;
    for (const char of data) {
      if (char === '\r') {
        const line = t.lineBuffer;
        t.lineBuffer = '';
        out += `\r\n${this.run(line)}`;
        if (line.trim() === 'exit') exit = true;
        else out += PROMPT;
      } else if (char === '\u0003') {
        t.lineBuffer = '';
        out += `^C\r\n${PROMPT}`;
      } else if (char === '\u007f') {
        if (t.lineBuffer.length > 0) {
          t.lineBuffer = t.lineBuffer.slice(0, -1);
          out += '\b \b';
        }
      } else if (char >= ' ') {
        t.lineBuffer += char;
        out += char;
      }
    }
    if (out.length > 0) this.emitOutput(t.id, out);
    if (exit) this.exitTerminal(t.id, 0);
  }

  // --- HTTP ---------------------------------------------------------------------------------

  override async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    if (request.method() === 'POST' && path === '/session') {
      return route.fulfill({ status: 204 });
    }
    const isTerminalPath = /^\/(terminals|terminal-profiles)(\/|$)/.test(path);
    const isFiles = /^\/projects\/[^/]+\/files$/.test(path);
    if (!isTerminalPath && !isFiles) return super.handle(route);

    const method = request.method();
    const body = request.postData() ? (JSON.parse(request.postData() as string) as unknown) : null;
    this.requests.push({ method, path, search: url.search, body });
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const data = (payload: unknown, status = 200) => json(status, { data: payload });
    const error = (status: number, code: string, message: string, details?: unknown) =>
      json(status, { error: { code, message, details, requestId: 'req-mock' } });
    const domain = (status: number, code: string, errorCode: string, message: string, extra = {}) =>
      error(status, code, message, { errorCode, ...extra });
    if (this.latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, this.latencyMs));

    if (isFiles) {
      const dir = url.searchParams.get('path') ?? '';
      const children: Record<string, string[]> = {
        '': ['apps', 'packages', 'docs'],
        apps: ['web', 'server'],
      };
      const names = children[dir] ?? [];
      return data({
        path: dir,
        truncated: false,
        entries: names.map((name) => ({
          name,
          path: dir ? `${dir}/${name}` : name,
          kind: 'directory',
          size: 0,
          mtimeMs: 0,
          linkTarget: null,
          linkEscapes: false,
        })),
      });
    }

    // --- shells + profiles ---
    if (method === 'GET' && path === '/terminals/shells') {
      return data({ platform: 'linux', shells: this.shells });
    }
    if (method === 'GET' && path === '/terminal-profiles') {
      return data({ profiles: this.profiles.map((p) => this.profileDto(p)) });
    }
    const secretNames = (env: Record<string, string> | undefined) =>
      Object.keys(env ?? {}).filter((name) => /TOKEN|PASSWORD|SECRET|KEY/i.test(name));
    if (method === 'POST' && path === '/terminal-profiles') {
      const input = body as Partial<MockProfile>;
      const names = secretNames(input.env);
      if (names.length > 0) {
        return domain(422, 'VALIDATION_FAILED', 'TERMINAL_PROFILE_SECRET_ENV', 'Env chứa secret.', {
          names,
        });
      }
      if (this.profiles.some((p) => p.name.toLowerCase() === String(input.name).toLowerCase())) {
        return domain(409, 'CONFLICT', 'TERMINAL_PROFILE_NAME_CONFLICT', 'Trùng tên.');
      }
      this.counter += 1;
      const created: MockProfile = {
        id: `prof-new-${this.counter}`,
        name: String(input.name),
        executable: String(input.executable),
        args: input.args ?? [],
        env: input.env ?? {},
        cwdDefault: input.cwdDefault ?? null,
        startupCommand: input.startupCommand ?? null,
        projectId: input.projectId ?? null,
        isDefault: false,
        available: true,
        unavailableReason: null,
      };
      if ((body as { isDefault?: boolean }).isDefault) {
        for (const p of this.profiles) p.isDefault = false;
        created.isDefault = true;
      }
      this.profiles.push(created);
      return data(this.profileDto(created), 201);
    }
    const profileMatch = /^\/terminal-profiles\/([^/]+)(\/default)?$/.exec(path);
    if (profileMatch) {
      const profile = this.profiles.find((p) => p.id === profileMatch[1]);
      if (!profile) {
        return domain(404, 'NOT_FOUND', 'TERMINAL_PROFILE_NOT_FOUND', 'Không có profile.');
      }
      if (method === 'POST' && profileMatch[2]) {
        for (const p of this.profiles) p.isDefault = false;
        profile.isDefault = true;
        return data(this.profileDto(profile));
      }
      if (method === 'PATCH') {
        const patch = body as Partial<MockProfile>;
        const names = secretNames(patch.env);
        if (names.length > 0) {
          return domain(
            422,
            'VALIDATION_FAILED',
            'TERMINAL_PROFILE_SECRET_ENV',
            'Env chứa secret.',
            {
              names,
            },
          );
        }
        Object.assign(profile, patch);
        return data(this.profileDto(profile));
      }
      if (method === 'DELETE') {
        this.profiles = this.profiles.filter((p) => p.id !== profile.id);
        return route.fulfill({ status: 204 });
      }
    }

    // --- sessions ---
    if (method === 'GET' && path === '/terminals') {
      if (this.listError) {
        return error(
          this.listError.status,
          this.listError.code,
          this.listError.message,
          this.listError.details,
        );
      }
      if (this.terminalListFailures > 0) {
        this.terminalListFailures -= 1;
        return error(500, 'INTERNAL_ERROR', 'Không đọc được danh sách terminal.');
      }
      return data({
        sessions: [...this.terminals.values()]
          .filter((t) => t.state !== 'closed')
          .map((t) => this.dto(t)),
      });
    }
    if (method === 'POST' && path === '/terminals') {
      if (this.openError) {
        return error(
          this.openError.status,
          this.openError.code,
          this.openError.message,
          this.openError.details,
        );
      }
      const input = body as {
        projectId: string;
        profileId?: string;
        name?: string;
        cwd?: string;
        cols: number;
        rows: number;
      };
      const project = this.projects.find((p) => p.id === input.projectId);
      if (!project) {
        return domain(404, 'NOT_FOUND', 'TERMINAL_PROJECT_NOT_FOUND', 'Không có project.');
      }
      const profile = input.profileId
        ? this.profiles.find((p) => p.id === input.profileId)
        : (this.profiles.find((p) => p.isDefault) ?? this.profiles.find((p) => p.available));
      if (!profile) return domain(409, 'CONFLICT', 'TERMINAL_NO_SHELL', 'Không có shell.');
      if (!profile.available) {
        return domain(409, 'CONFLICT', 'TERMINAL_SHELL_UNAVAILABLE', 'Shell không chạy được.', {
          executable: profile.executable,
          reason: profile.unavailableReason,
        });
      }
      const running = [...this.terminals.values()].filter((t) => t.state === 'running').length;
      if (running >= this.limit) {
        return domain(409, 'CONFLICT', 'TERMINAL_LIMIT_REACHED', 'Quá số phiên.', {
          limit: this.limit,
        });
      }
      this.counter += 1;
      const created = makeTerminal({
        id: `t-new-${this.counter}`,
        profileId: profile.id,
        projectId: project.id,
        name: input.name ?? profile.name,
        cwd: input.cwd
          ? input.cwd.startsWith('/')
            ? input.cwd
            : `${project.path}/${input.cwd}`
          : project.path,
        cols: input.cols,
        rows: input.rows,
        createdAt: 1_700_000_100_000 + this.counter,
      });
      this.terminals.set(created.id, created);
      this.listChanged(created);
      return data(this.dto(created), 201);
    }
    const sessionMatch = /^\/terminals\/([^/]+)(\/(resize|snapshot|log))?$/.exec(path);
    if (sessionMatch) {
      const t = this.terminals.get(sessionMatch[1] as string);
      if (!t) return domain(404, 'NOT_FOUND', 'TERMINAL_NOT_FOUND', 'Phiên không tồn tại.');
      const sub = sessionMatch[3];
      if (!sub && method === 'GET') return data(this.dto(t));
      if (!sub && method === 'PATCH') {
        t.name = (body as { name: string }).name;
        this.broadcastState(t);
        this.listChanged(t);
        return data(this.dto(t));
      }
      if (!sub && method === 'DELETE') {
        const before = this.dto(t);
        if (t.state === 'running') {
          t.state = 'closed';
          t.cols = null;
          t.rows = null;
          this.broadcast(`terminal:${t.id}`, (topic) =>
            this.envelope(topic, Math.max(1, t.lastSeq), 'terminal.exit', {
              sessionId: t.id,
              exitCode: null,
              signal: 'SIGHUP',
            }),
          );
          this.broadcastState(t);
          this.listChanged(t);
          return data(this.dto(t));
        }
        this.terminals.delete(t.id);
        this.listChanged(t);
        return data(before);
      }
      if (sub === 'resize' && method === 'POST') {
        if (t.state !== 'running') {
          return domain(409, 'CONFLICT', 'TERMINAL_NOT_RUNNING', 'Phiên không chạy.', {
            state: t.state,
          });
        }
        const size = body as { cols: number; rows: number };
        t.cols = size.cols;
        t.rows = size.rows;
        return data(this.dto(t));
      }
      if (sub === 'snapshot' && method === 'GET') {
        return data((this.snapshotEnvelope(t, undefined) as { data: unknown }).data);
      }
      if (sub === 'log' && method === 'GET') {
        if (this.logUnavailable || t.state === 'lost') {
          return domain(409, 'CONFLICT', 'TERMINAL_OUTPUT_UNAVAILABLE', 'Không còn output.', {
            state: t.state,
          });
        }
        const raw = url.searchParams.get('raw') === 'true';
        const text = t.chunks.map((chunk) => chunk.data).join('');
        const plain = text
          // eslint-disable-next-line no-control-regex
          .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
          .replaceAll('\r\n', '\n');
        return route.fulfill({
          status: 200,
          contentType: 'text/plain; charset=utf-8',
          headers: {
            'content-disposition': `attachment; filename="terminal-${t.id}.log"`,
            'x-terminal-truncated': t.truncated ? 'true' : 'false',
          },
          body: raw ? text : plain,
        });
      }
    }
    return error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }
}

export async function installTerminalMock(
  page: Page,
  api: TerminalsApi,
  options: { realtime?: boolean } = { realtime: true },
) {
  await page.route('**/api/v1/**', (route) => api.handle(route));
  await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    if (options.realtime === false || api.refuseSockets) void ws.close();
    else api.attachSocket(ws);
  });
}

/**
 * Opens the pane's "more actions" menu (the overlay toolbar shows on hover) and picks `path`:
 * one item, or a submenu title then its item (`['Tải output', 'Tải log văn bản …']`).
 */
export async function paneMenu(page: Page, path: string | string[], pane = 0) {
  const frame = page.locator('.dwp-terminal-pane').nth(pane);
  await frame.hover();
  await frame.getByRole('button', { name: 'Thao tác khác' }).click();
  for (const name of Array.isArray(path) ? path : [path]) {
    await page.getByRole('menuitem', { name }).click();
  }
}
