import type { TerminalErrorCode, TerminalSessionDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { translate, type MessageKey } from '../../i18n';

/**
 * Pure model of the Terminals screen: open tabs and split layout (and how they are saved),
 * display settings, and the plain-language text of every error the terminal API can return.
 */

// --- layout ---------------------------------------------------------------------------------------

export type SplitKind = 'single' | 'cols' | 'rows' | 'grid';

const SPLIT_KEYS = {
  single: ['terminals.split.single', 'terminals.split.short.single'],
  cols: ['terminals.split.cols', 'terminals.split.short.cols'],
  rows: ['terminals.split.rows', 'terminals.split.short.rows'],
  grid: ['terminals.split.grid', 'terminals.split.short.grid'],
} as const satisfies Record<SplitKind, readonly [MessageKey, MessageKey]>;

/** Name of a split in the menu ("Chia đôi dọc (2 cột)") and the short form the closed select shows. */
export const splitLabel = (kind: SplitKind): string => translate(SPLIT_KEYS[kind][0]);
export const splitShortLabel = (kind: SplitKind): string => translate(SPLIT_KEYS[kind][1]);

export const SPLIT_KINDS: SplitKind[] = ['single', 'cols', 'rows', 'grid'];

export function paneCount(split: SplitKind): number {
  return split === 'single' ? 1 : split === 'grid' ? 4 : 2;
}

export type TerminalLayout = {
  /** Order of the session tabs. */
  order: string[];
  split: SplitKind;
  /** One entry per pane; null = an empty pane. */
  panes: Array<string | null>;
  focused: number;
};

export const emptyLayout = (): TerminalLayout => ({
  order: [],
  split: 'single',
  panes: [null],
  focused: 0,
});

/** Fits panes to the split, removes duplicates and unknown sessions, keeps `focused` valid. */
function normalize(layout: TerminalLayout, known: ReadonlySet<string>): TerminalLayout {
  const count = paneCount(layout.split);
  const seen = new Set<string>();
  const panes: Array<string | null> = [];
  for (let index = 0; index < count; index += 1) {
    const id = layout.panes[index] ?? null;
    if (id !== null && known.has(id) && !seen.has(id)) {
      seen.add(id);
      panes.push(id);
    } else {
      panes.push(null);
    }
  }
  return {
    order: layout.order,
    split: layout.split,
    panes,
    focused: Math.min(Math.max(0, layout.focused), count - 1),
  };
}

/**
 * Brings a saved layout in line with the sessions the server actually has: dropped sessions leave
 * the tabs and panes, new ones are appended to the tabs, and an otherwise empty view shows the
 * first session so a refresh lands on something.
 */
export function reconcileLayout(layout: TerminalLayout, sessionIds: string[]): TerminalLayout {
  const known = new Set(sessionIds);
  const order = [
    ...layout.order.filter((id) => known.has(id)),
    ...sessionIds.filter((id) => !layout.order.includes(id)),
  ];
  const next = normalize({ ...layout, order }, known);
  if (next.panes.every((id) => id === null) && order.length > 0) {
    const panes: Array<string | null> = [...next.panes];
    panes[next.focused] = order[0] as string;
    return { ...next, panes };
  }
  return next;
}

/** Shows `id` in the focused pane, or just focuses the pane that already shows it. */
export function selectSession(layout: TerminalLayout, id: string): TerminalLayout {
  const existing = layout.panes.indexOf(id);
  if (existing !== -1) return { ...layout, focused: existing };
  const panes = [...layout.panes];
  panes[layout.focused] = id;
  return {
    ...layout,
    panes,
    order: layout.order.includes(id) ? layout.order : [...layout.order, id],
  };
}

/** Changes the split; new panes take sessions that are not shown yet (in tab order). */
export function setSplit(layout: TerminalLayout, split: SplitKind): TerminalLayout {
  const count = paneCount(split);
  const panes = layout.panes.slice(0, count);
  while (panes.length < count) panes.push(null);
  const shown = new Set(panes.filter((id): id is string => id !== null));
  const spare = layout.order.filter((id) => !shown.has(id));
  for (let index = 0; index < panes.length; index += 1) {
    if (panes[index] === null && spare.length > 0) panes[index] = spare.shift() as string;
  }
  return { ...layout, split, panes, focused: Math.min(layout.focused, count - 1) };
}

/** Moves pane focus (wraps around). */
export function moveFocus(layout: TerminalLayout, delta: 1 | -1): TerminalLayout {
  const count = layout.panes.length;
  return { ...layout, focused: (layout.focused + delta + count) % count };
}

export function focusPane(layout: TerminalLayout, index: number): TerminalLayout {
  if (index < 0 || index >= layout.panes.length) return layout;
  return { ...layout, focused: index };
}

export function removeSession(layout: TerminalLayout, id: string): TerminalLayout {
  return {
    ...layout,
    order: layout.order.filter((entry) => entry !== id),
    panes: layout.panes.map((entry) => (entry === id ? null : entry)),
  };
}

/** Panes drawn on screen; a narrow screen shows only the focused one. */
export function visiblePanes(
  layout: TerminalLayout,
  narrow: boolean,
): Array<{ index: number; id: string | null }> {
  const all = layout.panes.map((id, index) => ({ index, id }));
  return narrow ? all.filter((pane) => pane.index === layout.focused) : all;
}

export const LAYOUT_STORAGE_KEY = 'dwp.terminals.layout.v1';

export function serializeLayout(layout: TerminalLayout): string {
  return JSON.stringify({
    v: 1,
    order: layout.order,
    split: layout.split,
    panes: layout.panes,
    focused: layout.focused,
  });
}

/** Reads a saved layout; anything malformed gives the empty layout instead of an error. */
export function parseLayout(raw: string | null): TerminalLayout {
  if (!raw) return emptyLayout();
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (value.v !== 1) return emptyLayout();
    const split = SPLIT_KINDS.includes(value.split as SplitKind)
      ? (value.split as SplitKind)
      : 'single';
    const strings = (list: unknown): string[] =>
      Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
    const order = strings(value.order);
    const rawPanes = Array.isArray(value.panes) ? value.panes : [];
    const panes = rawPanes
      .slice(0, paneCount(split))
      .map((item) => (typeof item === 'string' ? item : null));
    while (panes.length < paneCount(split)) panes.push(null);
    const focused = typeof value.focused === 'number' ? Math.trunc(value.focused) : 0;
    return {
      order,
      split,
      panes,
      focused: Math.min(Math.max(0, focused), panes.length - 1),
    };
  } catch {
    return emptyLayout();
  }
}

export function loadLayout(): TerminalLayout {
  try {
    return parseLayout(window.localStorage.getItem(LAYOUT_STORAGE_KEY));
  } catch {
    return emptyLayout();
  }
}

export function saveLayout(layout: TerminalLayout): void {
  try {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, serializeLayout(layout));
  } catch {
    // Storage may be blocked; the layout simply is not remembered.
  }
}

/** `/terminals/:id` → id (null for `/terminals`). */
export function terminalIdFromPath(pathname: string): string | null {
  const match = /^\/terminals\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1] as string);
  } catch {
    return null;
  }
}

// --- display settings -----------------------------------------------------------------------------

export type TerminalSettings = {
  /** Lines kept for scrolling back in the browser (the server keeps up to 10 000). */
  scrollback: number;
  fontSize: number;
  /** Selecting text copies it at once. */
  copyOnSelect: boolean;
  /** xterm's screen reader mode reads every output line aloud: opt in only. */
  screenReaderMode: boolean;
};

export const DEFAULT_SETTINGS: TerminalSettings = {
  scrollback: 5000,
  fontSize: 13,
  copyOnSelect: false,
  screenReaderMode: false,
};

export const SCROLLBACK_RANGE = { min: 500, max: 10_000 } as const;
export const FONT_SIZE_RANGE = { min: 10, max: 22 } as const;
export const SETTINGS_STORAGE_KEY = 'dwp.terminals.settings.v1';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function parseSettings(raw: string | null): TerminalSettings {
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof TerminalSettings, unknown>>;
    const number = (input: unknown, fallback: number, min: number, max: number) =>
      typeof input === 'number' && Number.isFinite(input)
        ? clamp(Math.round(input), min, max)
        : fallback;
    return {
      scrollback: number(
        value.scrollback,
        DEFAULT_SETTINGS.scrollback,
        SCROLLBACK_RANGE.min,
        SCROLLBACK_RANGE.max,
      ),
      fontSize: number(
        value.fontSize,
        DEFAULT_SETTINGS.fontSize,
        FONT_SIZE_RANGE.min,
        FONT_SIZE_RANGE.max,
      ),
      copyOnSelect: value.copyOnSelect === true,
      screenReaderMode: value.screenReaderMode === true,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function loadSettings(): TerminalSettings {
  try {
    return parseSettings(window.localStorage.getItem(SETTINGS_STORAGE_KEY));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: TerminalSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Not remembered; the settings still apply for this visit.
  }
}

// --- sessions -------------------------------------------------------------------------------------

/** Tab order: saved order first; sessions the layout does not know yet come in creation order. */
export function orderSessions(
  sessions: TerminalSessionDto[],
  order: string[],
): TerminalSessionDto[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const known = order.flatMap((id) => {
    const session = byId.get(id);
    return session ? [session] : [];
  });
  const rest = sessions
    .filter((session) => !order.includes(session.id))
    .sort((left, right) => left.createdAt - right.createdAt);
  return [...known, ...rest];
}

export type CloseKind = 'stop' | 'delete-output' | 'remove';

/**
 * What closing a session does (docs/19: DELETE): a running one stops its whole process tree; an
 * exited one that still holds output deletes that output for good; a lost one (no output left)
 * only drops its record.
 */
export function closeKind(
  session: Pick<TerminalSessionDto, 'state' | 'lastSeq' | 'exitCode'>,
): CloseKind {
  if (session.state === 'running') return 'stop';
  if (session.state === 'exited' && (session.lastSeq > 0 || session.exitCode !== null)) {
    return 'delete-output';
  }
  return 'remove';
}

/** Stopping processes and deleting saved output are both irreversible: they need a confirmation. */
export const needsCloseConfirmation = (
  session: Pick<TerminalSessionDto, 'state'> &
    Partial<Pick<TerminalSessionDto, 'lastSeq' | 'exitCode'>>,
): boolean => closeKind({ lastSeq: 0, exitCode: null, ...session }) !== 'remove';

export function sessionStateLabel(state: TerminalSessionDto['state']): string {
  switch (state) {
    case 'running':
      return translate('terminals.sessionState.running');
    case 'exited':
      return translate('terminals.sessionState.exited');
    case 'lost':
      return translate('terminals.sessionState.lost');
    case 'closed':
      return translate('terminals.sessionState.closed');
  }
}

/**
 * Status dot of a session tab: `live` is a running shell, `idle` one that has exited (its output
 * can still be read), `warn` one the backend lost, `off` a closed one.
 */
export type SessionDot = 'live' | 'idle' | 'warn' | 'off';

export function sessionDot(state: TerminalSessionDto['state']): SessionDot {
  switch (state) {
    case 'running':
      return 'live';
    case 'exited':
      return 'idle';
    case 'lost':
      return 'warn';
    case 'closed':
      return 'off';
  }
}

/** Parent directory and name prefix of a partly typed project-relative path (`apps/we`). */
export function splitDirectoryInput(input: string): { dir: string; prefix: string } {
  const cleaned = input.replaceAll('\\', '/').replace(/^\/+/, '');
  const slash = cleaned.lastIndexOf('/');
  if (slash === -1) return { dir: '', prefix: cleaned };
  return { dir: cleaned.slice(0, slash), prefix: cleaned.slice(slash + 1) };
}

// --- errors ---------------------------------------------------------------------------------------

export type TerminalErrorKind =
  'unavailable' | 'limit' | 'shell' | 'secret' | 'cwd' | 'conflict' | 'not_found' | 'generic';

export type TerminalErrorInfo = {
  kind: TerminalErrorKind;
  message: string;
  code: TerminalErrorCode | null;
  /** Variable names the server refused (secret-looking environment). */
  names: string[];
};

const SHELL_REASON = {
  executable_not_found: 'terminals.reason.executable_not_found',
  not_a_file: 'terminals.reason.not_a_file',
  not_executable: 'terminals.reason.not_executable',
} as const satisfies Record<string, MessageKey>;

export function shellReasonText(reason: string | null | undefined): string {
  if (!reason) return translate('terminals.reason.unknown');
  return reason in SHELL_REASON
    ? translate(SHELL_REASON[reason as keyof typeof SHELL_REASON])
    : reason;
}

function detailString(details: Record<string, unknown> | undefined, key: string): string | null {
  const value = details?.[key];
  return typeof value === 'string' ? value : null;
}

/** Turns any error from the terminal API into text the user can act on (never a raw code). */
export function describeTerminalError(error: unknown): TerminalErrorInfo {
  if (!(error instanceof ApiClientError)) {
    return {
      kind: 'generic',
      message: error instanceof Error ? error.message : translate('terminals.error.unknown'),
      code: null,
      names: [],
    };
  }
  const code = detailString(error.details, 'errorCode') as TerminalErrorCode | null;
  const base = { code, names: [] as string[] };
  switch (code) {
    case 'TERMINAL_PTY_UNAVAILABLE':
      return {
        ...base,
        kind: 'unavailable',
        message: translate('terminals.error.ptyUnavailable'),
      };
    case 'TERMINAL_UNSUPPORTED_PLATFORM':
      return {
        ...base,
        kind: 'unavailable',
        message: translate('terminals.error.unsupportedPlatform'),
      };
    case 'TERMINAL_LIMIT_REACHED': {
      const limit = error.details?.limit;
      return {
        ...base,
        kind: 'limit',
        message: `${
          typeof limit === 'number'
            ? translate('terminals.error.limit', { limit })
            : translate('terminals.error.limitUnknown')
        } ${translate('terminals.error.limitHint')}`,
      };
    }
    case 'TERMINAL_SHELL_UNAVAILABLE': {
      const executable = detailString(error.details, 'executable');
      const reason = shellReasonText(detailString(error.details, 'reason'));
      return {
        ...base,
        kind: 'shell',
        message: executable
          ? translate('terminals.error.shellUnavailable', { executable, reason })
          : translate('terminals.error.shellUnavailableAnon', { reason }),
      };
    }
    case 'TERMINAL_NO_SHELL':
      return {
        ...base,
        kind: 'shell',
        message: translate('terminals.error.noShell'),
      };
    case 'TERMINAL_SPAWN_FAILED':
      return {
        ...base,
        kind: 'shell',
        message: detailString(error.details, 'executable')
          ? translate('terminals.error.spawnFailed', {
              executable: detailString(error.details, 'executable') as string,
            })
          : translate('terminals.error.spawnFailedAnon'),
      };
    case 'TERMINAL_PROFILE_SECRET_ENV': {
      const names = Array.isArray(error.details?.names)
        ? (error.details?.names as unknown[]).filter(
            (item): item is string => typeof item === 'string',
          )
        : [];
      return {
        code,
        names,
        kind: 'secret',
        message: translate('terminals.error.secretEnv', {
          names: names.length > 0 ? `: ${names.join(', ')}` : '',
        }),
      };
    }
    case 'TERMINAL_PROFILE_INVALID':
      return {
        ...base,
        kind: 'generic',
        message: translate('terminals.error.profileInvalid', { message: error.message }),
      };
    case 'TERMINAL_PROFILE_NAME_CONFLICT':
      return {
        ...base,
        kind: 'conflict',
        message: translate('terminals.error.nameConflict'),
      };
    case 'TERMINAL_CWD_NOT_ALLOWED':
      return {
        ...base,
        kind: 'cwd',
        message: translate('terminals.error.cwdNotAllowed'),
      };
    case 'TERMINAL_CWD_INVALID':
      return {
        ...base,
        kind: 'cwd',
        message: translate('terminals.error.cwdInvalid'),
      };
    case 'TERMINAL_NOT_FOUND':
      return { ...base, kind: 'not_found', message: translate('terminals.error.notFound') };
    case 'TERMINAL_PROFILE_NOT_FOUND':
      return {
        ...base,
        kind: 'not_found',
        message: translate('terminals.error.profileNotFound'),
      };
    case 'TERMINAL_PROJECT_NOT_FOUND':
      return {
        ...base,
        kind: 'not_found',
        message: translate('terminals.error.projectNotFound'),
      };
    case 'TERMINAL_NOT_RUNNING':
      return {
        ...base,
        kind: 'conflict',
        message: translate('terminals.error.notRunning'),
      };
    case 'TERMINAL_OUTPUT_UNAVAILABLE':
      return {
        ...base,
        kind: 'conflict',
        message: translate('terminals.error.outputUnavailable'),
      };
    case 'SHUTTING_DOWN':
      return {
        ...base,
        kind: 'unavailable',
        message: translate('terminals.error.shuttingDown'),
      };
    default:
      return { ...base, kind: 'generic', message: error.message };
  }
}

/** Whether the whole screen should explain that terminals cannot run here. */
export const isTerminalUnavailable = (info: TerminalErrorInfo): boolean =>
  info.kind === 'unavailable' && info.code !== 'SHUTTING_DOWN';

// --- profile form ---------------------------------------------------------------------------------

export type EnvRow = { name: string; value: string };

/** One argument per line; empty lines are ignored. */
export function argsFromText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export const argsToText = (args: string[]): string => args.join('\n');

/** Rows with a blank name are dropped; a repeated name keeps its last value. */
export function envFromRows(rows: EnvRow[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const row of rows) {
    const name = row.name.trim();
    if (name.length > 0) env[name] = row.value ?? '';
  }
  return env;
}

export const envToRows = (env: Record<string, string>): EnvRow[] =>
  Object.entries(env).map(([name, value]) => ({ name, value }));

export const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
