import { useSyncExternalStore } from 'react';

// One shared 1 s timer for every clock and countdown on the canvas: the cards that need a tick
// subscribe, the timer runs only while somebody listens (200 cards do not own 200 intervals).

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let snapshot = Date.now();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    snapshot = Date.now();
    timer = setInterval(() => {
      snapshot = Date.now();
      for (const callback of [...listeners]) callback();
    }, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

const noopSubscribe = (): (() => void) => () => undefined;

/** The current time, refreshed every second while `enabled`; frozen (no timer) when not. */
export function useSecondTick(enabled: boolean): number {
  return useSyncExternalStore(
    enabled ? subscribe : noopSubscribe,
    () => (enabled ? snapshot : 0),
    () => 0,
  );
}
