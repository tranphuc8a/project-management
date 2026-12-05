import { useCallback, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { WORKSPACES_TOPIC, workspaceTopic } from '@dwp/contracts';
import type {
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
  WorkspaceStatusDto,
  WorkspacesChangedEventData,
} from '@dwp/contracts';
import { workspaceKeys } from '../../api/workspaces';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import {
  FrameBatcher,
  applyHeaderToRuns,
  applyLiveToStatus,
  applyNodesToRuns,
  lastPerMember,
  parseWorkspaceEvent,
} from './graph/realtime-adapter';
import type { RunNodeStore } from './graph/run-store';
import { upsertRun } from './workspace-model';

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

/** How often per-node deltas are folded into the cached run (the canvas store gets them per frame). */
export const CACHE_SYNC_MS = 250;

type NodeDelta = { runId: string; node: WorkspaceRunMemberDto };

/**
 * Keeps one workspace's caches fresh: `workspace:<id>` carries per-node deltas
 * (`workspace.node.state`), the run's own state (`workspace.run.state`), live state outside runs
 * (`workspace.member.live`) and complete run snapshots (`workspace.run`, replace by run id);
 * `workspaces` says when to refetch detail/graph/status. Resync (gap, restart) refetches.
 *
 * With a `store` (the canvas) deltas reach it once per frame; the run cached for the other panels
 * is updated at most every `CACHE_SYNC_MS` so a burst of 200 nodes renders the screen a few times.
 */
export function useWorkspaceLive(
  workspaceId: string,
  store?: RunNodeStore,
): { connected: boolean } {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';
  const storeRef = useRef(store);
  storeRef.current = store;
  const pending = useRef(new Map<string, WorkspaceRunMemberDto>());
  const pendingRun = useRef<string | null>(null);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refetchRuns = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: workspaceKeys.runs(workspaceId) });
  }, [queryClient, workspaceId]);

  const syncCache = useCallback(() => {
    syncTimer.current = null;
    const runId = pendingRun.current;
    if (runId === null || pending.current.size === 0) return;
    const nodes = [...pending.current.values()];
    pending.current = new Map();
    let known = true;
    queryClient.setQueryData<WorkspaceRunDto[]>(workspaceKeys.runs(workspaceId), (old) => {
      const next = applyNodesToRuns(old, runId, nodes);
      known = next !== null;
      return next ?? old;
    });
    if (!known) refetchRuns();
  }, [queryClient, refetchRuns, workspaceId]);

  const batcher = useRef<FrameBatcher<NodeDelta> | null>(null);
  if (batcher.current === null) {
    batcher.current = new FrameBatcher<NodeDelta>((deltas) => {
      const byRun = new Map<string, WorkspaceRunMemberDto[]>();
      for (const delta of deltas) {
        const list = byRun.get(delta.runId);
        if (list) list.push(delta.node);
        else byRun.set(delta.runId, [delta.node]);
      }
      for (const [runId, nodes] of byRun) {
        const latest = lastPerMember(nodes);
        storeRef.current?.applyNodes(runId, latest);
        if (pendingRun.current !== null && pendingRun.current !== runId) syncCache();
        pendingRun.current = runId;
        for (const node of latest) pending.current.set(node.memberId, node);
      }
      if (syncTimer.current === null) {
        syncTimer.current = setTimeout(syncCache, CACHE_SYNC_MS);
      }
    });
  }
  useEffect(() => {
    const frames = batcher.current;
    return () => {
      frames?.dispose();
      if (syncTimer.current !== null) clearTimeout(syncTimer.current);
      syncTimer.current = null;
      pending.current = new Map();
    };
  }, []);

  const refetchRuntime = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: workspaceKeys.status(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: workspaceKeys.runs(workspaceId) });
  }, [queryClient, workspaceId]);

  useRealtimeTopic(workspaceTopic(workspaceId), {
    onEvent: (event) => {
      const parsed = parseWorkspaceEvent(event);
      if (!parsed) return;
      switch (parsed.kind) {
        case 'snapshot':
          queryClient.setQueryData<WorkspaceRunDto[]>(workspaceKeys.runs(workspaceId), (old) =>
            upsertRun(old, parsed.run),
          );
          void queryClient.invalidateQueries({ queryKey: workspaceKeys.status(workspaceId) });
          return;
        case 'node':
          batcher.current?.push({ runId: parsed.runId, node: parsed.node });
          return;
        case 'header': {
          // Deltas that came before it belong to the previous state of the run: fold them in first.
          batcher.current?.flush();
          syncCache();
          let known = true;
          queryClient.setQueryData<WorkspaceRunDto[]>(workspaceKeys.runs(workspaceId), (old) => {
            const next = applyHeaderToRuns(old, parsed.run);
            known = next !== null;
            return next ?? old;
          });
          storeRef.current?.applyHeader(parsed.run);
          if (!known) refetchRuns();
          void queryClient.invalidateQueries({ queryKey: workspaceKeys.status(workspaceId) });
          return;
        }
        case 'live':
          queryClient.setQueryData<WorkspaceStatusDto | undefined>(
            workspaceKeys.status(workspaceId),
            (old) => applyLiveToStatus(old, parsed.members),
          );
          return;
      }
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
