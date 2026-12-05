import { useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listPorts, portKeys } from '../../api/ports';
import { CandidateScanner, buildEndpoints, type Endpoint, type Listener } from './output-links';

/** Poll quickly while a server is likely to be starting, then slowly. */
export const FAST_POLL_MS = 2000;
export const FAST_POLL_WINDOW_MS = 20_000;
export const SLOW_POLL_MS = 10_000;

type Input = {
  executionId: string | undefined;
  lines: readonly { id: number; plain: string }[];
  /** The execution can still serve (running or stopping). */
  active: boolean;
  configuredPort?: number | null;
  framework?: string | null;
};

/**
 * Where the program of this execution can be opened: URLs and ports its output mentions, confirmed
 * by the listeners that the ports module attributes to this execution. The ports module is only
 * asked while the execution runs, the tab is visible, and the output (or the action) points at a
 * server; nothing is ever requested from the program itself.
 */
export function useExecutionEndpoints({
  executionId,
  lines,
  active,
  configuredPort = null,
  framework = null,
}: Input): Endpoint[] {
  const holder = useRef<{ id: string | undefined; scanner: CandidateScanner } | null>(null);
  let current = holder.current;
  if (!current || current.id !== executionId) {
    current = { id: executionId, scanner: new CandidateScanner() };
    holder.current = current;
  }
  const candidates = current.scanner.scan(lines);

  const enabled =
    executionId !== undefined && active && (candidates.length > 0 || configuredPort !== null);
  const startedAt = useRef<number | null>(null);
  if (!enabled) startedAt.current = null;
  else startedAt.current ??= Date.now();

  const ports = useQuery({
    queryKey: portKeys.list(''),
    queryFn: () => listPorts(''),
    enabled,
    retry: false,
    refetchInterval: () =>
      Date.now() - (startedAt.current ?? Date.now()) < FAST_POLL_WINDOW_MS
        ? FAST_POLL_MS
        : SLOW_POLL_MS,
  });

  const listeners = useMemo<Listener[]>(
    () =>
      (ports.data?.listeners ?? [])
        .filter(
          (listener) => executionId !== undefined && listener.owner?.executionId === executionId,
        )
        .map((listener) => ({ port: listener.port, pid: listener.pid, address: listener.address })),
    [ports.data, executionId],
  );

  return useMemo(
    () => buildEndpoints({ candidates, listeners, active, configuredPort, framework }),
    [candidates, listeners, active, configuredPort, framework],
  );
}
