import type { FastifyInstance } from "fastify";
import { APP_VERSION } from "../api/system.js";
import type { WsHub } from "./hub.js";

const PING_INTERVAL_MS = 15_000;

/**
 * server.hello is sent immediately on connect, before the connection is handed
 * to the hub, so the frontend can distinguish a completed application handshake
 * from a raw socket `open` event and it is always the first message
 * (contracts/websocket-events.md). Liveness uses native WebSocket ping frames,
 * not an application-level event.
 */
export function registerWebSocketGateway(app: FastifyInstance, hub: WsHub): void {
  app.get("/ws", { websocket: true }, (socket) => {
    socket.send(JSON.stringify({ type: "server.hello", appVersion: APP_VERSION }));
    hub.attach(socket);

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
