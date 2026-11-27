import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getRealtimeClient, type RealtimeStatus, type TopicHandlers } from './realtime';

/** Current WebSocket status; `connected` is the only state in which REST polling can relax. */
export function useRealtimeStatus(): RealtimeStatus {
  const client = getRealtimeClient();
  return useSyncExternalStore(
    (listener) => client.onStatus(listener),
    client.getStatus,
    () => 'idle',
  );
}

/**
 * Subscribes to a topic for the lifetime of the component (or until `topic` becomes null).
 * Handlers may change every render; the latest ones are always used.
 */
export function useRealtimeTopic(topic: string | null, handlers: TopicHandlers): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    if (!topic) return undefined;
    return getRealtimeClient().subscribe(topic, {
      onEvent: (event) => latest.current.onEvent(event),
      onResync: (reason) => latest.current.onResync?.(reason),
    });
  }, [topic]);
}
