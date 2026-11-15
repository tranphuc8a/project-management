export interface AppConfigDto {
  sidebarCollapsed: boolean;
  bottomPanelSize: number;
  defaultTerminalProfileId: number | null;
  updatedAt: string;
}

export interface SystemInfoDto {
  platform: "windows" | "linux";
  appVersion: string;
}

export async function getConfig(): Promise<AppConfigDto> {
  const res = await fetch("/api/config");
  if (!res.ok) throw new Error(`GET /api/config failed: ${res.status}`);
  return res.json();
}

export async function updateConfig(
  partial: Partial<
    Pick<AppConfigDto, "sidebarCollapsed" | "bottomPanelSize" | "defaultTerminalProfileId">
  >,
): Promise<AppConfigDto> {
  const res = await fetch("/api/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(partial),
  });
  if (!res.ok) throw new Error(`PUT /api/config failed: ${res.status}`);
  return res.json();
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
export class RealtimeClient {
  private socket: WebSocket | null = null;
  private backoffMs = 1000;
  private readonly maxBackoffMs = 10_000;
  private closedByCaller = false;

  constructor(private readonly options: RealtimeClientOptions) {}

  connect(): void {
    this.closedByCaller = false;
    this.options.onStatusChange("connecting");
    this.open();
  }

  private open(): void {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
    this.socket = socket;

    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data as string) as { type: string; appVersion?: string };
        if (message.type === "server.hello") {
          this.backoffMs = 1000;
          this.options.onStatusChange("connected");
          if (message.appVersion) this.options.onHello?.(message.appVersion);
        }
      } catch {
        // Ignore malformed frames; liveness is tracked via ping/close, not parse success.
      }
    };

    socket.onclose = () => {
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
