import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExecutionDto, RunActionRequest } from '@dwp/contracts';
import { cancelExecution, executionKeys, getExecution, runAction } from '../../api/executions';
import { isActiveState } from '../executions/execution-state';

/** At most one tracked execution per project on the UI (the latest one started from it). */
export type TrackedExecution = { actionId: string; executionId: string };

type ExecutionRegistry = {
  tracked: ReadonlyMap<string, TrackedExecution>;
  track: (projectId: string, entry: TrackedExecution) => void;
};

const ExecutionRegistryContext = createContext<ExecutionRegistry | null>(null);

/** Holds execution identifiers above the route screens so they survive in-app navigation. */
export function ExecutionRegistryProvider({ children }: PropsWithChildren) {
  const [tracked, setTracked] = useState<ReadonlyMap<string, TrackedExecution>>(new Map());
  const track = useCallback((projectId: string, entry: TrackedExecution) => {
    setTracked((current) => new Map(current).set(projectId, entry));
  }, []);
  const value = useMemo(() => ({ tracked, track }), [tracked, track]);
  return (
    <ExecutionRegistryContext.Provider value={value}>{children}</ExecutionRegistryContext.Provider>
  );
}

export const EXECUTION_POLL_MS = 1000;

export type ProjectExecutionControls = {
  tracked: TrackedExecution | undefined;
  execution: ExecutionDto | undefined;
  /** True while the server reports the tracked execution as queued, starting or running. */
  running: boolean;
  /** The tracked execution could no longer be read (e.g. the backend restarted). */
  lost: boolean;
  start: (actionId: string, request?: RunActionRequest) => void;
  stop: () => void;
  starting: boolean;
  stopping: boolean;
  error: Error | null;
};

export function useProjectExecution(projectId: string): ProjectExecutionControls {
  const registry = useContext(ExecutionRegistryContext);
  if (!registry) throw new Error('useProjectExecution requires ExecutionRegistryProvider');
  const queryClient = useQueryClient();
  const tracked = registry.tracked.get(projectId);
  const executionId = tracked?.executionId;

  const query = useQuery({
    queryKey: executionKeys.state(executionId ?? ''),
    queryFn: (): Promise<ExecutionDto> => getExecution(executionId as string),
    enabled: executionId !== undefined,
    // Poll only while the execution is active; a terminal state stops the polling.
    refetchInterval: (current) =>
      isActiveState(current.state.data?.state) && !current.state.error ? EXECUTION_POLL_MS : false,
  });

  const startMutation = useMutation({
    mutationFn: ({
      actionId,
      request,
    }: {
      actionId: string;
      request?: RunActionRequest | undefined;
    }) => runAction(actionId, request),
    onSuccess: (execution, { actionId }) => {
      // Seed the cache so the new (queued) execution is shown immediately.
      queryClient.setQueryData(executionKeys.state(execution.id), execution);
      registry.track(projectId, { actionId, executionId: execution.id });
      void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
      void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
    },
  });

  const stopMutation = useMutation({
    mutationFn: cancelExecution,
    onSuccess: (execution) => {
      queryClient.setQueryData(executionKeys.state(execution.id), execution);
      void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
      void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
    },
  });

  const execution = query.data;
  const lost = query.isError;
  return {
    tracked,
    execution,
    running: isActiveState(execution?.state) && !lost,
    lost,
    start: (actionId, request) => {
      if (!startMutation.isPending) startMutation.mutate({ actionId, request });
    },
    stop: () => {
      // Always target the identifier returned by the start request, never a derived one.
      if (executionId && !stopMutation.isPending) stopMutation.mutate(executionId);
    },
    starting: startMutation.isPending,
    stopping: stopMutation.isPending,
    error: startMutation.error ?? stopMutation.error ?? null,
  };
}
