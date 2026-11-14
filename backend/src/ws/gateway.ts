import type { FastifyInstance } from "fastify";
import { APP_VERSION } from "../api/system.js";

const PING_INTERVAL_MS = 15_000;

/**
 * server.hello is sent immediately on connect so the frontend can distinguish
 * a completed application handshake from a raw socket `open` event
 * (contracts/websocket-events.md). Liveness uses native WebSocket ping frames,
 * not an application-level event.
 */
export function registerWebSocketGateway(app: FastifyInstance): void {
  app.get("/ws", { websocket: true }, (socket) => {
    socket.send(JSON.stringify({ type: "server.hello", appVersion: APP_VERSION }));

    const pingTimer = setInterval(() => {
      if (socket.readyState === socket.OPEN) {
        socket.ping();
      }
    }, PING_INTERVAL_MS);

    socket.on("close", () => {
      clearInterval(pingTimer);
    });
  });
}
