/**
 * Small scheduling helpers for the procfs scans. A scan reads hundreds of small files with
 * synchronous calls (cheaper than a thread-pool round trip per file), so on its own it blocks the
 * event loop for tens of milliseconds and every other request waits behind it.
 */

/** Lets pending I/O callbacks (HTTP requests, timers, sockets) run before the caller continues. */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * Wraps an expensive snapshot so concurrent callers share work without ever receiving a snapshot
 * that began before their call (a result "from the past" could hide a change they just made):
 * a call while a run is in flight waits for it to finish, then all such waiters share ONE new run.
 * N simultaneous callers therefore cost at most two runs instead of N.
 */
export function singleFlightLatest<T>(run: () => Promise<T>): () => Promise<T> {
  let inFlight: Promise<T> | null = null;
  let trailing: Promise<T> | null = null;

  const start = (): Promise<T> => {
    const current = run().finally(() => {
      if (inFlight === current) inFlight = null;
    });
    inFlight = current;
    return current;
  };

  return () => {
    if (inFlight === null) return start();
    trailing ??= inFlight
      .catch(() => undefined)
      .then(() => {
        trailing = null;
        return start();
      });
    return trailing;
  };
}
