import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RealtimeEnvelope } from '@dwp/contracts';
import {
  RealtimeClient,
  backoffDelay,
  classifySeq,
  type ResyncReason,
  type SocketLike,
} from '../../src/api/realtime';

class FakeSocket implements SocketLike {
  static instances: FakeSocket[] = [];
  readyState = 0;
  sent: Array<Record<string, unknown>> = [];
  onopen: SocketLike['onopen'] = null;
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  onerror: SocketLike['onerror'] = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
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

function envelope(topic: string, seq: number, type = 'execution.output', data: unknown = {}) {
  return { v: 1, seq, ts: 0, topic, type, data } satisfies RealtimeEnvelope;
}

const last = () => FakeSocket.instances[FakeSocket.instances.length - 1]!;

function makeClient() {
  return new RealtimeClient({
    url: 'ws://test/ws',
    createSocket: (url) => new FakeSocket(url),
    baseDelayMs: 100,
    maxDelayMs: 1000,
    idleCloseMs: 50,
    pingIntervalMs: 10_000,
  });
}

describe('seq helpers', () => {
  it('classifies per-topic seqs', () => {
    expect(classifySeq(0, 7)).toBe('next');
    expect(classifySeq(4, 5)).toBe('next');
    expect(classifySeq(4, 4)).toBe('duplicate');
    expect(classifySeq(4, 2)).toBe('duplicate');
    expect(classifySeq(4, 7)).toBe('gap');
  });

  it('backs off exponentially up to a cap', () => {
    expect([0, 1, 2, 3, 10].map((attempt) => backoffDelay(attempt, 100, 1000))).toEqual([
      100, 200, 400, 800, 1000,
    ]);
  });
});

describe('RealtimeClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.instances = [];
  });
  afterEach(() => vi.useRealTimers());

  it('subscribes once connected and delivers events in order, ignoring duplicates', () => {
    const client = makeClient();
    const events: number[] = [];
    client.subscribe('execution:e1', { onEvent: (event) => events.push(event.seq) });
    expect(client.getStatus()).toBe('connecting');
    last().open();
    expect(client.getStatus()).toBe('connected');
    expect(last().sent).toEqual([{ type: 'subscribe', topic: 'execution:e1' }]);

    last().receive(envelope('execution:e1', 1));
    last().receive(envelope('execution:e1', 2));
    last().receive(envelope('execution:e1', 2));
    last().receive(envelope('other', 9));
    expect(events).toEqual([1, 2]);
    client.close();
  });

  it('reports a seq gap through onResync', () => {
    const client = makeClient();
    const reasons: ResyncReason[] = [];
    client.subscribe('execution:e1', {
      onEvent: () => undefined,
      onResync: (r) => reasons.push(r),
    });
    last().open();
    last().receive(envelope('execution:e1', 1));
    last().receive(envelope('execution:e1', 4));
    expect(reasons).toEqual(['gap']);
    client.close();
  });

  it('reconnects with backoff and resumes each topic from its last seq', () => {
    const client = makeClient();
    client.subscribe('execution:e1', { onEvent: () => undefined });
    client.subscribe('executions', { onEvent: () => undefined });
    last().open();
    last().receive(envelope('execution:e1', 5));

    last().drop();
    expect(client.getStatus()).toBe('reconnecting');
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(99);
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances).toHaveLength(2);

    // A failed retry doubles the delay.
    last().drop();
    vi.advanceTimersByTime(199);
    expect(FakeSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances).toHaveLength(3);

    last().open();
    expect(last().sent).toEqual([
      { type: 'resume', topic: 'execution:e1', afterSeq: 5 },
      { type: 'subscribe', topic: 'executions' },
    ]);
    // A connection that stays up resets the backoff.
    vi.advanceTimersByTime(3000);
    last().drop();
    vi.advanceTimersByTime(100);
    expect(FakeSocket.instances).toHaveLength(4);
    client.close();
  });

  it('does not reset the backoff for a socket that drops right after opening', () => {
    const client = makeClient();
    client.subscribe('a', { onEvent: () => undefined });
    last().open();
    last().drop();
    vi.advanceTimersByTime(100);
    expect(FakeSocket.instances).toHaveLength(2);
    last().open();
    last().drop();
    vi.advanceTimersByTime(199);
    expect(FakeSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances).toHaveLength(3);
    client.close();
  });

  it('turns resync_required into a resync and restarts seq tracking', () => {
    const client = makeClient();
    const reasons: ResyncReason[] = [];
    const seqs: number[] = [];
    client.subscribe('execution:e1', {
      onEvent: (event) => seqs.push(event.seq),
      onResync: (reason) => reasons.push(reason),
    });
    last().open();
    last().receive(envelope('execution:e1', 8));
    last().receive({ type: 'resync_required', topic: 'execution:e1', bootId: 'b' });
    expect(reasons).toEqual(['resync_required']);
    // A smaller seq is accepted as the new baseline instead of being dropped as a duplicate.
    last().receive(envelope('execution:e1', 2));
    expect(seqs).toEqual([8, 2]);
    client.close();
  });

  it('resyncs every topic when the backend bootId changes', () => {
    const client = makeClient();
    const reasons: ResyncReason[] = [];
    client.subscribe('execution:e1', {
      onEvent: () => undefined,
      onResync: (r) => reasons.push(r),
    });
    last().open();
    last().receive(envelope('system', 1, 'server.hello', { bootId: 'boot-1' }));
    expect(reasons).toEqual([]);
    last().receive(envelope('system', 1, 'server.hello', { bootId: 'boot-1' }));
    expect(reasons).toEqual([]);
    last().receive(envelope('system', 1, 'server.hello', { bootId: 'boot-2' }));
    expect(reasons).toEqual(['server_restart']);
    client.close();
  });

  it('unsubscribes, then closes the socket after the idle grace period', () => {
    const client = makeClient();
    const stop = client.subscribe('execution:e1', { onEvent: () => undefined });
    last().open();
    const socket = last();
    stop();
    expect(socket.sent.at(-1)).toEqual({ type: 'unsubscribe', topic: 'execution:e1' });
    expect(client.getStatus()).toBe('connected');
    vi.advanceTimersByTime(50);
    expect(client.getStatus()).toBe('idle');
    expect(socket.readyState).toBe(3);
  });

  it('keeps the socket for a new subscriber that arrives during the grace period', () => {
    const client = makeClient();
    client.subscribe('a', { onEvent: () => undefined })();
    last().open();
    client.subscribe('b', { onEvent: () => undefined });
    vi.advanceTimersByTime(500);
    expect(client.getStatus()).toBe('connected');
    expect(FakeSocket.instances).toHaveLength(1);
    client.close();
  });

  it('notifies status listeners', () => {
    const client = makeClient();
    const seen: string[] = [];
    client.onStatus(() => seen.push(client.getStatus()));
    client.subscribe('a', { onEvent: () => undefined });
    last().open();
    last().drop();
    expect(seen).toEqual(['connecting', 'connected', 'reconnecting']);
    client.close();
  });
});
