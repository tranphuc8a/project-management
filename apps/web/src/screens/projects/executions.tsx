import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExecutionDto, ExecutionQueueDto, RunActionRequest } from '@dwp/contracts';
import {
  cancelExecution,
  executionKeys,
  getExecution,
  getExecutionQueue,
  runAction,
} from '../../api/executions';
import { useRealtimeTopic } from '../../api/useRealtime';
import { isActiveState } from '../executions/execution-state';
import { activeByAction, activeExecutionsOf, upsertInQueue } from './project-executions';

/**
 * The latest execution started from the UI per project. It only drives quick actions and the
 * panel's default selection; every active execution of a project comes from the queue
 * (`useProjectActiveExecutions`).
 */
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

/** Lightweight state of one execution, polled while it is active. */
export function useExecutionState(executionId: string | undefined) {
  const query = useQuery({
    queryKey: executionKeys.state(executionId ?? ''),
    queryFn: (): Promise<ExecutionDto> => getExecution(executionId as string),
    enabled: executionId !== undefined,
    // Poll only while the execution is active; a terminal state stops the polling.
    refetchInterval: (current) =>
      isActiveState(current.state.data?.state) && !current.state.error ? EXECUTION_POLL_MS : false,
  });
  return { execution: query.data, lost: query.isError };
}

/** Cancels one execution and keeps the per-execution and queue caches in step. */
export function useStopExecution() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: cancelExecution,
    onSuccess: (execution) => {
      queryClient.setQueryData(executionKeys.state(execution.id), execution);
      queryClient.setQueryData<ExecutionQueueDto | undefined>(executionKeys.queue, (current) =>
        upsertInQueue(current, execution),
      );
      void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
      void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
    },
  });
}

/**
 * Every queued/starting/running execution of one project, read from the shared queue so that
 * several actions can be active at once. Polls fast only while something of the project is
 * active; the `executions` realtime topic refreshes it otherwise.
 */
export function useProjectActiveExecutions(projectId: string) {
  const queryClient = useQueryClient();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
  useRealtimeTopic('executions', { onEvent: refresh, onResync: refresh });
  const query = useQuery({
    queryKey: executionKeys.queue,
    queryFn: getExecutionQueue,
    refetchInterval: (current) =>
      activeExecutionsOf(current.state.data, projectId).length > 0 ? EXECUTION_POLL_MS : false,
  });
  const executions = useMemo(
    () => activeExecutionsOf(query.data, projectId),
    [query.data, projectId],
  );
  const byAction = useMemo(() => activeByAction(executions), [executions]);
  return { executions, byAction, loaded: query.isSuccess };
}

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
  /** Action whose start request is in flight. */
  startingActionId: string | undefined;
  stopping: boolean;
  error: Error | null;
};

export function useProjectExecution(projectId: string): ProjectExecutionControls {
  const registry = useContext(ExecutionRegistryContext);
  if (!registry) throw new Error('useProjectExecution requires ExecutionRegistryProvider');
  const queryClient = useQueryClient();
  const tracked = registry.tracked.get(projectId);
  const executionId = tracked?.executionId;
  const { execution, lost } = useExecutionState(executionId);

  const startMutation = useMutation({
    mutationFn: ({
      actionId,
      request,
    }: {
      actionId: string;
      request?: RunActionRequest | undefined;
    }) => runAction(actionId, request),
    onSuccess: (created, { actionId }) => {
      // Seed the caches so the new (queued) execution is shown immediately.
      queryClient.setQueryData(executionKeys.state(created.id), created);
      queryClient.setQueryData<ExecutionQueueDto | undefined>(executionKeys.queue, (current) =>
        upsertInQueue(current, created),
      );
      registry.track(projectId, { actionId, executionId: created.id });
      void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
      void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
    },
  });

  const stopMutation = useStopExecution();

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
    startingActionId: startMutation.isPending ? startMutation.variables.actionId : undefined,
    stopping: stopMutation.isPending,
    error: startMutation.error ?? stopMutation.error ?? null,
  };
}
