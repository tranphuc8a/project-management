import { create } from "zustand";
import { RealtimeClient, type ConnectionStatus } from "../api/client";

interface ConnectionState {
  status: ConnectionStatus;
  appVersion: string | null;
  client: RealtimeClient | null;
  connect: () => void;
}

export const useConnectionState = create<ConnectionState>((set, get) => ({
  status: "connecting",
  appVersion: null,
  client: null,
  connect: () => {
    if (get().client) return;
    const client = new RealtimeClient({
      onStatusChange: (status) => set({ status }),
      onHello: (appVersion) => set({ appVersion }),
    });
    set({ client });
    client.connect();
  },
}));
