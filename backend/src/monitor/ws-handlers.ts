import type { ClientMessage, WsHub } from "../ws/hub.js";
import { MONITOR_TOPICS, type MonitorSampler, type MonitorTopic } from "../processes/sampler.js";

/**
 * `monitor.subscribe` / `monitor.unsubscribe` (contracts/processes-ports-api.md).
 * A dropped connection ends its subscriptions, so sampling stops when the last
 * viewer goes away.
 */
export function registerMonitorHandlers(hub: WsHub, sampler: MonitorSampler): void {
  hub.registerHandler("monitor.subscribe", (connectionId, message) => sampler.subscribe(connectionId, topicsOf(message)));
  hub.registerHandler("monitor.unsubscribe", (connectionId, message) =>
    sampler.unsubscribe(connectionId, topicsOf(message)),
  );
  hub.onDisconnect((connectionId) => sampler.connectionDropped(connectionId));
}

function topicsOf(message: ClientMessage): MonitorTopic[] {
  if (!Array.isArray(message.topics)) return [];
  return MONITOR_TOPICS.filter((topic) => (message.topics as unknown[]).includes(topic));
}
