import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { WORKSPACES_TOPIC, workspaceTopic } from '@dwp/contracts';
import type { WorkspaceRunDto, WorkspacesChangedEventData } from '@dwp/contracts';
import { workspaceKeys } from '../../api/workspaces';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import { runFromEvent, upsertRun } from './workspace-model';

/** Polling cadence per query while the WebSocket is down (REST is the fallback, never the plan). */
export const WS_POLL = {
  activeDisconnectedMs: 500,
  activeConnectedMs: 5000,
  idleDisconnectedMs: 3000,
  idleConnectedMs: 30_000,
} as const;

export function pollInterval(connected: boolean, active: boolean): number {
  if (active) return connected ? WS_POLL.activeConnectedMs : WS_POLL.activeDisconnectedMs;
  return connected ? WS_POLL.idleConnectedMs : WS_POLL.idleDisconnectedMs;
}

/**
 * Keeps one workspace's caches fresh: `workspace:<id>` carries complete run snapshots (replace by
 * run id), `workspaces` says when to refetch detail/graph/status. Resync (gap, restart) refetches.
 */
export function useWorkspaceLive(workspaceId: string): { connected: boolean } {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';

  const refetchRuntime = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: workspaceKeys.status(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: workspaceKeys.runs(workspaceId) });
  }, [queryClient, workspaceId]);

  useRealtimeTopic(workspaceTopic(workspaceId), {
    onEvent: (event) => {
      const run = runFromEvent(event);
      if (!run) return;
      queryClient.setQueryData<WorkspaceRunDto[]>(workspaceKeys.runs(workspaceId), (old) =>
        upsertRun(old, run),
      );
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.status(workspaceId) });
    },
    onResync: refetchRuntime,
  });

  useRealtimeTopic(WORKSPACES_TOPIC, {
    onEvent: (event) => {
      const data = event.data as Partial<WorkspacesChangedEventData> | null;
      if (data?.id !== workspaceId) return;
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.detail(workspaceId) });
      if (data.change === 'run') {
        refetchRuntime();
        return;
      }
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.graph(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.readiness(workspaceId) });
      refetchRuntime();
    },
    onResync: () => {
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
    },
  });

  return { connected };
}
