import { create } from "zustand";
import { RealtimeClient, type ConnectionStatus } from "../api/client";

interface ConnectionState {
  status: ConnectionStatus;
  appVersion: string | null;
  connected: boolean;
  connect: () => void;
}

export const useConnectionState = create<ConnectionState>((set, get) => ({
  status: "connecting",
  appVersion: null,
  connected: false,
  connect: () => {
    if (get().connected) return;
    set({ connected: true });
    realtimeClient.connect();
  },
}));

/**
 * The one WebSocket client for the whole app (one realtime channel, many event
 * types). Created at module load — not on connect — so stores can subscribe to
 * event types before the first connection is made.
 */
export const realtimeClient = new RealtimeClient({
  onStatusChange: (status) => useConnectionState.setState({ status }),
  onHello: (appVersion) => useConnectionState.setState({ appVersion }),
});
