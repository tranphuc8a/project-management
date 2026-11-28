import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  executionKeys,
  getExecutionQueue,
  listExecutions,
  type ExecutionListParams,
} from '../api/executions';
import { listProjects, projectKeys } from '../api/projects';
import { useRealtimeStatus, useRealtimeTopic } from '../api/useRealtime';
import { mergeExecutions, type PanelExecutions } from './panel-model';

/** Newest executions asked for next to the queue (enough for the "just finished" rows). */
const RECENT_PARAMS: ExecutionListParams = { limit: 12 };
/** REST polling: relaxed while the socket delivers `executions` events, quick while it is down. */
export const PANEL_POLL_CONNECTED_MS = 15_000;
export const PANEL_POLL_DISCONNECTED_MS = 2_000;

export type PanelExecutionsControls = {
  /** Null until the queue and the recent page have both answered once (or failed). */
  data: PanelExecutions | null;
  loading: boolean;
  /** The queue is what the panel is about: without it there is nothing to show. */
  error: Error | null;
  /** The recent page failed but the queue works: only the "just finished" rows are missing. */
  historyError: Error | null;
  projectName: (projectId: string) => string;
  refresh: () => void;
  retry: () => void;
};

/**
 * One source for the Output badge/selection and the Executions tab: the shared queue + newest
 * page, refreshed by the `executions` realtime topic with REST polling as the fallback. Mounted
 * only while the panel is open, so a closed panel costs no requests.
 */
export function usePanelExecutions(): PanelExecutionsControls {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const pollMs = connected ? PANEL_POLL_CONNECTED_MS : PANEL_POLL_DISCONNECTED_MS;

  const queue = useQuery({
    queryKey: executionKeys.queue,
    queryFn: getExecutionQueue,
    refetchInterval: pollMs,
  });
  const history = useQuery({
    queryKey: executionKeys.list(RECENT_PARAMS),
    queryFn: () => listExecutions(RECENT_PARAMS),
    refetchInterval: pollMs,
  });
  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: true, limit: 200 }),
    staleTime: 60_000,
  });

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
    void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
  }, [queryClient]);
  useRealtimeTopic('executions', { onEvent: refresh, onResync: refresh });

  const data = useMemo(
    () =>
      queue.isPending || history.isPending ? null : mergeExecutions(queue.data, history.data?.data),
    [queue.isPending, queue.data, history.isPending, history.data],
  );

  const projectNames = useMemo(
    () => new Map((projects.data?.data ?? []).map((project) => [project.id, project.name])),
    [projects.data],
  );
  const projectName = useCallback((id: string) => projectNames.get(id) ?? id, [projectNames]);

  const retry = useCallback(() => {
    void queue.refetch();
    void history.refetch();
  }, [queue, history]);

  return {
    data: queue.isError && !queue.data ? null : data,
    loading: queue.isPending || history.isPending,
    error: queue.isError && !queue.data ? queue.error : null,
    historyError: history.isError && !history.data ? history.error : null,
    projectName,
    refresh,
    retry,
  };
}
