import type { ExecutionDto } from '@dwp/contracts';
import { ExecutionInputError, ExecutionNotFoundError } from '@dwp/modules';
import type WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ExecutionInputChannel,
  type ExecutionInputPort,
} from '../../src/realtime/execution-socket';
import {
  INPUT_CHARS_BURST,
  MAX_LIMITED_STREAK,
  MESSAGE_BURST,
  TokenBucket,
} from '../../src/realtime/rate-limit';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';
import { PTY_TESTS_SUPPORTED, waitUntil } from '../helpers/terminals';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const TOPIC = 'execution:e1';

describe('ExecutionInputChannel (guards, no real process)', () => {
  interface Sent {
    type: string;
    topic: string;
    code: string;
    message: string;
  }

  function setup(port: Partial<ExecutionInputPort> = {}, subscribed = true) {
    const sent: Sent[] = [];
    const closes: Array<[number | undefined, string | undefined]> = [];
    const calls: string[] = [];
    const warnings: Array<{ details: Record<string, unknown>; message: string }> = [];
    let clock = 1_000;
    const channel = new ExecutionInputChannel(
      {
        sendInput: (id, data) => void calls.push(`input:${id}:${data.length}`),
        resizeTerminal: (id, cols, rows) => void calls.push(`resize:${id}:${cols}x${rows}`),
        ...port,
      },
      {
        readyState: 1,
        send: (data) => void sent.push(JSON.parse(data) as Sent),
        close: (code, reason) => void closes.push([code, reason]),
      },
      () => subscribed,
      {
        now: () => clock,
        log: { warn: (details, message) => void warnings.push({ details, message }) },
      },
    );
    return {
      channel,
      sent,
      closes,
      calls,
      warnings,
      advance: (ms: number) => void (clock += ms),
    };
  }

  it('forwards input and resize of a subscribed topic to the service', () => {
    const { channel, calls, sent } = setup();
    channel.input(TOPIC, 'ls\r');
    channel.resize(TOPIC, 90, 30);
    expect(calls).toEqual(['input:e1:3', 'resize:e1:90x30']);
    expect(sent).toEqual([]);
  });

  it('refuses a topic the socket did not subscribe to (NOT_SUBSCRIBED) without touching the service', () => {
    const { channel, calls, sent } = setup({}, false);
    channel.input(TOPIC, 'x');
    channel.resize(TOPIC, 80, 24);
    expect(calls).toEqual([]);
    expect(sent.map((frame) => frame.code)).toEqual(['NOT_SUBSCRIBED', 'NOT_SUBSCRIBED']);
    expect(sent[0]).toMatchObject({ type: 'error', topic: TOPIC });
  });

  it('maps service refusals to error frames and keeps the socket usable', () => {
    const refusal = (error: Error) => ({
      sendInput: () => {
        throw error;
      },
    });
    for (const [error, code] of [
      [new ExecutionNotFoundError('e1'), 'EXECUTION_NOT_FOUND'],
      [new ExecutionInputError('NOT_INTERACTIVE', 'pipe'), 'NOT_INTERACTIVE'],
      [new ExecutionInputError('NOT_RUNNING', 'ended'), 'NOT_RUNNING'],
      [new ExecutionInputError('INVALID_INPUT', 'big'), 'INVALID_INPUT'],
    ] as const) {
      const { channel, sent, closes } = setup(refusal(error));
      channel.input(TOPIC, 'x');
      expect(sent).toHaveLength(1);
      expect(sent[0]?.code).toBe(code);
      expect(closes).toEqual([]);
    }
  });

  it('never puts the typed text in logs or error frames, even when the service fails oddly', () => {
    const secret = 'S3CR3T-password-123';
    const { channel, sent, warnings } = setup({
      sendInput: (_id, data) => {
        throw new TypeError(`boom while writing ${data}`);
      },
    });
    channel.input(TOPIC, secret);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.code).toBe('EXECUTION_ERROR');
    expect(JSON.stringify(sent)).not.toContain(secret);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.details).toEqual({
      executionId: 'e1',
      bytes: secret.length,
      errorName: 'TypeError',
    });
    expect(JSON.stringify(warnings)).not.toContain(secret);
  });

  it('limits the message rate: refuses the excess, refills over time, closes a flooding client', () => {
    const { channel, calls, sent, closes, advance } = setup();
    for (let index = 0; index < MESSAGE_BURST; index += 1) channel.resize(TOPIC, 80, 24);
    expect(calls).toHaveLength(MESSAGE_BURST);
    expect(sent).toEqual([]);

    channel.resize(TOPIC, 80, 24);
    expect(sent.map((frame) => frame.code)).toEqual(['RATE_LIMITED']);
    expect(calls).toHaveLength(MESSAGE_BURST);

    advance(1000);
    channel.resize(TOPIC, 80, 24);
    expect(calls).toHaveLength(MESSAGE_BURST + 1);

    for (let index = 0; index < MAX_LIMITED_STREAK + 200; index += 1) channel.resize(TOPIC, 1, 1);
    expect(closes).toEqual([[1008, 'Too many execution messages.']]);
    const countAtClose = calls.length;
    channel.input(TOPIC, 'after');
    expect(calls).toHaveLength(countAtClose);
  });

  it('limits the characters of input as well', () => {
    const { channel, calls, sent } = setup();
    const chunk = 'x'.repeat(64 * 1024);
    for (let index = 0; index < INPUT_CHARS_BURST / chunk.length; index += 1)
      channel.input(TOPIC, chunk);
    expect(sent).toEqual([]);
    channel.input(TOPIC, chunk);
    expect(sent.map((frame) => frame.code)).toEqual(['RATE_LIMITED']);
    expect(calls).toHaveLength(INPUT_CHARS_BURST / chunk.length);
  });

  it('shares its token bucket with the terminal channel (refills at the given rate)', () => {
    const bucket = new TokenBucket(2, 1, 0);
    expect(bucket.take(2, 0)).toBe(true);
    expect(bucket.take(1, 0)).toBe(false);
    expect(bucket.take(1, 1000)).toBe(true);
  });
});

interface Frame {
  seq?: number;
  topic?: string;
  type: string;
  code?: string;
  data?: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

class TestSocket {
  readonly frames: Frame[] = [];
  closed: { code: number; reason: string } | null = null;
  private ws!: WebSocket;

  static async connect(fixture: ApiFixture): Promise<TestSocket> {
    const client = new TestSocket();
    client.ws = (await fixture.server.injectWS(
      '/ws',
      { headers: fixture.headers },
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
    this.ws.send(JSON.stringify(message));
  }

  subscribe(id: string): void {
    this.send({ type: 'subscribe', topic: `execution:${id}` });
  }

  input(id: string, data: string): void {
    this.send({ type: 'execution_input', topic: `execution:${id}`, data });
  }

  resize(id: string, cols: number, rows: number): void {
    this.send({ type: 'execution_resize', topic: `execution:${id}`, cols, rows });
  }

  errors(): Frame[] {
    return this.frames.filter((frame) => frame.type === 'error');
  }

  /** Everything the execution printed, as the web client would write it into its terminal. */
  text(id: string): string {
    return this.frames
      .filter((frame) => frame.topic === `execution:${id}` && frame.type === 'execution.output')
      .flatMap((frame) => (frame.data?.['entries'] as Array<{ text: string }>).map((e) => e.text))
      .join('');
  }

  waitForText(id: string, matcher: string, timeoutMs = 10_000) {
    return waitUntil(
      `socket text ${matcher}`,
      () => (this.text(id).includes(matcher) ? this.text(id) : undefined),
      timeoutMs,
    );
  }

  waitForError(code: string) {
    return waitUntil(`error ${code}`, () => this.errors().find((frame) => frame.code === code));
  }

  waitForClose() {
    return waitUntil('close', () => this.closed ?? undefined);
  }

  close(): void {
    if (this.closed === null) this.ws.close();
  }
}

const ASK_SCRIPT = `
process.stdout.write('ready> ');
process.stdin.setEncoding('utf8');
process.stdout.on('resize', () => console.log('resized:' + process.stdout.columns + 'x' + process.stdout.rows));
process.stdin.on('data', (text) => {
  if (text.includes('quit')) process.exit(0);
  console.log('got:' + JSON.stringify(text.trim()) + ' tty:' + process.stdout.isTTY);
});
setInterval(() => {}, 1000);
`;

describe.skipIf(!PTY_TESTS_SUPPORTED)('execution input over the WebSocket (real PTY)', () => {
  let fixture: ApiFixture;
  let sockets: TestSocket[];

  async function connect(): Promise<TestSocket> {
    const socket = await TestSocket.connect(fixture);
    sockets.push(socket);
    return socket;
  }

  async function start(actionId: string, tty?: boolean): Promise<ExecutionDto> {
    const response = await fixture.api(
      'POST',
      `/api/v1/actions/${actionId}/run`,
      tty === undefined ? {} : { tty },
    );
    expect(response.statusCode).toBe(202);
    return response.json().data as ExecutionDto;
  }

  const waitRunning = (id: string) =>
    waitUntil('running', async () => {
      const response = await fixture.api('GET', `/api/v1/executions/${id}`);
      return response.json().data.state === 'running' ? true : undefined;
    });

  beforeEach(async () => {
    sockets = [];
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    for (const socket of sockets) socket.close();
    await fixture.close();
  });

  it('types into a running tty execution, resizes it, and Ctrl+C ends it', async () => {
    const action = await fixture.createAction('ask', ASK_SCRIPT);
    const execution = await start(action, true);
    expect(execution.tty).toBe(true);
    const socket = await connect();
    socket.subscribe(execution.id);
    await waitRunning(execution.id);
    await socket.waitForText(execution.id, 'ready> ');

    socket.input(execution.id, 'hello world\r');
    await socket.waitForText(execution.id, 'got:"hello world" tty:true');

    socket.resize(execution.id, 91, 33);
    await socket.waitForText(execution.id, 'resized:91x33');

    socket.input(execution.id, '\x03');
    const done = await fixture.waitForTerminal(execution.id);
    expect(done.state).not.toBe('running');
    expect(socket.errors()).toEqual([]);

    // The log holds the terminal's output only: everything is stdout, nothing was invented.
    const output = (await fixture.api('GET', `/api/v1/executions/${execution.id}/output`)).json()
      .data as { entries: Array<{ stream: string }> };
    expect(new Set(output.entries.map((entry) => entry.stream))).toEqual(new Set(['stdout']));
  });

  it('refuses input before subscribing, on pipe executions and after the end', async () => {
    const action = await fixture.createAction('ask', ASK_SCRIPT);
    const tty = await start(action, true);
    const socket = await connect();
    await waitRunning(tty.id);

    socket.input(tty.id, 'too early\r');
    await socket.waitForError('NOT_SUBSCRIBED');

    socket.subscribe(tty.id);
    socket.input(tty.id, 'quit\r');
    await fixture.waitForTerminal(tty.id);
    socket.input(tty.id, 'late\r');
    await socket.waitForError('NOT_RUNNING');
    socket.resize(tty.id, 80, 24);
    await waitUntil('second NOT_RUNNING', () =>
      socket.errors().filter((frame) => frame.code === 'NOT_RUNNING').length >= 2
        ? true
        : undefined,
    );

    const pipeAction = await fixture.createAction(
      'pipe',
      "console.log('p'); setInterval(() => {}, 1000);",
    );
    const pipe = await start(pipeAction);
    expect(pipe.tty).toBe(false);
    socket.subscribe(pipe.id);
    await waitRunning(pipe.id);
    socket.input(pipe.id, 'x\r');
    await socket.waitForError('NOT_INTERACTIVE');
    await fixture.api('POST', `/api/v1/executions/${pipe.id}/cancel`);

    socket.subscribe('missing-execution');
    socket.input('missing-execution', 'x');
    await socket.waitForError('EXECUTION_NOT_FOUND');
    expect(socket.closed).toBeNull();
  });

  it('closes the socket on input over 64 KiB and on a malformed resize', async () => {
    const big = await connect();
    big.subscribe('whatever');
    big.input('whatever', 'x'.repeat(64 * 1024 + 1));
    expect((await big.waitForClose()).code).toBe(1008);

    const bad = await connect();
    bad.subscribe('whatever');
    bad.resize('whatever', 0, 24);
    expect((await bad.waitForClose()).code).toBe(1008);
  });

  it('keeps tty on rerun and announces the capability in /health', async () => {
    const health = (await fixture.api('GET', '/api/v1/health')).json().data as {
      features: string[];
    };
    expect(health.features).toContain('executions.tty');

    const action = await fixture.createAction('quick', "console.log('hi')");
    const first = await start(action, true);
    await fixture.waitForTerminal(first.id);
    const rerun = await fixture.api('POST', `/api/v1/executions/${first.id}/rerun`);
    expect(rerun.statusCode).toBe(202);
    expect(rerun.json().data.tty).toBe(true);
    const detail = await fixture.waitForTerminal(rerun.json().data.id as string);
    expect(detail.tty).toBe(true);
    const listed = (await fixture.api('GET', '/api/v1/executions')).json().data as ExecutionDto[];
    expect(listed.every((item) => typeof item.tty === 'boolean')).toBe(true);
  });
});

describe('DWP_EXEC_TTY=off', () => {
  it('refuses tty runs (409 TTY_UNAVAILABLE) and does not announce the capability', async () => {
    const fixture = await createApiFixture({ execTty: false });
    try {
      const health = (await fixture.api('GET', '/api/v1/health')).json().data as {
        features: string[];
      };
      expect(health.features).not.toContain('executions.tty');

      const action = await fixture.createAction('quick', "console.log('hi')");
      const refused = await fixture.api('POST', `/api/v1/actions/${action}/run`, { tty: true });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.details).toMatchObject({ errorCode: 'TTY_UNAVAILABLE' });

      const piped = await fixture.api('POST', `/api/v1/actions/${action}/run`, { tty: false });
      expect(piped.statusCode).toBe(202);
      expect(piped.json().data.tty).toBe(false);
    } finally {
      await fixture.close();
    }
  });
});
