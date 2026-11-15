import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import websocketPlugin from "@fastify/websocket";
import WebSocket from "ws";
import { registerOriginGuard } from "../../src/security/origin-guard.js";
import { registerWebSocketGateway } from "../../src/ws/gateway.js";
import { WsHub } from "../../src/ws/hub.js";

describe("Origin/Host guard", () => {
  let app: FastifyInstance;
  let port: number;

  beforeEach(async () => {
    app = Fastify();
    await app.register(websocketPlugin);
    // The port is only known after listen; register on a fixed probe port first.
    port = 47_000 + Math.floor(Math.random() * 1000);
    registerOriginGuard(app, { port });
    app.post("/api/danger", async () => ({ ran: true }));
    app.get("/api/ok", async () => ({ ok: true }));
    registerWebSocketGateway(app, new WsHub());
    await app.listen({ port, host: "127.0.0.1" });
  });

  afterEach(async () => {
    await app.close();
  });

  const host = () => `127.0.0.1:${port}`;

  it("allows the app's own origin and requests without an Origin", async () => {
    const plain = await app.inject({ method: "GET", url: "/api/ok", headers: { host: host() } });
    expect(plain.statusCode).toBe(200);
    const fromApp = await app.inject({
      method: "POST",
      url: "/api/danger",
      headers: { host: host(), origin: "http://127.0.0.1:5173" },
    });
    expect(fromApp.statusCode).toBe(200);
  });

  it("rejects a cross-site request, including a CORS-preflight-free text/plain POST", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/danger",
      headers: { host: host(), origin: "https://evil.example", "content-type": "text/plain" },
      payload: "x",
    });
    expect(response.statusCode).toBe(403);
  });

  it("rejects a DNS-rebinding request whose Host is not this server", async () => {
    const response = await app.inject({ method: "GET", url: "/api/ok", headers: { host: `evil.example:${port}` } });
    expect(response.statusCode).toBe(403);
  });

  it("refuses a WebSocket handshake from a foreign origin", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: "https://evil.example" });
    const status = await new Promise<number>((resolve) => {
      socket.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
      socket.on("open", () => resolve(101));
    });
    expect(status).toBe(403);
  });

  it("accepts a WebSocket handshake from the app's own origin", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: "http://127.0.0.1:5173" });
    const first = await new Promise<{ type: string }>((resolve, reject) => {
      socket.once("message", (data) => resolve(JSON.parse(data.toString())));
      socket.once("error", reject);
    });
    expect(first.type).toBe("server.hello");
    socket.close();
  });
});
