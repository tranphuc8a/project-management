import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import websocketPlugin from "@fastify/websocket";
import WebSocket from "ws";
import { registerWebSocketGateway } from "../../src/ws/gateway.js";

describe("WebSocket gateway", () => {
  let app: FastifyInstance;
  let address: string;

  beforeEach(async () => {
    app = Fastify();
    await app.register(websocketPlugin);
    registerWebSocketGateway(app);
    address = await app.listen({ port: 0, host: "127.0.0.1" });
  });

  afterEach(async () => {
    await app.close();
  });

  it("sends server.hello immediately after connection is accepted", async () => {
    const wsUrl = address.replace("http://", "ws://") + "/ws";
    const socket = new WebSocket(wsUrl);

    const message = await new Promise<{ type: string; appVersion: string }>((resolve, reject) => {
      socket.once("message", (data) => resolve(JSON.parse(data.toString())));
      socket.once("error", reject);
    });

    expect(message.type).toBe("server.hello");
    expect(typeof message.appVersion).toBe("string");
    socket.close();
  });
});
