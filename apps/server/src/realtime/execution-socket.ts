import type { ExecutionSocketErrorCode } from '@dwp/contracts';
import { ExecutionInputError, ExecutionNotFoundError } from '@dwp/modules';
import { InputRateLimiter } from './rate-limit';

/** What the channel needs from `ExecutionService`. */
export interface ExecutionInputPort {
  sendInput(executionId: string, data: string): void;
  resizeTerminal(executionId: string, cols: number, rows: number): void;
}

/** What the channel needs from the connection (a subset of `ws`'s WebSocket). */
export interface ExecutionSocketPeer {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** Receives only ids, sizes and error names, never the typed text. */
export interface ExecutionSocketLog {
  warn(details: Record<string, unknown>, message: string): void;
}

export interface ExecutionInputChannelOptions {
  now?: () => number;
  log?: ExecutionSocketLog;
}

const TOPIC_PREFIX = 'execution:';

/**
 * The input side of one WebSocket connection to `tty` executions (`execution_input`,
 * `execution_resize`; docs/design/14 §2.3). Output does not travel here: it keeps using the
 * hub-retained `execution.output` events of the subscribed topic.
 *
 * Guards, in order: (1) the socket subscribed to the topic, (2) the shared input rate limit (every
 * message is charged, including refused ones, so a flood of errors cannot get through either),
 * (3) the execution exists, is `running` and is a `tty` execution (the service decides). The
 * content of the input is never logged, stored, or echoed in an error frame.
 */
export class ExecutionInputChannel {
  private readonly limiter: InputRateLimiter;
  private disposed = false;
  private readonly executions: ExecutionInputPort;
  private readonly peer: ExecutionSocketPeer;
  private readonly isSubscribed: (topic: string) => boolean;
  private readonly log: ExecutionSocketLog | undefined;

  constructor(
    executions: ExecutionInputPort,
    peer: ExecutionSocketPeer,
    isSubscribed: (topic: string) => boolean,
    options: ExecutionInputChannelOptions = {},
  ) {
    this.executions = executions;
    this.peer = peer;
    this.isSubscribed = isSubscribed;
    this.log = options.log;
    this.limiter = new InputRateLimiter(options.now ?? Date.now);
  }

  input(topic: string, data: string): void {
    if (!this.admit(topic, data.length)) return;
    const executionId = topic.slice(TOPIC_PREFIX.length);
    // Characters were bounded by the message schema; bytes (UTF-8) are bounded by the service.
    this.run(topic, executionId, Buffer.byteLength(data, 'utf8'), () =>
      this.executions.sendInput(executionId, data),
    );
  }

  resize(topic: string, cols: number, rows: number): void {
    if (!this.admit(topic, 0)) return;
    const executionId = topic.slice(TOPIC_PREFIX.length);
    this.run(topic, executionId, 0, () => this.executions.resizeTerminal(executionId, cols, rows));
  }

  /** The connection closed. */
  dispose(): void {
    this.disposed = true;
  }

  // --- internals --------------------------------------------------------------------------------

  private admit(topic: string, chars: number): boolean {
    if (this.disposed) return false;
    if (!this.isSubscribed(topic)) {
      this.fail(topic, 'NOT_SUBSCRIBED', 'Subscribe to the execution before sending to it.');
      return false;
    }
    const verdict = this.limiter.check(chars);
    if (verdict === 'allowed') return true;
    if (verdict === 'close') {
      this.peer.close(1008, 'Too many execution messages.');
      this.dispose();
      return false;
    }
    this.fail(
      topic,
      'RATE_LIMITED',
      'Execution messages are arriving too fast; this one was dropped.',
    );
    return false;
  }

  private run(topic: string, executionId: string, bytes: number, action: () => void): void {
    try {
      action();
    } catch (error) {
      if (error instanceof ExecutionNotFoundError) {
        this.fail(topic, 'EXECUTION_NOT_FOUND', 'The execution does not exist.');
      } else if (error instanceof ExecutionInputError) {
        this.fail(topic, error.code satisfies ExecutionSocketErrorCode, error.message);
      } else {
        // Unexpected: say so without details; ids, sizes and the error name only (never the input).
        this.log?.warn(
          { executionId, bytes, errorName: error instanceof Error ? error.name : 'unknown' },
          'Execution input failed.',
        );
        this.fail(topic, 'EXECUTION_ERROR', 'The execution request failed.');
      }
    }
  }

  private fail(topic: string, code: ExecutionSocketErrorCode, message: string): void {
    if (this.disposed || this.peer.readyState !== 1) return;
    this.peer.send(JSON.stringify({ type: 'error', topic, code, message }));
  }
}
