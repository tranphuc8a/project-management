import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import websocketPlugin from "@fastify/websocket";
import WebSocket from "ws";
import { registerWebSocketGateway } from "../../src/ws/gateway.js";
import { WsHub, type ClientMessage } from "../../src/ws/hub.js";

interface Message {
  type: string;
  [key: string]: unknown;
}

/** Connects and resolves once server.hello arrives; collects every later message. */
async function connect(url: string): Promise<{ socket: WebSocket; hello: Message; received: Message[] }> {
  const socket = new WebSocket(url);
  const received: Message[] = [];
  const hello = await new Promise<Message>((resolve, reject) => {
    socket.once("message", (data) => resolve(JSON.parse(data.toString())));
    socket.once("error", reject);
  });
  socket.on("message", (data) => received.push(JSON.parse(data.toString())));
  return { socket, hello, received };
}

async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("WebSocket gateway and hub", () => {
  let app: FastifyInstance;
  let hub: WsHub;
  let wsUrl: string;
  const sockets: WebSocket[] = [];

  beforeEach(async () => {
    app = Fastify();
    hub = new WsHub();
    await app.register(websocketPlugin);
    registerWebSocketGateway(app, hub);
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    wsUrl = address.replace("http://", "ws://") + "/ws";
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.close();
    await app.close();
  });

  async function open() {
    const connection = await connect(wsUrl);
    sockets.push(connection.socket);
    return connection;
  }

  it("sends server.hello as the first message", async () => {
    const { hello } = await open();
    expect(hello.type).toBe("server.hello");
    expect(typeof hello.appVersion).toBe("string");
  });

  it("broadcast reaches every connected client", async () => {
    const a = await open();
    const b = await open();

    hub.broadcast({ type: "test.event", value: 1 });

    await waitFor(() => a.received.length > 0 && b.received.length > 0);
    expect(a.received[0]).toEqual({ type: "test.event", value: 1 });
    expect(b.received[0]).toEqual({ type: "test.event", value: 1 });
  });

  it("sendTo reaches only its target, and dispatches client messages to registered handlers", async () => {
    const handled: Array<{ connectionId: string; message: ClientMessage }> = [];
    hub.registerHandler("test.ping", (connectionId, message) => {
      handled.push({ connectionId, message });
      hub.sendTo(connectionId, { type: "test.pong" });
    });

    const a = await open();
    const b = await open();

    a.socket.send(JSON.stringify({ type: "test.ping", n: 7 }));

    await waitFor(() => a.received.length > 0);
    expect(a.received[0]).toEqual({ type: "test.pong" });
    expect(handled[0].message).toEqual({ type: "test.ping", n: 7 });
    // Give b a moment: it must never receive the targeted reply.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(b.received).toEqual([]);
  });

  it("notifies disconnect listeners with the connection id that closed", async () => {
    let connectionId: string | undefined;
    hub.registerHandler("test.whoami", (id) => {
      connectionId = id;
    });
    const disconnected: string[] = [];
    hub.onDisconnect((id) => disconnected.push(id));

    const a = await open();
    a.socket.send(JSON.stringify({ type: "test.whoami" }));
    await waitFor(() => connectionId !== undefined);

    a.socket.close();
    await waitFor(() => disconnected.length > 0);
    expect(disconnected).toEqual([connectionId]);
  });
});
