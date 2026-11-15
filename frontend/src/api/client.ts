import { asJson, jsonRequest } from "./http";

export interface AppConfigDto {
  sidebarCollapsed: boolean;
  bottomPanelSize: number;
  defaultTerminalProfileId: number | null;
  maxConcurrentExecutions: number;
  updatedAt: string;
}

export interface SystemInfoDto {
  platform: "windows" | "linux";
  appVersion: string;
}

export async function getConfig(): Promise<AppConfigDto> {
  return asJson(await fetch("/api/config"));
}

export async function updateConfig(
  partial: Partial<
    Pick<
      AppConfigDto,
      "sidebarCollapsed" | "bottomPanelSize" | "defaultTerminalProfileId" | "maxConcurrentExecutions"
    >
  >,
): Promise<AppConfigDto> {
  return asJson(await fetch("/api/config", jsonRequest("PUT", partial)));
}

export async function getSystemInfo(): Promise<SystemInfoDto> {
  const res = await fetch("/api/system/info");
  if (!res.ok) throw new Error(`GET /api/system/info failed: ${res.status}`);
  return res.json();
}

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "disconnected";

export interface RealtimeClientOptions {
  onStatusChange: (status: ConnectionStatus) => void;
  onHello?: (appVersion: string) => void;
}

/**
 * Owns WebSocket reconnection (contracts/websocket-events.md: the frontend owns
 * reconnection, not the backend). Transitions to "connected" only on a
 * `server.hello` application event, never on the raw socket `open` event, so a
 * TCP connect that never completes the app handshake doesn't falsely report
 * connected.
 */
export interface RealtimeMessage {
  type: string;
  [key: string]: unknown;
}

export class RealtimeClient {
  private socket: WebSocket | null = null;
  private backoffMs = 1000;
  private readonly maxBackoffMs = 10_000;
  private closedByCaller = false;
  private handshakeComplete = false;
  private readonly subscribers = new Map<string, Set<(message: RealtimeMessage) => void>>();
  private readonly connectedListeners = new Set<() => void>();

  constructor(private readonly options: RealtimeClientOptions) {}

  connect(): void {
    this.closedByCaller = false;
    this.options.onStatusChange("connecting");
    this.open();
  }

  /** Receives every server event of `type`. Returns an unsubscribe function. */
  subscribe<T extends { type: string }>(type: string, listener: (message: T) => void): () => void {
    let set = this.subscribers.get(type);
    if (!set) {
      set = new Set();
      this.subscribers.set(type, set);
    }
    const typed = listener as (message: RealtimeMessage) => void;
    set.add(typed);
    return () => set!.delete(typed);
  }

  /**
   * Called after every completed handshake — the first connect and each reconnect —
   * so state that lives on the server per connection (terminal sessions) can be re-attached.
   */
  onConnected(listener: () => void): () => void {
    this.connectedListeners.add(listener);
    if (this.handshakeComplete) listener();
    return () => this.connectedListeners.delete(listener);
  }

  /** Returns false (and drops the message) while not connected; callers re-send on onConnected. */
  send(message: RealtimeMessage): boolean {
    if (!this.socket || !this.handshakeComplete || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.socket.send(JSON.stringify(message));
    return true;
  }

  private open(): void {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
    this.socket = socket;

    socket.onmessage = (event) => {
      let message: RealtimeMessage;
      try {
        message = JSON.parse(event.data as string) as RealtimeMessage;
      } catch {
        return; // Ignore malformed frames; liveness is tracked via ping/close, not parse success.
      }
      if (message.type === "server.hello") {
        this.backoffMs = 1000;
        this.handshakeComplete = true;
        this.options.onStatusChange("connected");
        if (typeof message.appVersion === "string") this.options.onHello?.(message.appVersion);
        for (const listener of this.connectedListeners) listener();
        return;
      }
      for (const listener of this.subscribers.get(message.type) ?? []) listener(message);
    };

    socket.onclose = () => {
      this.handshakeComplete = false;
      if (this.closedByCaller) return;
      this.options.onStatusChange("reconnecting");
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      socket.close();
    };
  }

  private scheduleReconnect(): void {
    setTimeout(() => {
      if (this.closedByCaller) return;
      this.open();
    }, this.backoffMs);
    this.backoffMs = Math.min(this.backoffMs * 2, this.maxBackoffMs);
  }

  close(): void {
    this.closedByCaller = true;
    this.socket?.close();
  }
}
