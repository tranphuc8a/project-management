import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RealtimeEnvelope } from '@dwp/contracts';
import { RealtimeClient, type SocketLike, type TopicErrorFrame } from '../../src/api/realtime';

class FakeSocket implements SocketLike {
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  constructor() {
    FakeSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({ code: 1006 });
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const last = () => FakeSocket.instances[FakeSocket.instances.length - 1]!;
const envelope = (topic: string, seq: number, type: string, data: unknown = {}) =>
  ({ v: 1, seq, ts: 0, topic, type, data }) satisfies RealtimeEnvelope;

function makeClient() {
  return new RealtimeClient({
    url: 'ws://test/ws',
    createSocket: () => new FakeSocket(),
    baseDelayMs: 100,
    maxDelayMs: 1000,
    idleCloseMs: 50,
    pingIntervalMs: 10_000,
  });
}

describe('RealtimeClient raw topics (terminals)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.instances = [];
  });
  afterEach(() => vi.useRealTimers());

  it('delivers every frame without seq de-duplication (envelope seq is the session seq)', () => {
    const client = makeClient();
    const types: string[] = [];
    client.subscribe('terminal:t1', {
      onEvent: (event) => types.push(`${event.type}@${event.seq}`),
      raw: { getResumeSeq: () => 0 },
    });
    last().open();
    last().receive(envelope('terminal:t1', 5, 'terminal.snapshot'));
    last().receive(envelope('terminal:t1', 5, 'terminal.state')); // same seq as the snapshot
    last().receive(envelope('terminal:t1', 6, 'terminal.output'));
    last().receive(envelope('terminal:t1', 6, 'terminal.output')); // the consumer de-duplicates
    expect(types).toEqual([
      'terminal.snapshot@5',
      'terminal.state@5',
      'terminal.output@6',
      'terminal.output@6',
    ]);
    client.close();
  });

  it('asks the consumer for the cursor: subscribe first, resume {afterSeq} after a reconnect', () => {
    const client = makeClient();
    let cursor = 0;
    client.subscribe('terminal:t1', {
      onEvent: () => undefined,
      raw: { getResumeSeq: () => cursor },
    });
    last().open();
    expect(last().sent).toEqual([{ type: 'subscribe', topic: 'terminal:t1' }]);
    cursor = 42;
    last().drop();
    vi.advanceTimersByTime(150);
    last().open();
    expect(last().sent).toEqual([{ type: 'resume', topic: 'terminal:t1', afterSeq: 42 }]);
    client.close();
  });

  it('does not reset the cursor when the backend boot id changes', () => {
    const client = makeClient();
    const onResync = vi.fn();
    client.subscribe('terminal:t1', {
      onEvent: () => undefined,
      onResync,
      raw: { getResumeSeq: () => 7 },
    });
    last().open();
    last().receive(envelope('system', 1, 'server.hello', { bootId: 'a' }));
    last().receive(envelope('system', 2, 'server.hello', { bootId: 'b' }));
    expect(onResync).not.toHaveBeenCalled();
    client.close();
  });

  it('routes soft error frames (not envelopes) to the topic and keeps the socket open', () => {
    const client = makeClient();
    const errors: TopicErrorFrame[] = [];
    client.subscribe('terminal:t1', {
      onEvent: () => undefined,
      raw: { getResumeSeq: () => 0, onError: (frame) => errors.push(frame) },
    });
    last().open();
    last().receive({
      type: 'error',
      topic: 'terminal:t1',
      code: 'RATE_LIMITED',
      message: 'slow down',
    });
    last().receive({
      type: 'error',
      topic: 'terminal:other',
      code: 'NOT_SUBSCRIBED',
      message: 'x',
    });
    expect(errors).toEqual([
      { type: 'error', topic: 'terminal:t1', code: 'RATE_LIMITED', message: 'slow down' },
    ]);
    expect(last().readyState).toBe(1);
    client.close();
  });

  it('sends client messages only while open, and can re-attach a topic on demand', () => {
    const client = makeClient();
    expect(client.send({ type: 'terminal_input' })).toBe(false);
    let cursor = 3;
    client.subscribe('terminal:t1', {
      onEvent: () => undefined,
      raw: { getResumeSeq: () => cursor },
    });
    last().open();
    expect(client.send({ type: 'terminal_input', topic: 'terminal:t1', data: 'ls\r' })).toBe(true);
    cursor = 9;
    client.resubscribe('terminal:t1');
    expect(last().sent).toEqual([
      { type: 'resume', topic: 'terminal:t1', afterSeq: 3 },
      { type: 'terminal_input', topic: 'terminal:t1', data: 'ls\r' },
      { type: 'resume', topic: 'terminal:t1', afterSeq: 9 },
    ]);
    client.close();
  });
});
