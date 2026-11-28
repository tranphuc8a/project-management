import type { RealtimeEnvelope } from '@dwp/contracts';
import { ensureSession } from './client';

/**
 * Small same-origin WebSocket client for `/ws`.
 *
 * - Topics are refcounted; the socket opens with the first subscriber and closes shortly after
 *   the last one leaves.
 * - Every topic keeps its own `seq`. After a reconnect the client sends `resume {afterSeq}`;
 *   a seq gap, a `resync_required` answer or a changed backend `bootId` is reported through
 *   `onResync` so the consumer can catch up over REST (e.g. `GET …/output?afterSeq=`).
 * - Reconnects use exponential backoff. REST polling remains the fallback while disconnected;
 *   consumers read `getStatus()` / `onStatus()` to decide.
 */

export type RealtimeStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting';
export type ResyncReason = 'gap' | 'resync_required' | 'server_restart';

/** Soft error frame (`{type:'error', topic, code, message}`): not an envelope; the socket stays open. */
export type TopicErrorFrame = { type: 'error'; topic: string; code: string; message: string };

/**
 * Raw topics (terminals) own their cursor: the client neither de-duplicates nor gap-checks their
 * envelope `seq` (it is not the hub's), and on every (re)connect asks the consumer where to
 * resume (`0` = a full `subscribe`).
 */
export type RawTopicOptions = {
  getResumeSeq: () => number;
  onError?: (frame: TopicErrorFrame) => void;
};

export type TopicHandlers = {
  onEvent: (event: RealtimeEnvelope) => void;
  onResync?: (reason: ResyncReason) => void;
  raw?: RawTopicOptions;
};

/** Minimal slice of the browser WebSocket the client relies on (also what tests fake). */
export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type RealtimeClientOptions = {
  url?: string;
  createSocket?: (url: string) => SocketLike;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** How long the socket stays open after the last unsubscribe. */
  idleCloseMs?: number;
  pingIntervalMs?: number;
  /** A connection must stay open this long before the reconnect backoff resets. */
  stableAfterMs?: number;
};

const OPEN = 1;

export type SeqVerdict = 'next' | 'duplicate' | 'gap';

/** Compares an incoming per-topic seq with the last one seen (0 = nothing seen yet). */
export function classifySeq(lastSeq: number, incoming: number): SeqVerdict {
  if (lastSeq === 0) return 'next';
  if (incoming <= lastSeq) return 'duplicate';
  return incoming === lastSeq + 1 ? 'next' : 'gap';
}

/** Exponential backoff: base, 2*base, 4*base … capped at `max`. `attempt` starts at 0. */
export function backoffDelay(attempt: number, base = 500, max = 15_000): number {
  return Math.min(max, base * 2 ** Math.max(0, attempt));
}

function defaultUrl(): string {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${window.location.host}/ws`;
}

type TopicEntry = {
  handlers: Set<TopicHandlers>;
  lastSeq: number;
  sent: boolean;
  raw: RawTopicOptions | null;
};

function isEnvelope(value: unknown): value is RealtimeEnvelope {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.seq === 'number' &&
    typeof candidate.topic === 'string' &&
    typeof candidate.type === 'string'
  );
}

export class RealtimeClient {
  private readonly options: Required<Omit<RealtimeClientOptions, 'url' | 'createSocket'>> &
    Pick<RealtimeClientOptions, 'url' | 'createSocket'>;
  private readonly topics = new Map<string, TopicEntry>();
  private readonly statusListeners = new Set<() => void>();
  private socket: SocketLike | null = null;
  private status: RealtimeStatus = 'idle';
  private attempt = 0;
  private bootId: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: RealtimeClientOptions = {}) {
    this.options = {
      baseDelayMs: 500,
      maxDelayMs: 15_000,
      idleCloseMs: 2_000,
      pingIntervalMs: 25_000,
      stableAfterMs: 3_000,
      ...options,
    };
  }

  getStatus = (): RealtimeStatus => this.status;

  onStatus(listener: () => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  subscribe(topic: string, handlers: TopicHandlers): () => void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    let entry = this.topics.get(topic);
    if (!entry) {
      entry = { handlers: new Set(), lastSeq: 0, sent: false, raw: handlers.raw ?? null };
      this.topics.set(topic, entry);
    }
    entry.handlers.add(handlers);
    if (this.socket?.readyState === OPEN) this.sendTopic(topic, entry);
    else if (!this.socket && !this.reconnectTimer) this.connect();

    return () => {
      const current = this.topics.get(topic);
      if (!current) return;
      current.handlers.delete(handlers);
      if (current.handlers.size > 0) return;
      this.topics.delete(topic);
      if (this.socket?.readyState === OPEN && current.sent) {
        this.socket.send(JSON.stringify({ type: 'unsubscribe', topic }));
      }
      if (this.topics.size === 0) this.scheduleIdleClose();
    };
  }

  /** Sends a client message when the socket is open; false means nothing was sent. */
  send(message: Record<string, unknown>): boolean {
    if (this.socket?.readyState !== OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  /** Asks the server for a fresh attach (`resume` from the consumer's cursor) of a raw topic. */
  resubscribe(topic: string): void {
    const entry = this.topics.get(topic);
    if (!entry) return;
    entry.sent = false;
    this.sendTopic(topic, entry);
  }

  /** Closes the socket for good (no reconnect) and forgets all topic state. */
  close(): void {
    this.clearTimers();
    this.topics.clear();
    this.bootId = null;
    this.teardownSocket();
    this.attempt = 0;
    this.setStatus('idle');
  }

  private sessionPending = false;

  private connect(): void {
    // A retry stays "reconnecting" until the socket actually opens.
    this.setStatus(this.status === 'reconnecting' ? 'reconnecting' : 'connecting');
    if (this.options.createSocket) {
      this.openSocket();
      return;
    }
    // The WebSocket upgrade cannot recover from a 401 like REST calls do, so make sure the
    // local session exists first (a fresh browser opens the socket before any REST call).
    if (this.sessionPending) return;
    this.sessionPending = true;
    void ensureSession()
      .catch(() => undefined)
      .then(() => {
        this.sessionPending = false;
        if (this.topics.size > 0 && !this.socket) this.openSocket();
      });
  }

  private openSocket(): void {
    const url = this.options.url ?? defaultUrl();
    let socket: SocketLike;
    try {
      socket = this.options.createSocket
        ? this.options.createSocket(url)
        : (new WebSocket(url) as unknown as SocketLike);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      // Only a connection that survives for a while resets the backoff, so a server that
      // accepts and immediately drops sockets cannot cause a reconnect storm.
      this.stableTimer = setTimeout(() => {
        this.attempt = 0;
      }, this.options.stableAfterMs);
      this.setStatus('connected');
      for (const entry of this.topics.values()) entry.sent = false;
      for (const [topic, entry] of this.topics) this.sendTopic(topic, entry);
      this.pingTimer = setInterval(() => {
        if (socket.readyState === OPEN) socket.send(JSON.stringify({ type: 'ping' }));
      }, this.options.pingIntervalMs);
    };
    socket.onmessage = (event) => {
      if (this.socket === socket) this.handleMessage(event.data);
    };
    socket.onerror = () => {
      // The close event that follows drives reconnection.
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.clearPing();
      for (const entry of this.topics.values()) entry.sent = false;
      if (this.topics.size === 0) this.setStatus('idle');
      else this.scheduleReconnect();
    };
  }

  private sendTopic(topic: string, entry: TopicEntry): void {
    if (!this.socket || this.socket.readyState !== OPEN || entry.sent) return;
    entry.sent = true;
    const resumeSeq = entry.raw ? entry.raw.getResumeSeq() : entry.lastSeq;
    const message =
      resumeSeq > 0 ? { type: 'resume', topic, afterSeq: resumeSeq } : { type: 'subscribe', topic };
    this.socket.send(JSON.stringify(message));
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof message !== 'object' || message === null) return;
    const record = message as Record<string, unknown>;

    if (record.type === 'resync_required' && typeof record.topic === 'string') {
      const entry = this.topics.get(record.topic);
      if (entry) {
        // The next event becomes the new baseline.
        entry.lastSeq = 0;
        this.notifyResync(entry, 'resync_required');
      }
      return;
    }
    if (record.type === 'error' && typeof record.topic === 'string') {
      this.topics.get(record.topic)?.raw?.onError?.(record as unknown as TopicErrorFrame);
      return;
    }
    if (!isEnvelope(message)) return;

    if (message.topic === 'system' && message.type === 'server.hello') {
      this.handleHello(message);
      return;
    }
    const entry = this.topics.get(message.topic);
    if (!entry) return;
    if (entry.raw) {
      for (const handlers of [...entry.handlers]) handlers.onEvent(message);
      return;
    }
    const verdict = classifySeq(entry.lastSeq, message.seq);
    if (verdict === 'duplicate') return;
    entry.lastSeq = message.seq;
    for (const handlers of [...entry.handlers]) handlers.onEvent(message);
    if (verdict === 'gap') this.notifyResync(entry, 'gap');
  }

  private handleHello(event: RealtimeEnvelope): void {
    const bootId = (event.data as { bootId?: unknown } | null)?.bootId;
    if (typeof bootId !== 'string') return;
    const restarted = this.bootId !== null && this.bootId !== bootId;
    this.bootId = bootId;
    if (!restarted) return;
    // New backend process: every per-topic seq restarted from 1.
    for (const entry of this.topics.values()) {
      if (entry.raw) continue; // the consumer's cursor; the server reports what it cannot resume
      entry.lastSeq = 0;
      this.notifyResync(entry, 'server_restart');
    }
  }

  private notifyResync(entry: TopicEntry, reason: ResyncReason): void {
    for (const handlers of [...entry.handlers]) handlers.onResync?.(reason);
  }

  private scheduleReconnect(): void {
    this.setStatus('reconnecting');
    if (this.reconnectTimer) return;
    const delay = backoffDelay(this.attempt, this.options.baseDelayMs, this.options.maxDelayMs);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.topics.size > 0 && !this.socket) this.connect();
      else if (this.topics.size === 0) this.setStatus('idle');
    }, delay);
  }

  private scheduleIdleClose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.topics.size === 0) this.close();
    }, this.options.idleCloseMs);
  }

  private teardownSocket(): void {
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    try {
      socket.close(1000);
    } catch {
      // Already closed.
    }
  }

  private clearPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.pingTimer = null;
    this.stableTimer = null;
  }

  private clearTimers(): void {
    this.clearPing();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.reconnectTimer = null;
    this.idleTimer = null;
  }

  private setStatus(next: RealtimeStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const listener of [...this.statusListeners]) listener();
  }
}

let shared: RealtimeClient | null = null;

/** Process-wide client used by the hooks in `useRealtime.ts`. */
export function getRealtimeClient(): RealtimeClient {
  shared ??= new RealtimeClient();
  return shared;
}
