import {
  TERMINAL_EXIT_EVENT,
  TERMINAL_OUTPUT_EVENT,
  TERMINAL_SNAPSHOT_EVENT,
  TERMINAL_STATE_EVENT,
  type RealtimeEnvelope,
  type TerminalSnapshotEventData,
  type TerminalSocketErrorCode,
} from '@dwp/contracts';
import { TerminalError } from '@dwp/host';
import {
  TerminalSessionNotRunningError,
  type TerminalServiceEvent,
  type TerminalsService,
} from '@dwp/modules';
import { TerminalSessionNotFoundError } from '@dwp/storage';
import { InputRateLimiter } from './rate-limit';

/** Terminals one socket may follow at the same time. */
export const MAX_TERMINALS_PER_SOCKET = 32;
/**
 * A client that cannot keep up is disconnected instead of buffering unbounded output in the
 * backend: it reconnects and resumes from its last sequence number (nothing is lost, the
 * scrollback is the source of truth).
 */
export const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;
// Re-exported: the limits live in `rate-limit.ts`, shared with the execution input channel.
export {
  INPUT_CHARS_BURST,
  INPUT_CHARS_PER_SECOND,
  MAX_LIMITED_STREAK,
  MESSAGE_BURST,
  MESSAGES_PER_SECOND,
} from './rate-limit';

const TOPIC_PREFIX = 'terminal:';

export function isTerminalTopic(topic: string): boolean {
  return topic.startsWith(TOPIC_PREFIX);
}

/** What a socket needs from the connection (a subset of `ws`'s WebSocket). */
export interface TerminalSocketPeer {
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

interface Attachment {
  sessionId: string;
  dispose: () => void;
}

/**
 * The terminal side of one WebSocket connection.
 *
 * Terminal output does not use the hub's retained events: it is high-rate and the session's own
 * scrollback already is the bounded, sequence-numbered history. `subscribe` / `resume` therefore
 * `attach` to the session (a snapshot plus live delivery, atomically), and every output frame
 * carries the session's own sequence number (`data.seq`), so a client that reconnects resumes
 * with `resume {afterSeq}` and never loses or repeats a chunk.
 */
export class TerminalSocketChannel {
  private readonly attachments = new Map<string, Attachment>();
  private readonly limiter: InputRateLimiter;
  private disposed = false;
  private readonly terminals: TerminalsService;
  private readonly peer: TerminalSocketPeer;

  constructor(terminals: TerminalsService, peer: TerminalSocketPeer, now: () => number = Date.now) {
    this.terminals = terminals;
    this.peer = peer;
    this.limiter = new InputRateLimiter(now);
  }

  /** `subscribe` and `resume` of a `terminal:<id>` topic: snapshot first, then live events. */
  attach(topic: string, afterSeq?: number): void {
    this.detach(topic);
    if (this.attachments.size >= MAX_TERMINALS_PER_SOCKET) {
      this.fail(topic, 'TOO_MANY_TERMINALS', `At most ${MAX_TERMINALS_PER_SOCKET} terminals.`);
      return;
    }
    const sessionId = topic.slice(TOPIC_PREFIX.length);
    let attachment;
    try {
      attachment = this.terminals.attach(sessionId, afterSeq);
    } catch (error) {
      this.failWith(topic, error);
      return;
    }
    // Nothing runs between `attach` and `subscribe`, so no chunk is missed or sent twice.
    let lastSeq = attachment.snapshot.lastSeq;
    const snapshot: TerminalSnapshotEventData = {
      session: attachment.session,
      snapshot: attachment.snapshot,
    };
    this.send(topic, TERMINAL_SNAPSHOT_EVENT, Math.max(1, lastSeq), snapshot);
    const subscription = attachment.subscribe((event) => {
      if (event.type === 'output') lastSeq = event.seq;
      this.forward(topic, event, lastSeq);
    });
    this.attachments.set(topic, {
      sessionId,
      dispose: () => subscription.dispose(),
    });
  }

  detach(topic: string): void {
    this.attachments.get(topic)?.dispose();
    this.attachments.delete(topic);
  }

  input(topic: string, data: string): void {
    const attachment = this.requireAttached(topic);
    if (!attachment || !this.allow(topic, data.length)) return;
    try {
      this.terminals.input(attachment.sessionId, data);
    } catch (error) {
      this.failWith(topic, error);
    }
  }

  resize(topic: string, cols: number, rows: number): void {
    const attachment = this.requireAttached(topic);
    if (!attachment || !this.allow(topic, 0)) return;
    try {
      // The service publishes the new size as a `state` event to everyone following the session.
      this.terminals.resize(attachment.sessionId, cols, rows);
    } catch (error) {
      this.failWith(topic, error);
    }
  }

  /** Stops every subscription of this socket (the connection closed). */
  dispose(): void {
    this.disposed = true;
    for (const topic of [...this.attachments.keys()]) this.detach(topic);
  }

  // --- internals --------------------------------------------------------------------------------

  private requireAttached(topic: string): Attachment | undefined {
    const attachment = this.attachments.get(topic);
    if (!attachment) {
      this.fail(topic, 'NOT_SUBSCRIBED', 'Subscribe to the terminal before sending to it.');
    }
    return attachment;
  }

  private allow(topic: string, chars: number): boolean {
    const verdict = this.limiter.check(chars);
    if (verdict === 'allowed') return true;
    if (verdict === 'close') {
      this.peer.close(1008, 'Too many terminal messages.');
      this.dispose();
      return false;
    }
    this.fail(
      topic,
      'RATE_LIMITED',
      'Terminal messages are arriving too fast; this one was dropped.',
    );
    return false;
  }

  private forward(topic: string, event: TerminalServiceEvent, lastSeq: number): void {
    const seq = Math.max(1, lastSeq);
    if (event.type === 'output') {
      this.send(topic, TERMINAL_OUTPUT_EVENT, event.seq, {
        sessionId: event.sessionId,
        seq: event.seq,
        data: event.data,
      });
    } else if (event.type === 'state') {
      this.send(topic, TERMINAL_STATE_EVENT, seq, {
        sessionId: event.sessionId,
        session: event.session,
      });
    } else {
      this.send(topic, TERMINAL_EXIT_EVENT, seq, {
        sessionId: event.sessionId,
        exitCode: event.exitCode,
        signal: event.signal,
      });
    }
    if (this.peer.bufferedAmount > MAX_BUFFERED_BYTES) {
      this.peer.close(1013, 'The client is too slow for this terminal output; reconnect.');
      this.dispose();
    }
  }

  private send(topic: string, type: string, seq: number, data: unknown): void {
    if (this.disposed || this.peer.readyState !== 1) return;
    const envelope: RealtimeEnvelope = { v: 1, seq, ts: Date.now(), topic, type, data };
    this.peer.send(JSON.stringify(envelope));
  }

  private fail(topic: string, code: TerminalSocketErrorCode, message: string): void {
    if (this.disposed || this.peer.readyState !== 1) return;
    this.peer.send(JSON.stringify({ type: 'error', topic, code, message }));
  }

  private failWith(topic: string, error: unknown): void {
    if (error instanceof TerminalSessionNotFoundError) {
      this.fail(topic, 'SESSION_NOT_FOUND', 'The terminal session does not exist.');
    } else if (error instanceof TerminalSessionNotRunningError) {
      this.fail(topic, 'SESSION_NOT_RUNNING', error.message);
    } else if (error instanceof TerminalError) {
      const code: TerminalSocketErrorCode =
        error.code === 'INVALID_INPUT'
          ? 'INVALID_INPUT'
          : error.code === 'INVALID_SIZE'
            ? 'INVALID_SIZE'
            : error.code === 'SESSION_CLOSED'
              ? 'SESSION_NOT_RUNNING'
              : 'TERMINAL_ERROR';
      this.fail(topic, code, error.message);
    } else {
      // Unexpected: say so without leaking details; the socket stays usable.
      this.fail(topic, 'TERMINAL_ERROR', 'The terminal request failed.');
    }
  }
}
