import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ExecutionDto,
  ExecutionOutputEventData,
  ExecutionStateEventData,
} from '@dwp/contracts';
import { getExecutionOutput } from '../../api/executions';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import { emptyOutput, mergeOutput, type OutputState } from './output-model';

const PAGE_SIZE = 1000;
/** Bounds one catch-up so a huge backlog cannot monopolise the tab. */
const MAX_PAGES = 10;
export const POLL_DISCONNECTED_MS = 1000;
export const POLL_CONNECTED_MS = 5000;

export type ExecutionOutputControls = {
  output: OutputState;
  /** First load in flight (no output shown yet). */
  loading: boolean;
  error: Error | null;
  reload: () => void;
};

/**
 * Live output for one execution: initial load over REST, increments over WebSocket, and a REST
 * `afterSeq` catch-up after a gap, a resync request, reconnect or while the socket is down.
 */
export function useExecutionOutput(
  executionId: string | undefined,
  active: boolean,
  onState?: (execution: ExecutionDto) => void,
): ExecutionOutputControls {
  const [output, setOutput] = useState<OutputState>(emptyOutput);
  const [loading, setLoading] = useState(executionId !== undefined);
  const [error, setError] = useState<Error | null>(null);
  const outputRef = useRef<OutputState>(emptyOutput);
  const inFlightFor = useRef<string | null>(null);
  const again = useRef(false);
  const idRef = useRef(executionId);
  idRef.current = executionId;
  const onStateRef = useRef(onState);
  onStateRef.current = onState;
  const status = useRealtimeStatus();
  const connected = status === 'connected';

  const apply = useCallback(
    (
      entries: ExecutionOutputEventData['entries'],
      options: { source: 'ws' | 'rest'; truncated?: boolean },
    ) => {
      const result = mergeOutput(outputRef.current, entries, options);
      if (result.state !== outputRef.current) {
        outputRef.current = result.state;
        setOutput(result.state);
      }
      return result;
    },
    [],
  );

  const catchUp = useCallback(async () => {
    const id = idRef.current;
    if (!id) return;
    if (inFlightFor.current === id) {
      again.current = true;
      return;
    }
    inFlightFor.current = id;
    try {
      do {
        again.current = false;
        for (let page = 0; page < MAX_PAGES; page += 1) {
          const response = await getExecutionOutput(id, {
            afterSeq: outputRef.current.lastSeq,
            limit: PAGE_SIZE,
          });
          if (idRef.current !== id) return;
          apply(response.entries, { source: 'rest', truncated: response.truncated });
          if (response.entries.length < PAGE_SIZE) break;
        }
        setError(null);
      } while (again.current && idRef.current === id);
    } catch (caught) {
      if (idRef.current === id)
        setError(caught instanceof Error ? caught : new Error(String(caught)));
    } finally {
      if (inFlightFor.current === id) inFlightFor.current = null;
      if (idRef.current === id) setLoading(false);
    }
  }, [apply]);

  // A different execution starts from scratch.
  useEffect(() => {
    outputRef.current = emptyOutput;
    setOutput(emptyOutput);
    setError(null);
    setLoading(executionId !== undefined);
    inFlightFor.current = null;
    if (executionId) void catchUp();
  }, [executionId, catchUp]);

  // One last read when the execution finishes so trailing output is never missed.
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) void catchUp();
    wasActive.current = active;
  }, [active, catchUp]);

  useRealtimeTopic(executionId && active ? `execution:${executionId}` : null, {
    onEvent: (event) => {
      if (event.type === 'execution.output') {
        const data = event.data as ExecutionOutputEventData;
        if (data.executionId !== idRef.current) return;
        if (apply(data.entries, { source: 'ws' }).gap) void catchUp();
      } else if (event.type === 'execution.state') {
        onStateRef.current?.((event.data as ExecutionStateEventData).execution);
      }
    },
    onResync: () => void catchUp(),
  });

  // REST fallback: fast while the socket is down, a slow safety net while it is up.
  useEffect(() => {
    if (!executionId || !active) return undefined;
    if (!connected) void catchUp();
    const timer = setInterval(
      () => void catchUp(),
      connected ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS,
    );
    return () => clearInterval(timer);
  }, [executionId, active, connected, catchUp]);

  const reload = useCallback(() => {
    setLoading(outputRef.current.entries.length === 0);
    void catchUp();
  }, [catchUp]);

  return { output, loading, error, reload };
}
