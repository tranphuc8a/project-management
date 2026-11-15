import type { ClientMessage, WsHub } from "../ws/hub.js";
import type { TerminalSessionRegistry } from "./sessions.js";

const MAX_DIMENSION = 1000;
const MAX_SESSION_ID_LENGTH = 100;

function sessionIdOf(message: ClientMessage): string | null {
  const id = message.sessionId;
  return typeof id === "string" && id.length > 0 && id.length <= MAX_SESSION_ID_LENGTH ? id : null;
}

function dimension(value: unknown): number | null {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_DIMENSION
    ? (value as number)
    : null;
}

/** Client → server terminal messages (contracts/websocket-events.md). Malformed messages are ignored. */
export function registerTerminalHandlers(hub: WsHub, registry: TerminalSessionRegistry): void {
  hub.registerHandler("terminal.open", (connectionId, message) => {
    const sessionId = sessionIdOf(message);
    const cols = dimension(message.cols);
    const rows = dimension(message.rows);
    if (!sessionId || cols === null || rows === null) return;
    const profileId = message.terminalProfileId;
    registry.open(sessionId, connectionId, {
      terminalProfileId: Number.isInteger(profileId) ? (profileId as number) : null,
      cols,
      rows,
    });
  });

  hub.registerHandler("terminal.input", (connectionId, message) => {
    const sessionId = sessionIdOf(message);
    if (!sessionId || typeof message.data !== "string") return;
    registry.input(sessionId, connectionId, message.data);
  });

  hub.registerHandler("terminal.resize", (connectionId, message) => {
    const sessionId = sessionIdOf(message);
    const cols = dimension(message.cols);
    const rows = dimension(message.rows);
    if (!sessionId || cols === null || rows === null) return;
    registry.resize(sessionId, connectionId, cols, rows);
  });

  hub.registerHandler("terminal.close", (connectionId, message) => {
    const sessionId = sessionIdOf(message);
    if (sessionId) registry.close(sessionId, connectionId);
  });

  hub.onDisconnect((connectionId) => registry.connectionDropped(connectionId));
}
