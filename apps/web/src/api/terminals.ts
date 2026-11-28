import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type {
  ApiDataResponse,
  ApiErrorResponse,
  CreateTerminalProfileRequest,
  OpenTerminalRequest,
  ShellDetectResultDto,
  TerminalAttachDto,
  TerminalProfileDto,
  TerminalProfileListDto,
  TerminalSessionDto,
  TerminalSessionListDto,
  UpdateTerminalProfileRequest,
} from '@dwp/contracts';
import { ApiClientError, apiRequest, ensureSession } from './client';
import { getRealtimeClient } from './realtime';
import { useRealtimeStatus } from './useRealtime';
import {
  applyOutput,
  applySnapshot,
  deriveConnection,
  describeSocketError,
  initialStreamState,
  InputQueue,
  shouldShowNotice,
  type SinkAction,
  type StreamState,
  type TerminalConnection,
} from './terminal-stream';

// --- REST -----------------------------------------------------------------------------------------

export type TerminalListParams = { includeClosed?: boolean; projectId?: string };

export const terminalKeys = {
  all: ['terminals'] as const,
  sessionsAll: ['terminals', 'sessions'] as const,
  sessions: (params: TerminalListParams = {}) => ['terminals', 'sessions', params] as const,
  profiles: ['terminals', 'profiles'] as const,
  shells: ['terminals', 'shells'] as const,
};

const seg = encodeURIComponent;
const json = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, body: JSON.stringify(body) };

async function unwrap<T>(request: Promise<ApiDataResponse<T>>): Promise<T> {
  return (await request).data;
}

export async function listTerminalSessions(
  params: TerminalListParams = {},
): Promise<TerminalSessionDto[]> {
  const query = new URLSearchParams();
  if (params.includeClosed) query.set('includeClosed', 'true');
  if (params.projectId) query.set('projectId', params.projectId);
  const suffix = query.size > 0 ? `?${query.toString()}` : '';
  const data = await unwrap(
    apiRequest<ApiDataResponse<TerminalSessionListDto>>(`/terminals${suffix}`),
  );
  return data.sessions;
}

export const openTerminalSession = (body: OpenTerminalRequest) =>
  unwrap(apiRequest<ApiDataResponse<TerminalSessionDto>>('/terminals', json('POST', body)));

export const renameTerminalSession = (id: string, name: string) =>
  unwrap(
    apiRequest<ApiDataResponse<TerminalSessionDto>>(
      `/terminals/${seg(id)}`,
      json('PATCH', { name }),
    ),
  );

/** Running: stops the whole process tree and keeps the record as `closed`. Otherwise: dismisses. */
export const closeTerminalSession = (id: string) =>
  unwrap(apiRequest<ApiDataResponse<TerminalSessionDto>>(`/terminals/${seg(id)}`, json('DELETE')));

export const resizeTerminalSession = (id: string, cols: number, rows: number) =>
  unwrap(
    apiRequest<ApiDataResponse<TerminalSessionDto>>(
      `/terminals/${seg(id)}/resize`,
      json('POST', { cols, rows }),
    ),
  );

export const getTerminalSnapshot = (id: string, afterSeq?: number) =>
  unwrap(
    apiRequest<ApiDataResponse<TerminalAttachDto>>(
      `/terminals/${seg(id)}/snapshot${afterSeq === undefined ? '' : `?afterSeq=${afterSeq}`}`,
    ),
  );

export const listTerminalShells = () =>
  unwrap(apiRequest<ApiDataResponse<ShellDetectResultDto>>('/terminals/shells'));

export async function listTerminalProfiles(): Promise<TerminalProfileDto[]> {
  const data = await unwrap(
    apiRequest<ApiDataResponse<TerminalProfileListDto>>('/terminal-profiles'),
  );
  return data.profiles;
}

export const createTerminalProfile = (body: CreateTerminalProfileRequest) =>
  unwrap(apiRequest<ApiDataResponse<TerminalProfileDto>>('/terminal-profiles', json('POST', body)));

export const updateTerminalProfile = (id: string, body: UpdateTerminalProfileRequest) =>
  unwrap(
    apiRequest<ApiDataResponse<TerminalProfileDto>>(
      `/terminal-profiles/${seg(id)}`,
      json('PATCH', body),
    ),
  );

export const deleteTerminalProfile = (id: string) =>
  apiRequest<undefined>(`/terminal-profiles/${seg(id)}`, json('DELETE'));

export const setDefaultTerminalProfile = (id: string) =>
  unwrap(
    apiRequest<ApiDataResponse<TerminalProfileDto>>(
      `/terminal-profiles/${seg(id)}/default`,
      json('POST'),
    ),
  );

export type TerminalLogFile = { text: string; truncated: boolean; filename: string };

async function logRequest(id: string, raw: boolean): Promise<Response> {
  return fetch(`/api/v1/terminals/${seg(id)}/log?raw=${raw ? 'true' : 'false'}`, {
    credentials: 'same-origin',
  });
}

/** The log is plain text, not `{data}`: fetched here so a 409 surfaces as an error, not a download. */
export async function fetchTerminalLog(id: string, raw = false): Promise<TerminalLogFile> {
  let response = await logRequest(id, raw);
  if (response.status === 401) {
    await ensureSession();
    response = await logRequest(id, raw);
  }
  if (!response.ok) {
    try {
      const body = (await response.json()) as Partial<ApiErrorResponse>;
      if (body.error) {
        throw new ApiClientError(
          response.status,
          body.error.code,
          body.error.message,
          body.error.details,
          body.error.requestId,
        );
      }
    } catch (error) {
      if (error instanceof ApiClientError) throw error;
    }
    throw new ApiClientError(
      response.status,
      'INTERNAL_ERROR',
      `Yêu cầu thất bại (HTTP ${response.status}).`,
    );
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const match = /filename="?([^";]+)"?/.exec(disposition);
  return {
    text: await response.text(),
    truncated: response.headers.get('x-terminal-truncated') === 'true',
    filename: match?.[1] ?? `terminal-${id}.log`,
  };
}

/** Hands a text file to the browser as a download. */
export function saveTextFile(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- one terminal over the WebSocket --------------------------------------------------------------

/** Where terminal output goes: the xterm instance of the pane (or a fake in tests). */
export type TerminalSink = { reset: () => void; write: (data: string, replay?: boolean) => void };

export type TerminalNotice = { id: number; kind: 'error' | 'info'; message: string };

export type TerminalSessionView = {
  connection: TerminalConnection;
  session: TerminalSessionDto | null;
  /** Older output was cut by the scrollback limit. */
  truncated: boolean;
  droppedBytes: number;
  paused: boolean;
  notice: TerminalNotice | null;
  sendInput: (data: string) => void;
  sendResize: (cols: number, rows: number) => void;
  setPaused: (paused: boolean) => void;
  dismissNotice: () => void;
  dismissTruncated: () => void;
};

type ViewState = {
  session: TerminalSessionDto | null;
  attached: boolean;
  everAttached: boolean;
  truncated: boolean;
  droppedBytes: number;
};

const EMPTY_VIEW: ViewState = {
  session: null,
  attached: false,
  everAttached: false,
  truncated: false,
  droppedBytes: 0,
};

function isAttachPayload(value: unknown): value is TerminalAttachDto {
  if (typeof value !== 'object' || value === null) return false;
  const { session, snapshot } = value as Record<string, unknown>;
  return (
    typeof session === 'object' &&
    session !== null &&
    typeof snapshot === 'object' &&
    snapshot !== null &&
    typeof (snapshot as Record<string, unknown>).data === 'string' &&
    typeof (snapshot as Record<string, unknown>).lastSeq === 'number'
  );
}

/**
 * Attaches to `terminal:<id>`: the first attach is a `subscribe` (whole retained scrollback), every
 * reconnect a `resume {afterSeq}` from the last line written. Frames are applied through the pure
 * rules in `terminal-stream.ts`, so a reconnect neither repeats nor loses a line. Input is queued
 * and rate-limited; it is discarded (with a notice) whenever the terminal is not live.
 *
 * `sink` is the xterm instance; the hook (re)attaches whenever it changes.
 */
export function useTerminalSession(
  sessionId: string,
  sink: TerminalSink | null,
): TerminalSessionView {
  const socketStatus = useRealtimeStatus();
  const queryClient = useQueryClient();
  const [view, setView] = useState<ViewState>(EMPTY_VIEW);
  const [paused, setPausedState] = useState(false);
  const [notice, setNotice] = useState<TerminalNotice | null>(null);

  const streamRef = useRef<StreamState>(initialStreamState());
  const viewRef = useRef<ViewState>(EMPTY_VIEW);
  const pausedRef = useRef(false);
  const sizeRef = useRef<{ cols: number; rows: number } | null>(null);
  const queueRef = useRef<InputQueue | null>(null);
  const noticeCounter = useRef(0);
  const topic = `terminal:${sessionId}`;

  const patchView = useCallback((patch: Partial<ViewState>) => {
    viewRef.current = { ...viewRef.current, ...patch };
    setView(viewRef.current);
  }, []);

  const lastNotice = useRef<{ message: string; at: number } | null>(null);
  const pushNotice = useCallback((kind: TerminalNotice['kind'], message: string) => {
    const now = Date.now();
    // A held key or a burst of typing must not remount the alert (and re-announce it) every time.
    if (!shouldShowNotice(lastNotice.current, message, now)) return;
    lastNotice.current = { message, at: now };
    noticeCounter.current += 1;
    setNotice({ id: noticeCounter.current, kind, message });
  }, []);

  const sendResizeNow = useCallback(
    (cols: number, rows: number) => {
      getRealtimeClient().send({ type: 'terminal_resize', topic, cols, rows });
    },
    [topic],
  );

  useEffect(() => {
    if (!sink) return undefined;
    const client = getRealtimeClient();
    streamRef.current = initialStreamState();
    viewRef.current = EMPTY_VIEW;
    pausedRef.current = false;
    setView(EMPTY_VIEW);
    setPausedState(false);
    setNotice(null);

    const queue = new InputQueue({
      send: (chunk) => client.send({ type: 'terminal_input', topic, data: chunk }),
      onDrop: (reason) =>
        pushNotice(
          'error',
          reason === 'overflow'
            ? 'Đoạn dán quá lớn nên không được gửi.'
            : 'Mất kết nối khi đang gửi: phần phím chưa gửi đã bị bỏ để không chạy lại sau này.',
        ),
    });
    queueRef.current = queue;

    const apply = (actions: SinkAction[]) => {
      for (const action of actions) {
        if (action.type === 'reset') sink.reset();
        else sink.write(action.data, action.replay === true);
      }
    };

    const syncSession = (next: TerminalSessionDto) => {
      const previous = viewRef.current.session;
      patchView({ session: next });
      if (!previous || previous.state !== next.state || previous.name !== next.name) {
        void queryClient.invalidateQueries({ queryKey: terminalKeys.sessionsAll });
      }
    };

    const unsubscribe = client.subscribe(topic, {
      onEvent: (event) => {
        const data = event.data as unknown;
        if (event.type === 'terminal.snapshot') {
          if (!isAttachPayload(data)) return;
          const result = applySnapshot(streamRef.current, data);
          streamRef.current = result.state;
          apply(result.actions);
          patchView({
            attached: true,
            everAttached: true,
            truncated: result.state.truncated,
            droppedBytes: result.state.droppedBytes,
          });
          syncSession(data.session);
          const size = sizeRef.current;
          if (
            size &&
            data.session.state === 'running' &&
            (data.session.cols !== size.cols || data.session.rows !== size.rows)
          ) {
            sendResizeNow(size.cols, size.rows);
          }
        } else if (event.type === 'terminal.output') {
          const output = data as { seq?: unknown; data?: unknown };
          if (typeof output.seq !== 'number' || typeof output.data !== 'string') return;
          const result = applyOutput(
            streamRef.current,
            { seq: output.seq, data: output.data },
            { paused: pausedRef.current },
          );
          streamRef.current = result.state;
          apply(result.actions);
          if (result.gap) client.resubscribe(topic);
        } else if (event.type === 'terminal.state') {
          const payload = data as { session?: TerminalSessionDto };
          if (payload.session) syncSession(payload.session);
        } else if (event.type === 'terminal.exit') {
          const payload = data as { exitCode?: number | null; signal?: string | null };
          const current = viewRef.current.session;
          if (current) {
            syncSession({
              ...current,
              state: 'exited',
              exitCode: payload.exitCode ?? null,
              exitSignal: payload.signal ?? null,
            });
          }
        }
      },
      raw: {
        getResumeSeq: () => streamRef.current.lastSeq,
        onError: (frame) => pushNotice('error', describeSocketError(frame.code)),
      },
    });

    return () => {
      unsubscribe();
      queue.dispose();
      queueRef.current = null;
    };
  }, [sink, topic, patchView, pushNotice, queryClient, sendResizeNow]);

  // A dropped socket invalidates the attach: the next snapshot (after `resume`) makes it live again.
  useEffect(() => {
    if (socketStatus === 'connected') return;
    if (!viewRef.current.attached) return;
    streamRef.current = { ...streamRef.current, attached: false };
    patchView({ attached: false });
  }, [socketStatus, patchView]);

  const connection = deriveConnection({
    session: view.session,
    attached: view.attached,
    everAttached: view.everAttached,
    socket: socketStatus,
  });
  const connectionRef = useRef(connection);
  connectionRef.current = connection;

  const sendInput = useCallback(
    (data: string) => {
      const current = connectionRef.current;
      if (current !== 'live') {
        // While reconnecting the banner already says keys are not sent; no extra alert per key.
        if (current === 'reconnecting') return;
        pushNotice(
          'error',
          current === 'connecting'
            ? 'Đang kết nối nên phím chưa được gửi.'
            : 'Phiên đã kết thúc nên không nhận phím.',
        );
        return;
      }
      queueRef.current?.push(data);
    },
    [pushNotice],
  );

  const sendResize = useCallback(
    (cols: number, rows: number) => {
      sizeRef.current = { cols, rows };
      const current = viewRef.current;
      if (current.attached && current.session?.state === 'running') sendResizeNow(cols, rows);
    },
    [sendResizeNow],
  );

  const setPaused = useCallback(
    (next: boolean) => {
      pausedRef.current = next;
      setPausedState(next);
      // Output skipped while paused comes back from the server scrollback, in order.
      if (!next) getRealtimeClient().resubscribe(topic);
    },
    [topic],
  );

  return useMemo(
    () => ({
      connection,
      session: view.session,
      truncated: view.truncated,
      droppedBytes: view.droppedBytes,
      paused,
      notice,
      sendInput,
      sendResize,
      setPaused,
      dismissNotice: () => setNotice(null),
      dismissTruncated: () => patchView({ truncated: false }),
    }),
    [connection, view, paused, notice, sendInput, sendResize, setPaused, patchView],
  );
}
