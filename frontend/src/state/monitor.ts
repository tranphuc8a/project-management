import { useEffect } from "react";
import { create } from "zustand";
import type { ManagedProcess } from "../api/processes";
import type { PortEntry } from "../api/ports";
import { realtimeClient } from "./connectionState";

export type MonitorTopic = "processes" | "ports";

interface MonitorState {
  processes: ManagedProcess[] | null;
  ports: PortEntry[] | null;
  sampledAt: Partial<Record<MonitorTopic, number>>;
  errors: Partial<Record<MonitorTopic, string>>;
}

/**
 * Live process and port snapshots (contracts/processes-ports-api.md). The
 * backend samples only while someone is subscribed, so screens subscribe while
 * mounted and the store unsubscribes when the last of them goes away.
 */
export const useMonitor = create<MonitorState>(() => ({
  processes: null,
  ports: null,
  sampledAt: {},
  errors: {},
}));

type Messenger = (message: { type: string; [key: string]: unknown }) => boolean;
let messenger: Messenger = (message) => realtimeClient.send(message);

/** Replaces the WebSocket send, for tests. */
export function setMonitorMessenger(next: Messenger): void {
  messenger = next;
}

const users: Record<MonitorTopic, number> = { processes: 0, ports: 0 };

/** Returns the unsubscribe function. A subscribe sent while offline is repeated on (re)connect. */
export function subscribeMonitor(topic: MonitorTopic): () => void {
  users[topic]++;
  if (users[topic] === 1) messenger({ type: "monitor.subscribe", topics: [topic] });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    users[topic]--;
    if (users[topic] === 0) messenger({ type: "monitor.unsubscribe", topics: [topic] });
  };
}

export function useMonitorSubscription(topic: MonitorTopic): void {
  useEffect(() => subscribeMonitor(topic), [topic]);
}

type MonitorEvent =
  | { type: "processes.snapshot"; sampledAt: number; processes: ManagedProcess[] }
  | { type: "ports.snapshot"; sampledAt: number; ports: PortEntry[] }
  | { type: "monitor.error"; topic: MonitorTopic; message: string };

export function receiveMonitorEvent(event: MonitorEvent): void {
  useMonitor.setState((state) => {
    if (event.type === "monitor.error") return { errors: { ...state.errors, [event.topic]: event.message } };
    const topic: MonitorTopic = event.type === "processes.snapshot" ? "processes" : "ports";
    const data = event.type === "processes.snapshot" ? { processes: event.processes } : { ports: event.ports };
    return {
      ...data,
      sampledAt: { ...state.sampledAt, [topic]: event.sampledAt },
      errors: { ...state.errors, [topic]: undefined },
    };
  });
}

for (const type of ["processes.snapshot", "ports.snapshot", "monitor.error"]) {
  realtimeClient.subscribe<MonitorEvent>(type, receiveMonitorEvent);
}

// Subscriptions live on the server per connection: renew them after every reconnect.
realtimeClient.onConnected(() => {
  const topics = (Object.keys(users) as MonitorTopic[]).filter((topic) => users[topic] > 0);
  if (topics.length > 0) messenger({ type: "monitor.subscribe", topics });
});
