import { terminalTopic, type TerminalSessionDto } from '@dwp/contracts';
import type { TerminalsService } from '@dwp/modules';
import {
  INPUT_CHARS_BURST,
  MAX_LIMITED_STREAK,
  MAX_TERMINALS_PER_SOCKET,
  MESSAGE_BURST,
  MESSAGES_PER_SECOND,
  TerminalSocketChannel,
  type TerminalSocketPeer,
} from '../../src/realtime/terminal-socket';
import type WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiFixture, type ApiFixture, type ReopenedApi } from '../helpers/api-fixture';
import {
  PTY_TESTS_SUPPORTED,
  addBashProfile,
  openTerminal,
  snapshotOf,
  waitUntil,
} from '../helpers/terminals';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

interface Frame {
  v?: number;
  seq?: number;
  topic?: string;
  type: string;
  code?: string;
  data?: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** A WebSocket client of the backend that records every frame and the close it received. */
class TestSocket {
  readonly frames: Frame[] = [];
  closed: { code: number; reason: string } | null = null;
  private ws!: WebSocket;

  static async connect(
    server: ApiFixture['server'],
    headers: Record<string, string>,
  ): Promise<TestSocket> {
    const client = new TestSocket();
    client.ws = (await server.injectWS(
      '/ws',
      { headers },
      {
        onInit: (ws: WebSocket) => {
          ws.on('message', (data) => client.frames.push(JSON.parse(data.toString()) as Frame));
          ws.on('close', (code, reason) => {
            client.closed = { code, reason: reason.toString() };
          });
        },
      },
    )) as unknown as WebSocket;
    return client;
  }

  send(message: unknown): void {
    this.ws.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  subscribe(sessionId: string): void {
    this.send({ type: 'subscribe', topic: terminalTopic(sessionId) });
  }

  resume(sessionId: string, afterSeq: number): void {
    this.send({ type: 'resume', topic: terminalTopic(sessionId), afterSeq });
  }

  input(sessionId: string, data: string): void {
    this.send({ type: 'terminal_input', topic: terminalTopic(sessionId), data });
  }

  resize(sessionId: string, cols: number, rows: number): void {
    this.send({ type: 'terminal_resize', topic: terminalTopic(sessionId), cols, rows });
  }

  of(type: string, topic?: string): Frame[] {
    return this.frames.filter(
      (frame) => frame.type === type && (topic === undefined || frame.topic === topic),
    );
  }

  async waitFor(
    description: string,
    predicate: (frame: Frame) => boolean,
    timeoutMs = 10_000,
  ): Promise<Frame> {
    return waitUntil(description, () => this.frames.find(predicate), timeoutMs);
  }

  /** Everything the client would write into its terminal: the snapshot, then every output. */
  text(sessionId: string): string {
    const topic = terminalTopic(sessionId);
    return this.frames
      .filter((frame) => frame.topic === topic)
      .map((frame) => {
        if (frame.type === 'terminal.snapshot') return String(frame.data?.['snapshot'].data);
        if (frame.type === 'terminal.output') return String(frame.data?.['data']);
        return '';
      })
      .join('');
  }

  async waitForText(sessionId: string, matcher: RegExp | string, timeoutMs = 10_000) {
    return waitUntil(
      `socket text ${String(matcher)}`,
      () => {
        const text = this.text(sessionId);
        return (typeof matcher === 'string' ? text.includes(matcher) : matcher.test(text))
          ? text
          : undefined;
      },
      timeoutMs,
    );
  }

  async waitForClose(timeoutMs = 10_000): Promise<{ code: number; reason: string }> {
    return waitUntil('the socket to close', () => this.closed ?? undefined, timeoutMs);
  }

  /** Drops the connection without a closing handshake (a network failure). */
  terminate(): void {
    this.ws.terminate();
  }

  close(): void {
    if (this.closed === null) this.ws.close();
  }
}

describe.skipIf(!PTY_TESTS_SUPPORTED)('terminal WebSocket channel (real PTY)', () => {
  let fixture: ApiFixture;
  let sockets: TestSocket[];
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  async function connect(restarted?: ReopenedApi): Promise<TestSocket> {
    const socket = await TestSocket.connect(
      restarted?.server ?? fixture.server,
      restarted?.headers ?? fixture.headers,
    );
    sockets.push(socket);
    return socket;
  }

  /** A session with a subscribed socket that has seen the first prompt. */
  async function openFollowed(): Promise<{ session: TerminalSessionDto; socket: TestSocket }> {
    const session = await openTerminal(fixture);
    const socket = await connect();
    socket.subscribe(session.id);
    await socket.waitFor('the snapshot', (frame) => frame.type === 'terminal.snapshot');
    await socket.waitForText(session.id, 'READY> ');
    return { session, socket };
  }

  beforeEach(async () => {
    sockets = [];
    fixture = await createApiFixture({ maxTerminalSessions: 6 });
    await addBashProfile(api);
  });

  afterEach(async () => {
    for (const socket of sockets) socket.close();
    // Closing the server stops every shell the test left behind.
    await fixture.close();
  });

  describe('authentication', () => {
    it('refuses the upgrade without a session cookie or from a foreign origin', async () => {
      const { host, origin } = fixture.headers;
      await expect(
        fixture.server.injectWS('/ws', { headers: { host: host ?? '', origin: origin ?? '' } }),
      ).rejects.toThrow(/401/);
      await expect(
        fixture.server.injectWS('/ws', {
          headers: { ...fixture.headers, origin: 'http://evil.example' },
        }),
      ).rejects.toThrow(/403/);
      await expect(
        fixture.server.injectWS('/ws', {
          headers: { ...fixture.headers, host: 'evil.example:7800' },
        }),
      ).rejects.toThrow(/403/);
    });
  });

  describe('input and output', () => {
    it('subscribes with a snapshot, then types and receives UTF-8 output with growing seq', async () => {
      const session = await openTerminal(fixture);
      const socket = await connect();
      socket.subscribe(session.id);
      const first = await socket.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');
      expect(first.topic).toBe(terminalTopic(session.id));
      expect(first.data?.['session']).toMatchObject({ id: session.id, state: 'running' });
      expect(first.data?.['snapshot']).toMatchObject({ reset: false, truncated: false });
      const baseline = first.data?.['snapshot'].lastSeq as number;

      socket.input(session.id, 'echo "$((6*7))-xin chào ✓ 日本語"\n');
      await socket.waitForText(session.id, '42-xin chào ✓ 日本語');

      const outputs = socket.of('terminal.output', terminalTopic(session.id));
      expect(outputs.length).toBeGreaterThan(0);
      let previous = baseline;
      for (const frame of outputs) {
        expect(frame.data?.['sessionId']).toBe(session.id);
        expect(frame.data?.['seq']).toBe(previous + 1); // gap-free, strictly increasing
        expect(frame.seq).toBe(frame.data?.['seq']); // envelope seq is the terminal's own
        previous = frame.data?.['seq'];
      }
      expect(socket.text(session.id)).not.toContain('�');
    });

    it('applies a resize to the pseudo-terminal and tells everyone following the session', async () => {
      const { session, socket } = await openFollowed();
      const other = await connect();
      other.subscribe(session.id);
      await other.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');

      socket.resize(session.id, 93, 31);
      for (const client of [socket, other]) {
        await client.waitFor(
          'the resized state',
          (f) => f.type === 'terminal.state' && f.data?.['session'].cols === 93,
        );
      }
      socket.input(session.id, 'echo SIZE=$(stty size)\n');
      await socket.waitForText(session.id, 'SIZE=31 93');
      await other.waitForText(session.id, 'SIZE=31 93'); // output goes to every follower
      expect((await snapshotOf(fixture, session.id)).session).toMatchObject({ cols: 93, rows: 31 });
    });

    it('interrupts a running command with Ctrl+C', async () => {
      const { session, socket } = await openFollowed();
      socket.input(session.id, 'sleep 60\n');
      await new Promise((resolve) => setTimeout(resolve, 300));
      const started = Date.now();
      socket.input(session.id, '\u0003');
      socket.input(session.id, 'echo AFTER-$((2+3))\n');
      await socket.waitForText(session.id, 'AFTER-5', 8_000);
      expect(Date.now() - started).toBeLessThan(8_000);
      expect(socket.text(session.id)).toContain('^C');
    });

    it('sends the output of one session only to its own followers', async () => {
      const first = await openFollowed();
      const second = await openTerminal(fixture);
      const other = await connect();
      other.subscribe(second.id);
      await other.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');

      first.socket.input(first.session.id, 'echo only-for-first-$((1+1))\n');
      await first.socket.waitForText(first.session.id, 'only-for-first-2');
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(other.text(second.id)).not.toContain('only-for-first');
      // and a socket cannot type into a session it did not subscribe to
      other.input(first.session.id, 'echo hijack\n');
      const refusal = await other.waitFor('the refusal', (f) => f.type === 'error');
      expect(refusal).toMatchObject({
        code: 'NOT_SUBSCRIBED',
        topic: terminalTopic(first.session.id),
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(first.socket.text(first.session.id)).not.toContain('hijack');
    });

    it('reports a finished shell and refuses further input', async () => {
      const { session, socket } = await openFollowed();
      socket.input(session.id, 'exit 7\n');
      const exit = await socket.waitFor('terminal.exit', (f) => f.type === 'terminal.exit');
      expect(exit.data).toMatchObject({ sessionId: session.id, exitCode: 7, signal: null });
      const state = await socket.waitFor(
        'the exited state',
        (f) => f.type === 'terminal.state' && f.data?.['session'].state === 'exited',
      );
      expect(state.data?.['session']).toMatchObject({ exitCode: 7, recoverable: false });

      socket.input(session.id, 'echo too-late\n');
      const refusal = await socket.waitFor('the refusal', (f) => f.type === 'error');
      expect(refusal.code).toBe('SESSION_NOT_RUNNING');
      socket.resize(session.id, 80, 24);
      await socket.waitFor('the second refusal', (f) => f.type === 'error' && f !== refusal);

      // the scrollback of a finished session can still be followed
      const viewer = await connect();
      viewer.subscribe(session.id);
      const snapshot = await viewer.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');
      expect(snapshot.data?.['session'].state).toBe('exited');
      expect(snapshot.data?.['snapshot']).toMatchObject({ reset: false });
      expect(viewer.text(session.id)).toContain('exit');
      expect(viewer.text(session.id)).not.toContain('too-late');
    });

    it('delivers the end of a session closed through the API', async () => {
      const { session, socket } = await openFollowed();
      expect((await api('DELETE', `/api/v1/terminals/${session.id}`)).statusCode).toBe(200);
      await socket.waitFor('terminal.exit', (f) => f.type === 'terminal.exit');
      await socket.waitFor(
        'the closed state',
        (f) => f.type === 'terminal.state' && f.data?.['session'].state === 'closed',
      );
    });

    it('announces list changes on the terminals topic', async () => {
      const socket = await connect();
      socket.send({ type: 'subscribe', topic: 'terminals' });
      const session = await openTerminal(fixture);
      await socket.waitFor(
        'terminals.changed running',
        (f) =>
          f.type === 'terminals.changed' &&
          f.data?.['id'] === session.id &&
          f.data['state'] === 'running',
      );
      await api('PATCH', `/api/v1/terminals/${session.id}`, { name: 'renamed' });
      await api('DELETE', `/api/v1/terminals/${session.id}`);
      await socket.waitFor(
        'terminals.changed closed',
        (f) =>
          f.type === 'terminals.changed' &&
          f.data?.['id'] === session.id &&
          f.data['state'] === 'closed',
      );
      // list-level events do not carry terminal output
      expect(socket.of('terminal.output')).toEqual([]);
    });
  });

  describe('refused messages', () => {
    it('answers input before subscribing, after unsubscribing and for unknown sessions with an error frame', async () => {
      const session = await openTerminal(fixture);
      const socket = await connect();

      socket.input(session.id, 'echo NOSUB-$((1+1))\n');
      const early = await socket.waitFor('NOT_SUBSCRIBED', (f) => f.code === 'NOT_SUBSCRIBED');
      expect(early).toMatchObject({ type: 'error', topic: terminalTopic(session.id) });
      socket.resize(session.id, 70, 20);
      await waitUntil('the second refusal', () => socket.of('error').length >= 2 || undefined);

      socket.subscribe(session.id);
      await socket.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');
      socket.send({ type: 'unsubscribe', topic: terminalTopic(session.id) });
      socket.input(session.id, 'echo NOSUB-$((2+2))\n');
      await waitUntil('the third refusal', () => socket.of('error').length >= 3 || undefined);

      socket.send({ type: 'subscribe', topic: 'terminal:does-not-exist' });
      const missing = await socket.waitFor(
        'SESSION_NOT_FOUND',
        (f) => f.code === 'SESSION_NOT_FOUND',
      );
      expect(missing.topic).toBe('terminal:does-not-exist');

      // the socket survived all of it, and nothing reached the shell
      socket.send({ type: 'ping' });
      await socket.waitFor('pong', (f) => f.type === 'pong');
      expect(socket.closed).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect((await snapshotOf(fixture, session.id)).snapshot.data).not.toContain('NOSUB');
      expect((await snapshotOf(fixture, session.id)).session.cols).toBe(100);
    });

    it('closes the socket (1008) for messages that break the contract', async () => {
      const { session } = await openFollowed();
      const topic = terminalTopic(session.id);
      const bad: unknown[] = [
        { type: 'terminal_input', topic, data: '' },
        { type: 'terminal_input', topic, data: 'x'.repeat(64 * 1024 + 1) },
        { type: 'terminal_input', topic, data: 42 },
        { type: 'terminal_input', topic },
        { type: 'terminal_input', topic: 'terminal:../etc', data: 'x' },
        { type: 'terminal_input', topic: 'terminal:a b', data: 'x' },
        { type: 'terminal_input', topic: 'executions', data: 'x' },
        { type: 'terminal_input', topic: 'terminal:', data: 'x' },
        { type: 'terminal_resize', topic, cols: 0, rows: 24 },
        { type: 'terminal_resize', topic, cols: 80, rows: 0 },
        { type: 'terminal_resize', topic, cols: 1001, rows: 24 },
        { type: 'terminal_resize', topic, cols: 80, rows: 501 },
        { type: 'terminal_resize', topic, cols: 80.5, rows: 24 },
        { type: 'terminal_resize', topic, cols: '80', rows: 24 },
        { type: 'terminal_resize', topic },
        { type: 'terminal_input' },
        { type: 'subscribe', topic: 'terminal:../x' },
        { type: 'resume', topic, afterSeq: -1 },
      ];
      for (const message of bad) {
        const socket = await connect();
        socket.subscribe(session.id);
        await socket.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');
        socket.send(message);
        const closed = await socket.waitForClose();
        expect(closed.code, JSON.stringify(message).slice(0, 80)).toBe(1008);
      }
      // the session itself is untouched
      expect((await snapshotOf(fixture, session.id)).session.state).toBe('running');
      expect((await snapshotOf(fixture, session.id)).session.cols).toBe(100);
    });

    it('closes the socket for text that is not JSON (1007) and for oversized frames (1009)', async () => {
      const notJson = await connect();
      notJson.send('echo hello');
      expect((await notJson.waitForClose()).code).toBe(1007);

      const { session } = await openFollowed();
      const huge = await connect();
      huge.subscribe(session.id);
      await huge.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');
      huge.send(
        JSON.stringify({
          type: 'terminal_input',
          topic: terminalTopic(session.id),
          data: 'x'.repeat(600_000),
        }),
      );
      expect((await huge.waitForClose()).code).toBe(1009);
      expect((await snapshotOf(fixture, session.id)).snapshot.data).not.toContain('xxxxxxxx');
    });

    it('accepts the largest legal input (64 KiB) in one message', async () => {
      const { session, socket } = await openFollowed();
      socket.input(session.id, `: ${'a'.repeat(64 * 1024 - 8)}\n`);
      socket.input(session.id, 'echo BIG-OK-$((7*6))\n');
      await socket.waitForText(session.id, 'BIG-OK-42');
      expect(socket.closed).toBeNull();
    });

    it('closes a socket that floods the channel, leaving the shell usable for others', async () => {
      const { session, socket } = await openFollowed();
      const flooder = await connect();
      flooder.subscribe(session.id);
      await flooder.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');
      for (let index = 0; index < 1500; index += 1) flooder.resize(session.id, 100, 30);
      const closed = await flooder.waitForClose();
      expect(closed.code).toBe(1008);
      expect(flooder.of('error').some((f) => f.code === 'RATE_LIMITED')).toBe(true);
      // the shell is still alive for well-behaved clients
      socket.input(session.id, 'echo STILL-$((8+1))\n');
      await socket.waitForText(session.id, 'STILL-9');
    });

    describe('rate limits (deterministic clock)', () => {
      function channelWithClock() {
        const sent: Array<Record<string, unknown>> = [];
        const closes: Array<[number | undefined, string | undefined]> = [];
        const written: string[] = [];
        const sizes: Array<[number, number]> = [];
        let now = 1_000_000;
        const peer: TerminalSocketPeer = {
          readyState: 1,
          bufferedAmount: 0,
          send: (data) => void sent.push(JSON.parse(data) as Record<string, unknown>),
          close: (code, reason) => void closes.push([code, reason]),
        };
        const stub = {
          attach: (id: string) => ({
            session: { id },
            snapshot: { data: '', lastSeq: 0, truncated: false, reset: false, droppedBytes: 0 },
            subscribe: () => ({ dispose: () => undefined }),
          }),
          input: (_id: string, data: string) => void written.push(data),
          resize: (_id: string, cols: number, rows: number) => void sizes.push([cols, rows]),
        } as unknown as TerminalsService;
        const channel = new TerminalSocketChannel(stub, peer, () => now);
        channel.attach('terminal:t1');
        sent.length = 0;
        const errors = () => sent.filter((frame) => frame['type'] === 'error');
        return {
          channel,
          sent,
          closes,
          written,
          sizes,
          errors,
          advance: (ms: number) => void (now += ms),
        };
      }

      it('accepts a burst of messages, drops the excess and recovers with time', () => {
        const rig = channelWithClock();
        for (let index = 0; index < MESSAGE_BURST; index += 1)
          rig.channel.resize('terminal:t1', 80, 24);
        expect(rig.sizes).toHaveLength(MESSAGE_BURST);
        expect(rig.errors()).toEqual([]);
        rig.channel.resize('terminal:t1', 81, 24);
        expect(rig.sizes).toHaveLength(MESSAGE_BURST); // dropped, not applied
        expect(rig.errors()).toHaveLength(1);
        expect(rig.errors()[0]).toMatchObject({ code: 'RATE_LIMITED', topic: 'terminal:t1' });
        rig.advance(1000); // refills MESSAGES_PER_SECOND tokens
        for (let index = 0; index < MESSAGES_PER_SECOND; index += 1) {
          rig.channel.resize('terminal:t1', 82, 24);
        }
        expect(rig.sizes).toHaveLength(MESSAGE_BURST + MESSAGES_PER_SECOND);
        expect(rig.errors()).toHaveLength(1);
        expect(rig.closes).toEqual([]);
      });

      it('limits the characters of input separately from the message count', () => {
        const rig = channelWithClock();
        const chunk = 'x'.repeat(64 * 1024);
        const fits = INPUT_CHARS_BURST / chunk.length;
        for (let index = 0; index < fits; index += 1) rig.channel.input('terminal:t1', chunk);
        expect(rig.written).toHaveLength(fits);
        rig.channel.input('terminal:t1', 'y');
        expect(rig.written).toHaveLength(fits);
        expect(rig.errors()[0]).toMatchObject({ code: 'RATE_LIMITED' });
        rig.advance(1000);
        rig.channel.input('terminal:t1', chunk);
        expect(rig.written).toHaveLength(fits + 1);
      });

      it('closes the socket after a long run of refused messages, and not before', () => {
        const rig = channelWithClock();
        for (let index = 0; index < MESSAGE_BURST; index += 1)
          rig.channel.resize('terminal:t1', 80, 24);
        for (let index = 0; index < MAX_LIMITED_STREAK - 1; index += 1) {
          rig.channel.resize('terminal:t1', 80, 24);
        }
        expect(rig.closes).toEqual([]);
        rig.advance(6); // 1.2 tokens: exactly one accepted message resets the streak
        rig.channel.resize('terminal:t1', 80, 24);
        for (let index = 0; index < MAX_LIMITED_STREAK - 1; index += 1) {
          rig.channel.resize('terminal:t1', 80, 24);
        }
        expect(rig.closes).toEqual([]);
        rig.channel.resize('terminal:t1', 80, 24);
        expect(rig.closes).toEqual([[1008, expect.any(String)]]);
        const sentBefore = rig.sent.length;
        rig.channel.resize('terminal:t1', 80, 24);
        expect(rig.sent.length).toBe(sentBefore); // nothing is sent to a closed socket
      });
    });

    it('limits how many terminals one socket follows (re-subscribing does not count twice)', () => {
      const sent: string[] = [];
      const peer: TerminalSocketPeer = {
        readyState: 1,
        bufferedAmount: 0,
        send: (data) => void sent.push(data),
        close: () => undefined,
      };
      const stub = {
        attach: (id: string) => ({
          session: { id },
          snapshot: { data: '', lastSeq: 0, truncated: false, reset: false, droppedBytes: 0 },
          subscribe: () => ({ dispose: () => undefined }),
        }),
      } as unknown as TerminalsService;
      const channel = new TerminalSocketChannel(stub, peer);
      for (let index = 0; index < MAX_TERMINALS_PER_SOCKET; index += 1) {
        channel.attach(`terminal:s${index}`);
      }
      channel.attach('terminal:s0'); // same topic again: re-attached, still 32 followed
      expect(sent.filter((frame) => frame.includes('"type":"error"'))).toEqual([]);
      channel.attach('terminal:one-too-many');
      expect(JSON.parse(sent[sent.length - 1] ?? '{}')).toMatchObject({
        type: 'error',
        code: 'TOO_MANY_TERMINALS',
        topic: 'terminal:one-too-many',
      });
      channel.dispose();
    });

    it('disconnects a client that cannot keep up instead of buffering without bound', async () => {
      const session = await openTerminal(fixture);
      const sent: string[] = [];
      const close = vi.fn();
      const peer: TerminalSocketPeer = {
        readyState: 1,
        bufferedAmount: 64 * 1024 * 1024,
        send: (data) => void sent.push(data),
        close,
      };
      const channel = new TerminalSocketChannel(fixture.server.projectsRuntime.terminals, peer);
      channel.attach(terminalTopic(session.id));
      fixture.server.projectsRuntime.terminals.input(session.id, 'echo flood-$((1+1))\n');
      await waitUntil('the slow-consumer close', () =>
        close.mock.calls.length > 0 ? true : undefined,
      );
      expect(close).toHaveBeenCalledWith(1013, expect.any(String));
      const frames = sent.length;
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(sent.length).toBe(frames); // nothing more is queued after the disconnect
      channel.dispose();
    });
  });

  describe('reconnecting', () => {
    function lineNumbers(text: string): number[] {
      return [...text.matchAll(/LINE(\d+)/g)].map((match) => Number(match[1]));
    }

    it('resumes from the last seq without losing or repeating output', async () => {
      const { session, socket: first } = await openFollowed();
      const topic = terminalTopic(session.id);
      first.input(session.id, 'for i in $(seq 1 300); do echo LINE$i; sleep 0.01; done\n');
      await first.waitForText(session.id, /LINE40\b/);

      // the connection drops; the last frame the client got defines where it resumes
      const received = first.of('terminal.output', topic);
      const lastSeq = received[received.length - 1]?.data?.['seq'] as number;
      expect(lastSeq).toBeGreaterThan(0);
      const heldText = first.text(session.id);
      first.terminate();

      const second = await connect();
      second.resume(session.id, lastSeq);
      const snapshot = await second.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');
      expect(snapshot.data?.['snapshot']).toMatchObject({ reset: false, truncated: false });
      expect(snapshot.data?.['session']).toMatchObject({ id: session.id, state: 'running' });
      await second.waitForText(session.id, /LINE300\b/, 20_000);

      // the live part continues right where the snapshot ended
      const live = second.of('terminal.output', topic);
      let expected = (snapshot.data?.['snapshot'].lastSeq as number) + 1;
      for (const frame of live) {
        expect(frame.data?.['seq']).toBe(expected);
        expected += 1;
      }
      // what the first connection held + what the resume delivered is the output, exactly once
      const numbers = lineNumbers(heldText + second.text(session.id));
      expect(numbers).toEqual(Array.from({ length: 300 }, (_, index) => index + 1));
    });

    it('answers a resume that is ahead of the session with a reset snapshot', async () => {
      const { session } = await openFollowed();
      const socket = await connect();
      socket.resume(session.id, 1_000_000);
      const frame = await socket.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');
      expect(frame.data?.['snapshot']).toMatchObject({ reset: true, truncated: true });
      expect(String(frame.data?.['snapshot'].data)).toContain('READY> ');
      expect(socket.of('resync_required')).toEqual([]);
    });

    it('resumes with seq 0 as a full replay and subscribing twice re-sends a fresh snapshot', async () => {
      const { session, socket } = await openFollowed();
      socket.input(session.id, 'echo twice-$((1+1))\n');
      await socket.waitForText(session.id, 'twice-2');
      const before = socket.of('terminal.snapshot').length;
      socket.resume(session.id, 0);
      await waitUntil(
        'a second snapshot',
        () => socket.of('terminal.snapshot').length > before || undefined,
      );
      const again = socket.of('terminal.snapshot')[before];
      expect(String(again?.data?.['snapshot'].data)).toContain('twice-2');
      // no duplicate live delivery after re-attaching: every seq arrives once
      socket.input(session.id, 'echo once-$((3+3))\n');
      await socket.waitForText(session.id, 'once-6');
      const seqs = socket.of('terminal.output').map((frame) => frame.data?.['seq'] as number);
      expect(new Set(seqs).size).toBe(seqs.length);
    });

    it('tells a client of a restarted backend that the session was lost, with no live events', async () => {
      const { session } = await openFollowed();
      const restarted = await fixture.reopen();
      const socket = await connect(restarted);
      socket.resume(session.id, 12);
      const frame = await socket.waitFor('the snapshot', (f) => f.type === 'terminal.snapshot');
      expect(frame.data?.['session']).toMatchObject({
        state: 'lost',
        recoverable: false,
        lostReason: 'backend_restarted',
      });
      expect(frame.data?.['snapshot']).toMatchObject({ data: '', reset: true, truncated: true });
      socket.input(session.id, 'echo nope\n');
      const refusal = await socket.waitFor('the refusal', (f) => f.type === 'error');
      expect(refusal.code).toBe('SESSION_NOT_RUNNING');
      socket.resize(session.id, 80, 24);
      await waitUntil('the second refusal', () => socket.of('error').length >= 2 || undefined);
    });
  });
});
