import { describe, expect, it, vi } from 'vitest';
import type { TerminalAttachDto, TerminalSessionDto } from '@dwp/contracts';
import {
  applyOutput,
  applySnapshot,
  deriveConnection,
  describeSocketError,
  initialStreamState,
  InputQueue,
  shouldShowNotice,
  splitInput,
  type SinkAction,
  type StreamState,
} from '../../src/api/terminal-stream';

const session = (overrides: Partial<TerminalSessionDto> = {}): TerminalSessionDto => ({
  id: 't1',
  profileId: 'p1',
  projectId: 'proj',
  name: 'bash',
  cwd: '/work',
  state: 'running',
  cols: 120,
  rows: 30,
  lastSeq: 0,
  exitCode: null,
  exitSignal: null,
  recoverable: true,
  lostReason: null,
  createdAt: 1,
  updatedAt: 1,
  closedAt: null,
  ...overrides,
});

const attach = (
  snapshot: Partial<TerminalAttachDto['snapshot']> = {},
  s: Partial<TerminalSessionDto> = {},
): TerminalAttachDto => ({
  session: session(s),
  snapshot: { data: '', lastSeq: 0, truncated: false, reset: false, droppedBytes: 0, ...snapshot },
});

/** Plays frames against a fake screen the way the hook does. */
function play(
  frames: Array<{ snapshot: TerminalAttachDto } | { output: { seq: number; data: string } }>,
) {
  let state: StreamState = initialStreamState();
  let screen = '';
  const apply = (actions: SinkAction[]) => {
    for (const action of actions) {
      if (action.type === 'reset') screen = '';
      else screen += action.data;
    }
  };
  for (const frame of frames) {
    if ('snapshot' in frame) {
      const result = applySnapshot(state, frame.snapshot);
      state = result.state;
      apply(result.actions);
    } else {
      const result = applyOutput(state, frame.output);
      state = result.state;
      apply(result.actions);
    }
  }
  return { state, screen };
}

describe('applySnapshot', () => {
  it('writes the scrollback and moves the cursor to lastSeq', () => {
    const result = applySnapshot(initialStreamState(), attach({ data: 'hello\r\n', lastSeq: 4 }));
    expect(result.actions).toEqual([{ type: 'write', data: 'hello\r\n', replay: true }]);
    expect(result.state).toMatchObject({ lastSeq: 4, attached: true, truncated: false });
  });

  it('clears the screen first when the server says reset, even for empty data', () => {
    const result = applySnapshot(
      { ...initialStreamState(), lastSeq: 9, attached: true },
      attach({ reset: true, lastSeq: 0 }, { state: 'lost' }),
    );
    expect(result.actions).toEqual([{ type: 'reset' }]);
    expect(result.state.lastSeq).toBe(0);
  });

  it('keeps the truncated note until it is dismissed and records dropped bytes', () => {
    const first = applySnapshot(
      initialStreamState(),
      attach({ data: 'x', lastSeq: 2, truncated: true, droppedBytes: 512 }),
    );
    expect(first.state).toMatchObject({ truncated: true, droppedBytes: 512 });
    const second = applySnapshot(first.state, attach({ data: 'y', lastSeq: 3 }));
    expect(second.state.truncated).toBe(true);
  });

  it('never moves the cursor backwards without reset', () => {
    const result = applySnapshot(
      { ...initialStreamState(), lastSeq: 10, attached: true },
      attach({ lastSeq: 7 }),
    );
    expect(result.state.lastSeq).toBe(10);
  });
});

describe('applyOutput', () => {
  const attached: StreamState = { ...initialStreamState(), attached: true, lastSeq: 5 };

  it('drops output that is already written (no repeated line)', () => {
    const result = applyOutput(attached, { seq: 5, data: 'dup' });
    expect(result.actions).toEqual([]);
    expect(result.state.lastSeq).toBe(5);
    expect(applyOutput(attached, { seq: 3, data: 'old' }).actions).toEqual([]);
  });

  it('writes the next chunk and advances', () => {
    const result = applyOutput(attached, { seq: 6, data: 'next' });
    expect(result.actions).toEqual([{ type: 'write', data: 'next' }]);
    expect(result.state.lastSeq).toBe(6);
    expect(result.gap).toBe(false);
  });

  it('flags a gap so the caller can re-attach from the cursor', () => {
    const result = applyOutput(attached, { seq: 9, data: 'late' });
    expect(result.gap).toBe(true);
  });

  it('ignores output before the snapshot of the current attach', () => {
    const result = applyOutput(initialStreamState(), { seq: 1, data: 'early' });
    expect(result.actions).toEqual([]);
  });

  it('writes nothing and keeps the cursor while paused', () => {
    const result = applyOutput(attached, { seq: 6, data: 'skipped' }, { paused: true });
    expect(result.actions).toEqual([]);
    expect(result.state.lastSeq).toBe(5);
  });
});

describe('reconnect without losing or repeating lines', () => {
  it('replays resume output exactly once, whatever the overlap', () => {
    const { screen, state } = play([
      { snapshot: attach({ data: 'one\r\ntwo\r\n', lastSeq: 2 }) },
      { output: { seq: 3, data: 'three\r\n' } },
      // socket dropped; resume {afterSeq: 3} returns only what came after, plus an overlap
      { snapshot: attach({ data: 'four\r\n', lastSeq: 4 }) },
      { output: { seq: 4, data: 'four\r\n' } },
      { output: { seq: 5, data: 'five\r\n' } },
    ]);
    expect(screen).toBe('one\r\ntwo\r\nthree\r\nfour\r\nfive\r\n');
    expect(state.lastSeq).toBe(5);
  });

  it('a reset snapshot replaces the whole screen', () => {
    const { screen } = play([
      { snapshot: attach({ data: 'old\r\n', lastSeq: 1 }) },
      { snapshot: attach({ data: 'fresh\r\n', lastSeq: 1, reset: true }) },
    ]);
    expect(screen).toBe('fresh\r\n');
  });
});

describe('deriveConnection', () => {
  const base = { attached: true, everAttached: true, socket: 'connected' as const };
  it('is live when attached on an open socket', () => {
    expect(deriveConnection({ ...base, session: { state: 'running' } })).toBe('live');
  });
  it('is connecting before the first snapshot and reconnecting afterwards', () => {
    expect(
      deriveConnection({
        ...base,
        attached: false,
        everAttached: false,
        session: null,
        socket: 'connecting',
      }),
    ).toBe('connecting');
    expect(
      deriveConnection({ ...base, socket: 'reconnecting', session: { state: 'running' } }),
    ).toBe('reconnecting');
    expect(deriveConnection({ ...base, attached: false, session: { state: 'running' } })).toBe(
      'reconnecting',
    );
  });
  it('lets the session state win over the socket', () => {
    expect(deriveConnection({ ...base, socket: 'reconnecting', session: { state: 'lost' } })).toBe(
      'lost',
    );
    expect(deriveConnection({ ...base, session: { state: 'exited' } })).toBe('exited');
    expect(deriveConnection({ ...base, session: { state: 'closed' } })).toBe('closed');
  });
});

describe('describeSocketError', () => {
  it('explains every soft error code in plain language', () => {
    for (const code of [
      'RATE_LIMITED',
      'SESSION_NOT_RUNNING',
      'SESSION_NOT_FOUND',
      'NOT_SUBSCRIBED',
      'INVALID_INPUT',
      'INVALID_SIZE',
      'TOO_MANY_TERMINALS',
      'TERMINAL_ERROR',
    ]) {
      expect(describeSocketError(code)).not.toContain(code);
      expect(describeSocketError(code).length).toBeGreaterThan(10);
    }
  });
});

describe('splitInput', () => {
  it('keeps small input whole and rebuilds large input exactly', () => {
    expect(splitInput('ls\r')).toEqual(['ls\r']);
    const big = 'x'.repeat(150_000);
    const chunks = splitInput(big);
    expect(chunks.every((chunk) => chunk.length <= 65_536)).toBe(true);
    expect(chunks.join('')).toBe(big);
  });

  it('respects the byte limit for multi-byte text and never cuts a surrogate pair', () => {
    const text = 'Tiếng Việt 😀 '.repeat(20_000);
    const chunks = splitInput(text, 1000, 65_536);
    expect(chunks.join('')).toBe(text);
    for (const chunk of chunks) {
      expect(new TextEncoder().encode(chunk).length).toBeLessThanOrEqual(1000);
      const last = chunk.charCodeAt(chunk.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    }
  });
});

describe('InputQueue', () => {
  function setup(options: Partial<ConstructorParameters<typeof InputQueue>[0]> = {}) {
    let now = 0;
    const timers: Array<{ at: number; run: () => void; id: number }> = [];
    let nextId = 0;
    const sent: string[] = [];
    const queue = new InputQueue({
      send: (chunk) => {
        sent.push(chunk);
        return true;
      },
      now: () => now,
      setTimer: (run, ms) => {
        nextId += 1;
        timers.push({ at: now + ms, run, id: nextId });
        return nextId;
      },
      clearTimer: (handle) => {
        const index = timers.findIndex((timer) => timer.id === handle);
        if (index !== -1) timers.splice(index, 1);
      },
      ...options,
    });
    const advance = (ms: number) => {
      const target = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > target) break;
        timers.shift();
        now = next.at;
        next.run();
      }
      now = target;
    };
    return { queue, sent, advance };
  }

  it('sends typed keys at once', () => {
    const { queue, sent } = setup();
    queue.push('a');
    queue.push('b');
    expect(sent).toEqual(['a', 'b']);
  });

  it('delivers a burst over the message budget completely and in order', () => {
    const { queue, sent, advance } = setup({
      burstMessages: 5,
      messagesPerSecond: 10,
      maxChunkBytes: 4,
    });
    queue.push('0123456789abcdefghij'); // 5 chunks of 4 chars fit the burst
    queue.push('KLMN'); // a sixth message has to wait
    expect(sent.length).toBe(5);
    advance(1000);
    expect(sent.join('')).toBe('0123456789abcdefghijKLMN');
    expect(queue.size).toBe(0);
  });

  it('waits for the character budget instead of dropping the paste', () => {
    const { queue, sent, advance } = setup({
      burstChars: 10,
      charsPerSecond: 10,
      maxChunkBytes: 10,
    });
    queue.push('x'.repeat(30));
    expect(sent.join('').length).toBe(10);
    advance(3000);
    expect(sent.join('')).toBe('x'.repeat(30));
  });

  it('discards pending input when the socket is not open', () => {
    const onDrop = vi.fn();
    const send = vi.fn(() => false);
    const { queue } = setup({ send, onDrop });
    queue.push('rm -rf /\r');
    expect(onDrop).toHaveBeenCalledWith('offline', 9);
    expect(queue.size).toBe(0);
  });

  it('refuses a paste larger than the pending limit', () => {
    const onDrop = vi.fn();
    const { queue, sent } = setup({ maxPendingChars: 8, onDrop });
    expect(queue.push('123456789')).toBe(false);
    expect(onDrop).toHaveBeenCalledWith('overflow', 9);
    expect(sent).toEqual([]);
  });

  it('stops sending after dispose', () => {
    const { queue, sent } = setup();
    queue.dispose();
    expect(queue.push('late')).toBe(false);
    expect(sent).toEqual([]);
  });
});

describe('shouldShowNotice', () => {
  it('shows a new notice, hides an identical one inside the window, shows it again afterwards', () => {
    expect(shouldShowNotice(null, 'a', 0)).toBe(true);
    expect(shouldShowNotice({ message: 'a', at: 0 }, 'a', 1000)).toBe(false);
    expect(shouldShowNotice({ message: 'a', at: 0 }, 'b', 1000)).toBe(true);
    expect(shouldShowNotice({ message: 'a', at: 0 }, 'a', 5000)).toBe(true);
  });
});
