import { useCallback, useMemo } from 'react';
import { Button, Popconfirm, Typography } from 'antd';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { WORKFLOWS_TOPIC, WORKSPACES_TOPIC } from '@dwp/contracts';
import type {
  WorkflowRunDetailDto,
  WorkflowRunDto,
  WorkflowRunStateDto,
  WorkflowsChangedEventData,
  WorkspaceRunDto,
  WorkspaceRunStatusDto,
  WorkspacesChangedEventData,
} from '@dwp/contracts';
import {
  cancelWorkflowRun,
  getWorkflowRun,
  listWorkflowRuns,
  workflowKeys,
} from '../api/workflows';
import { listWorkspaceRuns, listWorkspaces, stopWorkspace, workspaceKeys } from '../api/workspaces';
import { useRealtimeStatus, useRealtimeTopic } from '../api/useRealtime';
import { EmptyState, InlineError, LoadingState, StatusTag } from '../design-system';
import { formatDuration } from '../screens/executions/execution-state';
import {
  runDurationMs,
  runStateDisplay,
  workflowRunPath,
} from '../screens/workflows/workflow-model';
import {
  operationLabel,
  runElapsedMs,
  runStatusDisplay,
  workspacePath,
} from '../screens/workspaces/workspace-model';
import { LinkButton } from './LinkButton';
import {
  mergeTasks,
  progressPercent,
  progressText,
  WORKFLOW_RUNS_LIMIT,
  workflowTasks,
  workspaceTasks,
  type TaskItem,
} from './tasks-model';
import './panels.css';

/** Polling: relaxed while the socket delivers change events, quick while it is down. */
const POLL = {
  activeConnectedMs: 5_000,
  activeDisconnectedMs: 2_000,
  idleConnectedMs: 30_000,
  idleDisconnectedMs: 8_000,
} as const;

function pollMs(connected: boolean, active: boolean): number {
  if (active) return connected ? POLL.activeConnectedMs : POLL.activeDisconnectedMs;
  return connected ? POLL.idleConnectedMs : POLL.idleDisconnectedMs;
}

const WORKFLOW_RUN_PARAMS = { limit: WORKFLOW_RUNS_LIMIT };

function useTasks() {
  const queryClient = useQueryClient();
  const connected = useRealtimeStatus() === 'connected';

  const workspaces = useQuery({
    queryKey: workspaceKeys.list,
    queryFn: listWorkspaces,
    refetchInterval: pollMs(connected, false),
  });
  const workspaceList = useMemo(() => workspaces.data ?? [], [workspaces.data]);
  const runQueries = useQueries({
    queries: workspaceList.map((workspace) => ({
      queryKey: workspaceKeys.runs(workspace.id),
      queryFn: (): Promise<WorkspaceRunDto[]> => listWorkspaceRuns(workspace.id),
      refetchInterval: (query: { state: { data: WorkspaceRunDto[] | undefined } }) =>
        pollMs(
          connected,
          (query.state.data ?? []).some((run) => run.status === 'in_progress'),
        ),
    })),
  });

  const workflowRuns = useQuery({
    queryKey: workflowKeys.runList(WORKFLOW_RUN_PARAMS),
    queryFn: () => listWorkflowRuns(WORKFLOW_RUN_PARAMS),
    refetchInterval: (query) =>
      pollMs(
        connected,
        (query.state.data?.data ?? []).some(
          (run: WorkflowRunDto) => run.state === 'queued' || run.state === 'running',
        ),
      ),
  });
  const workflowRunList = useMemo(() => workflowRuns.data?.data ?? [], [workflowRuns.data]);
  const activeWorkflowRuns = workflowRunList.filter(
    (run) => run.state === 'queued' || run.state === 'running',
  );
  const detailQueries = useQueries({
    queries: activeWorkflowRuns.map((run) => ({
      queryKey: workflowKeys.run(run.id),
      queryFn: () => getWorkflowRun(run.id),
      refetchInterval: pollMs(connected, true),
    })),
  });

  useRealtimeTopic(WORKSPACES_TOPIC, {
    onEvent: (event) => {
      const data = event.data as Partial<WorkspacesChangedEventData> | null;
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.list });
      if (data?.id) {
        void queryClient.invalidateQueries({ queryKey: workspaceKeys.runs(data.id) });
      }
    },
    onResync: () => void queryClient.invalidateQueries({ queryKey: workspaceKeys.all }),
  });
  useRealtimeTopic(WORKFLOWS_TOPIC, {
    onEvent: (event) => {
      const data = event.data as Partial<WorkflowsChangedEventData> | null;
      void queryClient.invalidateQueries({ queryKey: workflowKeys.runLists });
      if (data?.runId) {
        void queryClient.invalidateQueries({ queryKey: workflowKeys.run(data.runId) });
      }
    },
    onResync: () => void queryClient.invalidateQueries({ queryKey: workflowKeys.all }),
  });

  const runsByWorkspace = new Map(
    workspaceList.map((workspace, index) => [workspace.id, runQueries[index]?.data] as const),
  );
  const details = new Map<string, WorkflowRunDetailDto | undefined>(
    activeWorkflowRuns.map((run, index) => [run.id, detailQueries[index]?.data] as const),
  );
  const items = [
    ...workspaceTasks(workspaceList, runsByWorkspace),
    ...workflowTasks(workflowRunList, details),
  ];

  const loading = workspaces.isPending || workflowRuns.isPending;
  const failures: Array<{ title: string; message: string; retry: () => void }> = [];
  if (workspaces.isError && !workspaces.data) {
    failures.push({
      title: 'Không tải được workspace',
      message: workspaces.error.message,
      retry: () => void workspaces.refetch(),
    });
  }
  if (workflowRuns.isError && !workflowRuns.data) {
    failures.push({
      title: 'Không tải được các lần chạy workflow',
      message: workflowRuns.error.message,
      retry: () => void workflowRuns.refetch(),
    });
  }
  runQueries.forEach((query, index) => {
    const workspace = workspaceList[index];
    if (query.isError && !query.data && workspace) {
      failures.push({
        title: `Không tải được lần chạy của workspace ${workspace.name}`,
        message: query.error.message,
        retry: () => void query.refetch(),
      });
    }
  });

  return { items, loading, failures, connected };
}

function elapsed(item: TaskItem): string {
  if (item.kind === 'workspace') {
    return formatDuration(
      runElapsedMs({
        status: item.status as WorkspaceRunStatusDto,
        startedAt: item.startedAt,
        finishedAt: item.finishedAt,
      }),
    );
  }
  return formatDuration(
    runDurationMs({
      state: item.status as WorkflowRunStateDto,
      startedAt: item.startedAt,
      endedAt: item.finishedAt,
    }),
  );
}

function TaskStatus({ item }: { item: TaskItem }) {
  const display =
    item.kind === 'workspace'
      ? runStatusDisplay(item.status as WorkspaceRunStatusDto)
      : runStateDisplay(item.status as WorkflowRunStateDto);
  return <StatusTag kind={display.kind} state={display.state} label={display.label} />;
}

function TaskRow({
  item,
  onCancel,
  cancelling,
}: {
  item: TaskItem;
  onCancel: (item: TaskItem) => void;
  cancelling: boolean;
}) {
  const isWorkspace = item.kind === 'workspace';
  const subjectPath = isWorkspace ? workspacePath(item.subjectId) : workflowRunPath(item.runId);
  const kindLabel = isWorkspace
    ? `Workspace · ${operationLabel(item.operation as 'start' | 'stop')}`
    : 'Workflow';
  // A stop that is already running cannot be cancelled; everything else in progress can.
  const cancellable = item.active && !(isWorkspace && item.operation === 'stop');
  const cancelTitle = isWorkspace ? `Dừng workspace ${item.name}?` : `Hủy lần chạy ${item.name}?`;
  const cancelText = isWorkspace
    ? 'Dừng các member theo thứ tự ngược; phần chưa khởi động bị bỏ qua. Không thử lại.'
    : 'Dừng cả cây tiến trình của lần chạy; node chưa chạy bị bỏ qua. Không thử lại.';
  return (
    <li className="dwp-panel-row">
      <div className="dwp-panel-row-main">
        <TaskStatus item={item} />
        <LinkButton
          to={subjectPath}
          type="link"
          size="small"
          className="dwp-panel-link"
          aria-label={`Mở ${isWorkspace ? 'workspace' : 'lần chạy workflow'} ${item.name}`}
        >
          {item.name}
        </LinkButton>
        <span className="dwp-panel-meta">{kindLabel}</span>
        <span className="dwp-panel-meta">{elapsed(item)}</span>
        {item.progress ? (
          <span className="dwp-panel-progress">
            <span className="dwp-panel-progress-bar" aria-hidden="true">
              <span style={{ width: `${progressPercent(item.progress)}%` }} />
            </span>
            <span className="dwp-panel-meta">{progressText(item.progress)}</span>
          </span>
        ) : null}
      </div>
      <div className="dwp-panel-row-actions">
        {cancellable ? (
          <Popconfirm
            title={cancelTitle}
            description={cancelText}
            okText={isWorkspace ? 'Dừng workspace' : 'Hủy lần chạy'}
            cancelText="Không"
            okButtonProps={{ danger: true }}
            onConfirm={() => onCancel(item)}
          >
            <Button
              size="small"
              danger
              loading={cancelling}
              aria-label={`${isWorkspace ? 'Dừng' : 'Hủy'} ${item.name}`}
            >
              {isWorkspace ? 'Dừng' : 'Hủy'}
            </Button>
          </Popconfirm>
        ) : null}
      </div>
    </li>
  );
}

/** Workspace start/stop runs and workflow runs in progress (and the few that just finished). */
export function TasksTab() {
  const queryClient = useQueryClient();
  const { items, loading, failures } = useTasks();
  const now = Date.now();
  const { active, recent } = useMemo(() => mergeTasks(items, now), [items, now]);

  const cancel = useMutation({
    mutationFn: async (item: TaskItem): Promise<void> => {
      if (item.kind === 'workspace') await stopWorkspace(item.subjectId);
      else await cancelWorkflowRun(item.runId);
    },
    onSuccess: (_result, item) => {
      if (item.kind === 'workspace') {
        void queryClient.invalidateQueries({ queryKey: workspaceKeys.runs(item.subjectId) });
        void queryClient.invalidateQueries({ queryKey: workspaceKeys.status(item.subjectId) });
      } else {
        void queryClient.invalidateQueries({ queryKey: workflowKeys.runLists });
        void queryClient.invalidateQueries({ queryKey: workflowKeys.run(item.runId) });
      }
    },
  });
  const onCancel = useCallback((item: TaskItem) => cancel.mutate(item), [cancel]);
  const cancellingKey = cancel.isPending && cancel.variables ? cancel.variables.key : null;

  if (loading && items.length === 0 && failures.length === 0) {
    return <LoadingState label="Đang tải tác vụ" />;
  }

  const body =
    active.length + recent.length === 0 ? (
      failures.length > 0 ? null : (
        <EmptyState
          compact
          title="Không có tác vụ nào đang chạy"
          description="Khởi động một workspace hoặc chạy một workflow để theo dõi tiến độ ở đây."
          action={
            <span className="dwp-panel-actions">
              <LinkButton to="/workspaces">Mở Workspaces</LinkButton>
              <LinkButton to="/workflows">Mở Workflows</LinkButton>
            </span>
          }
        />
      )
    ) : (
      <>
        {active.length > 0 ? (
          <div className="dwp-panel-group">
            <Typography.Text type="secondary" className="dwp-panel-group-label">
              Đang diễn ra ({active.length})
            </Typography.Text>
            <ul className="dwp-panel-list" aria-label="Tác vụ đang diễn ra">
              {active.map((item) => (
                <TaskRow
                  key={item.key}
                  item={item}
                  onCancel={onCancel}
                  cancelling={cancellingKey === item.key}
                />
              ))}
            </ul>
          </div>
        ) : (
          <Typography.Text type="secondary" className="dwp-panel-note">
            Không có tác vụ nào đang diễn ra.
          </Typography.Text>
        )}
        {recent.length > 0 ? (
          <div className="dwp-panel-group">
            <Typography.Text type="secondary" className="dwp-panel-group-label">
              Vừa xong ({recent.length})
            </Typography.Text>
            <ul className="dwp-panel-list" aria-label="Tác vụ vừa xong">
              {recent.map((item) => (
                <TaskRow key={item.key} item={item} onCancel={onCancel} cancelling={false} />
              ))}
            </ul>
          </div>
        ) : null}
      </>
    );

  return (
    <div className="dwp-panel-scroll">
      <div className="dwp-panel-toolbar">
        <Typography.Text type="secondary" role="status">
          {active.length} đang diễn ra
        </Typography.Text>
        <span className="dwp-panel-spacer" />
        <LinkButton to="/workspaces" size="small">
          Workspaces
        </LinkButton>
        <LinkButton to="/workflows" size="small">
          Workflows
        </LinkButton>
      </div>
      {cancel.isError ? (
        <InlineError title="Không dừng được tác vụ" description={cancel.error.message} />
      ) : null}
      {failures.map((failure) => (
        <InlineError
          key={failure.title}
          title={failure.title}
          description={failure.message}
          onRetry={failure.retry}
        />
      ))}
      {body}
    </div>
  );
}
