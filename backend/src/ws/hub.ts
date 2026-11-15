import { randomUUID } from "node:crypto";

export interface ServerEvent {
  type: string;
  [key: string]: unknown;
}

export interface ClientMessage {
  type: string;
  [key: string]: unknown;
}

/** The subset of a `ws` WebSocket the hub needs — keeps it testable without a server. */
export interface HubSocket {
  readonly readyState: number;
  readonly OPEN: number;
  send(data: string): void;
  on(event: "message", listener: (data: unknown) => void): void;
  on(event: "close", listener: () => void): void;
}

type MessageHandler = (connectionId: string, message: ClientMessage) => void;

/**
 * One realtime channel, many event types (contracts/websocket-events.md):
 * modules register handlers for the client message types they own and emit
 * either to everyone (`broadcast`, e.g. execution events) or to one connection
 * (`sendTo`, e.g. a terminal session's output, which belongs to one viewer).
 */
export class WsHub {
  private readonly connections = new Map<string, HubSocket>();
  private readonly handlers = new Map<string, MessageHandler>();
  private readonly connectListeners: Array<(connectionId: string) => void> = [];
  private readonly disconnectListeners: Array<(connectionId: string) => void> = [];

  constructor(private readonly log: (message: string, error?: unknown) => void = () => {}) {}

  attach(socket: HubSocket): string {
    const connectionId = randomUUID();
    this.connections.set(connectionId, socket);
    for (const listener of this.connectListeners) listener(connectionId);

    socket.on("message", (raw) => this.dispatch(connectionId, raw));
    socket.on("close", () => {
      this.connections.delete(connectionId);
      for (const listener of this.disconnectListeners) listener(connectionId);
    });

    return connectionId;
  }

  broadcast(event: ServerEvent): void {
    const payload = JSON.stringify(event);
    for (const socket of this.connections.values()) {
      if (socket.readyState === socket.OPEN) socket.send(payload);
    }
  }

  /** Returns false when the connection is gone, so callers can react (e.g. start a grace period). */
  sendTo(connectionId: string, event: ServerEvent): boolean {
    const socket = this.connections.get(connectionId);
    if (!socket || socket.readyState !== socket.OPEN) return false;
    socket.send(JSON.stringify(event));
    return true;
  }

  registerHandler(type: string, handler: MessageHandler): void {
    this.handlers.set(type, handler);
  }

  onConnect(listener: (connectionId: string) => void): void {
    this.connectListeners.push(listener);
  }

  onDisconnect(listener: (connectionId: string) => void): void {
    this.disconnectListeners.push(listener);
  }

  private dispatch(connectionId: string, raw: unknown): void {
    let message: unknown;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return; // Malformed frames are ignored, not fatal to the connection.
    }
    if (!message || typeof message !== "object" || typeof (message as ClientMessage).type !== "string") {
      return;
    }
    const handler = this.handlers.get((message as ClientMessage).type);
    if (!handler) return;
    try {
      handler(connectionId, message as ClientMessage);
    } catch (error) {
      this.log(`WebSocket handler for "${(message as ClientMessage).type}" failed`, error);
    }
  }
}
