import { useMemo } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Button, Select, Typography, type TableColumnsType } from 'antd';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExecutionDto, ExecutionStateDto } from '@dwp/contracts';
import {
  cancelExecution,
  executionKeys,
  getExecutionQueue,
  listExecutions,
} from '../../api/executions';
import { listProjects, projectKeys } from '../../api/projects';
import { useRealtimeStatus, useRealtimeTopic } from '../../api/useRealtime';
import {
  EmptyState,
  ErrorState,
  InlineError,
  ListPagination,
  ListToolbar,
  ListView,
  LoadingState,
  useListView,
} from '../../design-system';
import {
  ALL_STATES,
  describeCommand,
  displayDuration,
  formatTimestamp,
  stateOptionLabel,
} from './execution-state';
import { ExecutionRow, ExecutionRowContent, executionPath } from './ExecutionRow';
import { ExecutionStatus } from '../projects/ExecutionStatus';
import { navigateTo } from '../../shell/navigation';
import './executions.css';
import '../projects/projects.css';

const POLL_DISCONNECTED_MS = 3000;
const POLL_CONNECTED_MS = 15_000;

function QueuePanel({
  projectName,
  pollMs,
}: {
  projectName: (id: string) => string;
  pollMs: number;
}) {
  const queryClient = useQueryClient();
  const queue = useQuery({
    queryKey: executionKeys.queue,
    queryFn: getExecutionQueue,
    refetchInterval: pollMs,
  });
  const cancel = useMutation({
    mutationFn: (execution: ExecutionDto) => cancelExecution(execution.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
      void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
    },
  });
  const running = queue.data?.running ?? [];
  const queued = queue.data?.queued ?? [];

  return (
    <section className="dwp-exec-panel" aria-labelledby="queue-heading">
      <div className="dwp-project-form-row">
        <Typography.Title level={2} id="queue-heading" className="dwp-exec-heading">
          Hàng đợi và đang chạy
        </Typography.Title>
        {queue.data ? (
          <Typography.Text type="secondary" role="status">
            {running.length} đang chạy · {queued.length} trong hàng đợi
          </Typography.Text>
        ) : null}
      </div>
      {cancel.isError ? (
        <InlineError title="Không hủy được execution" description={cancel.error.message} />
      ) : null}
      {queue.isPending ? (
        <LoadingState label="Đang tải hàng đợi" />
      ) : queue.isError ? (
        <ErrorState
          title="Không tải được hàng đợi"
          description={queue.error.message}
          onRetry={() => void queue.refetch()}
        />
      ) : running.length + queued.length === 0 ? (
        <EmptyState
          compact
          title="Không có execution nào đang chạy hoặc chờ"
          description="Chạy một action từ trang chi tiết project để thấy nó ở đây."
        />
      ) : (
        <ul className="dwp-exec-list" aria-label="Hàng đợi và đang chạy">
          {[...running, ...queued].map((execution) => (
            <ExecutionRow
              key={execution.id}
              execution={execution}
              projectName={projectName(execution.projectId)}
              onCancel={(target) => cancel.mutate(target)}
              cancelling={cancel.isPending && cancel.variables?.id === execution.id}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function historyColumns(projectName: (id: string) => string): TableColumnsType<ExecutionDto> {
  return [
    {
      title: 'Action',
      key: 'action',
      render: (_value, execution) => {
        const when = execution.startedAt ?? execution.queuedAt;
        return (
          <div className="dwp-exec-row-main">
            <Button
              type="link"
              className="dwp-exec-link"
              onClick={() => navigateTo(executionPath(execution.id))}
              aria-label={`Mở execution ${execution.actionName} lúc ${formatTimestamp(when)}`}
            >
              {execution.actionName}
            </Button>
            <Typography.Text
              type="secondary"
              className="dwp-project-path"
              title={describeCommand(execution.command)}
            >
              {describeCommand(execution.command)}
            </Typography.Text>
          </div>
        );
      },
    },
    {
      title: 'Project',
      key: 'project',
      width: 140,
      render: (_value, execution) => projectName(execution.projectId),
    },
    {
      title: 'Trạng thái',
      key: 'state',
      width: 140,
      render: (_value, execution) => <ExecutionStatus state={execution.state} />,
    },
    {
      title: 'Lần',
      key: 'attempt',
      width: 60,
      responsive: ['lg'],
      render: (_value, execution) => `${execution.attempt}/${execution.maxAttempts}`,
    },
    {
      title: 'Thời điểm',
      key: 'when',
      width: 150,
      render: (_value, execution) => formatTimestamp(execution.startedAt ?? execution.queuedAt),
    },
    {
      title: 'Thời lượng',
      key: 'duration',
      width: 90,
      render: (_value, execution) => displayDuration(execution),
    },
    {
      title: 'Exit',
      key: 'exit',
      width: 60,
      responsive: ['lg'],
      render: (_value, execution) => execution.exitCode ?? '—',
    },
  ];
}

export function ExecutionsScreen() {
  const queryClient = useQueryClient();
  const status = useRealtimeStatus();
  const pollMs = status === 'connected' ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS;
  const list = useListView('executions', { mode: 'list' });
  const projectId = list.filter('projectId') || undefined;
  const state = (list.filter('state') || undefined) as ExecutionStateDto | undefined;
  const pageSize = list.state.pageSize;
  const offset = (list.state.page - 1) * pageSize;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
    void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
  };
  useRealtimeTopic('executions', { onEvent: refresh, onResync: refresh });

  const projects = useQuery({
    queryKey: projectKeys.list({ includeArchived: true, limit: 200 }),
    queryFn: () => listProjects({ includeArchived: true, limit: 200 }),
  });
  const projectNames = useMemo(
    () => new Map((projects.data?.data ?? []).map((project) => [project.id, project.name])),
    [projects.data],
  );
  const projectName = (id: string) => projectNames.get(id) ?? id;

  const params = {
    ...(projectId ? { projectId } : {}),
    ...(state ? { state } : {}),
    limit: pageSize,
    offset,
  };
  const history = useQuery({
    queryKey: executionKeys.list(params),
    queryFn: () => listExecutions(params),
    placeholderData: keepPreviousData,
    refetchInterval: pollMs,
  });
  const rows = history.data?.data ?? [];
  const hasNext = history.data
    ? history.data.nextCursor !== null || history.data.data.length >= pageSize
    : false;
  const filtered = projectId !== undefined || state !== undefined;

  return (
    <div className="dwp-projects-screen">
      <QueuePanel projectName={projectName} pollMs={pollMs} />

      <section className="dwp-exec-panel" aria-labelledby="history-heading">
        <Typography.Title level={2} id="history-heading" className="dwp-exec-heading">
          Lịch sử
        </Typography.Title>
        <ListToolbar
          label="lịch sử execution"
          mode={list.state.mode}
          effectiveMode={list.mode}
          onModeChange={list.setMode}
          size={list.state.size}
          onSizeChange={list.setSize}
          onReset={list.reset}
          activeFilters={list.activeFilters}
          filters={
            <>
              <Select
                allowClear
                placeholder="Project"
                aria-label="Lọc theo project"
                className="dwp-projects-select"
                value={projectId}
                options={(projects.data?.data ?? []).map((project) => ({
                  value: project.id,
                  label: project.name,
                }))}
                onChange={(value: string | undefined) => list.setFilter('projectId', value ?? null)}
              />
              <Select
                allowClear
                placeholder="Trạng thái"
                aria-label="Lọc theo trạng thái execution"
                className="dwp-projects-select"
                value={state}
                options={ALL_STATES.map((value) => ({ value, label: stateOptionLabel(value) }))}
                onChange={(value: ExecutionStateDto | undefined) =>
                  list.setFilter('state', value ?? null)
                }
              />
            </>
          }
          actions={
            <Button
              icon={<ReloadOutlined aria-hidden="true" />}
              loading={history.isFetching && !history.isPending}
              onClick={refresh}
            >
              Làm mới
            </Button>
          }
        />

        {history.isPending ? (
          <LoadingState label="Đang tải lịch sử" />
        ) : history.isError ? (
          <ErrorState
            title="Không tải được lịch sử execution"
            description={history.error.message}
            onRetry={() => void history.refetch()}
          />
        ) : rows.length === 0 ? (
          filtered ? (
            <EmptyState
              compact
              title="Không có execution khớp bộ lọc"
              description="Thử đổi project hoặc trạng thái."
              action={<Button onClick={list.reset}>Xóa bộ lọc</Button>}
            />
          ) : offset > 0 ? (
            <EmptyState compact title="Không còn execution nào ở trang này" />
          ) : (
            <EmptyState
              compact
              title="Chưa có execution nào"
              description="Lịch sử xuất hiện sau khi bạn chạy một action từ trang chi tiết project."
            />
          )
        ) : (
          <ListView
            items={rows}
            getKey={(execution) => execution.id}
            mode={list.mode}
            size={list.state.size}
            label="Lịch sử execution"
            rowClassName="dwp-exec-row"
            columns={historyColumns(projectName)}
            renderRow={(execution) => (
              <ExecutionRowContent
                execution={execution}
                projectName={projectName(execution.projectId)}
              />
            )}
          />
        )}

        {!history.isPending && !history.isError ? (
          <ListPagination
            label="lịch sử"
            page={list.state.page}
            pageSize={pageSize}
            hasMore={hasNext}
            onPageChange={list.setPage}
            onPageSizeChange={list.setPageSize}
          />
        ) : null}
      </section>
    </div>
  );
}
