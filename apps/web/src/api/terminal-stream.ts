import type { TerminalAttachDto, TerminalSessionDto } from '@dwp/contracts';
import type { RealtimeStatus } from './realtime';

/**
 * Pure logic of one terminal view: how snapshot / output frames become writes into the terminal
 * without losing or repeating a line (docs/19-terminals-contract.md, "Quy tắc client"), the
 * connection state shown to the user, and the outgoing input queue (chunking + rate limit).
 * No DOM, no React: everything here is unit-tested.
 */

export const TERMINAL_INPUT_MAX_CHARS = 64 * 1024;
export const TERMINAL_INPUT_MAX_BYTES = 64 * 1024;

// --- incoming frames ------------------------------------------------------------------------------

export type StreamState = {
  /** Newest output seq already written into the terminal (the resume cursor). */
  lastSeq: number;
  /** A snapshot of the current attach has been applied; output is only valid after that. */
  attached: boolean;
  /** Part of the old output was dropped by the server scrollback (shown as a note). */
  truncated: boolean;
  droppedBytes: number;
};

/** `replay` marks text from a snapshot: the terminal must not answer its queries back to the PTY. */
export type SinkAction = { type: 'reset' } | { type: 'write'; data: string; replay?: boolean };

export const initialStreamState = (): StreamState => ({
  lastSeq: 0,
  attached: false,
  truncated: false,
  droppedBytes: 0,
});

export type FrameResult = { state: StreamState; actions: SinkAction[] };

/**
 * `terminal.snapshot`: `reset` clears the screen first; `data` is written; the cursor becomes the
 * snapshot's `lastSeq`. A snapshot never moves the cursor backwards unless it says `reset`.
 */
export function applySnapshot(state: StreamState, attach: TerminalAttachDto): FrameResult {
  const { snapshot } = attach;
  const actions: SinkAction[] = [];
  if (snapshot.reset) actions.push({ type: 'reset' });
  if (snapshot.data.length > 0) actions.push({ type: 'write', data: snapshot.data, replay: true });
  return {
    state: {
      lastSeq: snapshot.reset ? snapshot.lastSeq : Math.max(state.lastSeq, snapshot.lastSeq),
      attached: true,
      truncated: snapshot.reset ? snapshot.truncated : state.truncated || snapshot.truncated,
      droppedBytes: snapshot.droppedBytes,
    },
    actions,
  };
}

export type OutputResult = FrameResult & {
  /** `seq` skipped ahead of the cursor: ask the server to resend from the cursor. */
  gap: boolean;
};

/**
 * `terminal.output`: already-seen seq is dropped; otherwise the text is written and the cursor
 * moves. While `paused` nothing is written and the cursor stays: resuming re-attaches from it, so
 * the server scrollback (not a client buffer) supplies what was skipped.
 */
export function applyOutput(
  state: StreamState,
  output: { seq: number; data: string },
  options: { paused?: boolean } = {},
): OutputResult {
  if (!state.attached || output.seq <= state.lastSeq || options.paused) {
    return { state, actions: [], gap: false };
  }
  return {
    state: { ...state, lastSeq: output.seq },
    actions: output.data.length > 0 ? [{ type: 'write', data: output.data }] : [],
    gap: output.seq > state.lastSeq + 1,
  };
}

// --- connection state -----------------------------------------------------------------------------

export type TerminalConnection =
  'connecting' | 'live' | 'reconnecting' | 'exited' | 'closed' | 'lost';

/**
 * What the user is told about one terminal. The session state wins (a lost / exited terminal is
 * never "reconnecting"); otherwise it follows the socket, and a socket that came back but has not
 * delivered its snapshot yet is still "reconnecting".
 */
export function deriveConnection(input: {
  session: Pick<TerminalSessionDto, 'state'> | null;
  attached: boolean;
  everAttached: boolean;
  socket: RealtimeStatus;
}): TerminalConnection {
  const state = input.session?.state;
  if (state === 'lost') return 'lost';
  if (state === 'exited') return 'exited';
  if (state === 'closed') return 'closed';
  if (input.attached && input.socket === 'connected') return 'live';
  return input.everAttached ? 'reconnecting' : 'connecting';
}

export const CONNECTION_LABEL: Record<TerminalConnection, string> = {
  connecting: 'Đang kết nối',
  live: 'Đang chạy',
  reconnecting: 'Đang nối lại',
  exited: 'Đã thoát',
  closed: 'Đã đóng',
  lost: 'Không khôi phục được',
};

/** The same notice repeated within this window is not shown again (no flashing alert per key). */
export const NOTICE_DEDUPE_MS = 5000;

/** Whether a notice should replace the one on screen: new text, or the old one has aged out. */
export function shouldShowNotice(
  last: { message: string; at: number } | null,
  message: string,
  now: number,
  windowMs = NOTICE_DEDUPE_MS,
): boolean {
  return !last || last.message !== message || now - last.at >= windowMs;
}

/** Soft error frame codes (`TerminalSocketErrorCode`) in plain language. */
export function describeSocketError(code: string): string {
  switch (code) {
    case 'RATE_LIMITED':
      return 'Gửi phím quá nhanh, một phần đã bị bỏ qua. Hãy dán ít hơn hoặc chờ một chút.';
    case 'SESSION_NOT_RUNNING':
      return 'Phiên đã kết thúc nên không nhận thêm phím hay thay đổi kích thước.';
    case 'SESSION_NOT_FOUND':
      return 'Phiên này không còn trên máy chủ.';
    case 'NOT_SUBSCRIBED':
      return 'Chưa gắn vào phiên, thao tác chưa được gửi. Đang nối lại.';
    case 'INVALID_INPUT':
    case 'INVALID_SIZE':
      return 'Máy chủ từ chối dữ liệu vừa gửi.';
    case 'TOO_MANY_TERMINALS':
      return 'Đang xem quá nhiều terminal cùng lúc (tối đa 32 mỗi kết nối).';
    default:
      return 'Máy chủ báo lỗi terminal.';
  }
}

// --- outgoing input -------------------------------------------------------------------------------

function utf8Length(codePoint: number): number {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
}

/**
 * Splits text into messages of at most `maxBytes` UTF-8 bytes and `maxChars` characters, never
 * inside a surrogate pair. Concatenating the result gives back the input.
 */
export function splitInput(
  data: string,
  maxBytes = TERMINAL_INPUT_MAX_BYTES,
  maxChars = TERMINAL_INPUT_MAX_CHARS,
): string[] {
  const chunks: string[] = [];
  let start = 0;
  let bytes = 0;
  let index = 0;
  while (index < data.length) {
    const codePoint = data.codePointAt(index) as number;
    const width = codePoint > 0xffff ? 2 : 1;
    const size = utf8Length(codePoint);
    if (index > start && (bytes + size > maxBytes || index + width - start > maxChars)) {
      chunks.push(data.slice(start, index));
      start = index;
      bytes = 0;
    }
    bytes += size;
    index += width;
  }
  if (start < data.length) chunks.push(data.slice(start));
  return chunks;
}

export type InputQueueOptions = {
  /** Sends one message; false = the socket is not open and nothing was sent. */
  send: (chunk: string) => boolean;
  /** Called when queued input is thrown away instead of sent. */
  onDrop?: (reason: 'offline' | 'overflow', droppedChars: number) => void;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  maxChunkBytes?: number;
  /** Stay below the server limit (400 burst / 200 per second; 1 Mi chars). */
  messagesPerSecond?: number;
  burstMessages?: number;
  charsPerSecond?: number;
  burstChars?: number;
  /** More pending text than this is refused rather than queued without bound. */
  maxPendingChars?: number;
};

/**
 * Token-bucket sender: pasted text becomes ordered messages that respect the server's rate limit,
 * so a big paste is delivered completely instead of being dropped with `RATE_LIMITED`. When the
 * socket is not open the queue is discarded (typing must never replay later into a shell).
 */
export class InputQueue {
  private readonly options: Required<Omit<InputQueueOptions, 'onDrop'>> &
    Pick<InputQueueOptions, 'onDrop'>;
  private readonly pending: string[] = [];
  private pendingChars = 0;
  private messageTokens: number;
  private charTokens: number;
  private lastRefill: number;
  private timer: unknown = null;
  private disposed = false;

  constructor(options: InputQueueOptions) {
    this.options = {
      now: () => Date.now(),
      setTimer: (callback, ms) => setTimeout(callback, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      maxChunkBytes: TERMINAL_INPUT_MAX_BYTES,
      messagesPerSecond: 100,
      burstMessages: 200,
      charsPerSecond: 512 * 1024,
      burstChars: 512 * 1024,
      maxPendingChars: 8 * 1024 * 1024,
      ...options,
    };
    this.messageTokens = this.options.burstMessages;
    this.charTokens = this.options.burstChars;
    this.lastRefill = this.options.now();
  }

  /** Characters not sent yet. */
  get size(): number {
    return this.pendingChars;
  }

  /** Queues text; returns false when it was refused (too much pending). */
  push(data: string): boolean {
    if (this.disposed || data.length === 0) return false;
    if (this.pendingChars + data.length > this.options.maxPendingChars) {
      this.options.onDrop?.('overflow', data.length);
      return false;
    }
    for (const chunk of splitInput(data, this.options.maxChunkBytes)) {
      this.pending.push(chunk);
      this.pendingChars += chunk.length;
    }
    this.flush();
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.clear();
  }

  private clear(): number {
    const dropped = this.pendingChars;
    this.pending.length = 0;
    this.pendingChars = 0;
    if (this.timer !== null) this.options.clearTimer(this.timer);
    this.timer = null;
    return dropped;
  }

  private refill(): void {
    const now = this.options.now();
    const seconds = Math.max(0, now - this.lastRefill) / 1000;
    this.lastRefill = now;
    this.messageTokens = Math.min(
      this.options.burstMessages,
      this.messageTokens + seconds * this.options.messagesPerSecond,
    );
    this.charTokens = Math.min(
      this.options.burstChars,
      this.charTokens + seconds * this.options.charsPerSecond,
    );
  }

  private flush(): void {
    if (this.timer !== null) {
      this.options.clearTimer(this.timer);
      this.timer = null;
    }
    this.refill();
    while (this.pending.length > 0) {
      const chunk = this.pending[0] as string;
      if (this.messageTokens < 1 || this.charTokens < chunk.length) {
        const waitMessages = (1 - this.messageTokens) / this.options.messagesPerSecond;
        const waitChars = (chunk.length - this.charTokens) / this.options.charsPerSecond;
        const waitMs = Math.max(5, Math.ceil(Math.max(waitMessages, waitChars, 0) * 1000));
        this.timer = this.options.setTimer(() => {
          this.timer = null;
          this.flush();
        }, waitMs);
        return;
      }
      if (!this.options.send(chunk)) {
        const dropped = this.clear();
        this.options.onDrop?.('offline', dropped);
        return;
      }
      this.pending.shift();
      this.pendingChars -= chunk.length;
      this.messageTokens -= 1;
      this.charTokens -= chunk.length;
    }
  }
}
