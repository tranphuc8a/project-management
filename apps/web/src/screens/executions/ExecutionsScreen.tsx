import { useMemo, useState } from 'react';
import { ReloadOutlined } from '@ant-design/icons';
import { Button, Select, Typography } from 'antd';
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
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { ALL_STATES, stateOptionLabel } from './execution-state';
import { ExecutionRow } from './ExecutionRow';
import './executions.css';
import '../projects/projects.css';

export const HISTORY_PAGE_SIZE = 20;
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

export function ExecutionsScreen() {
  const queryClient = useQueryClient();
  const status = useRealtimeStatus();
  const pollMs = status === 'connected' ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS;
  const [projectId, setProjectId] = useState<string | undefined>();
  const [state, setState] = useState<ExecutionStateDto | undefined>();
  const [offset, setOffset] = useState(0);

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
    limit: HISTORY_PAGE_SIZE,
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
    ? history.data.nextCursor !== null || history.data.data.length >= HISTORY_PAGE_SIZE
    : false;
  const filtered = projectId !== undefined || state !== undefined;
  const page = Math.floor(offset / HISTORY_PAGE_SIZE) + 1;

  return (
    <div className="dwp-projects-screen">
      <QueuePanel projectName={projectName} pollMs={pollMs} />

      <section className="dwp-exec-panel" aria-labelledby="history-heading">
        <Typography.Title level={2} id="history-heading" className="dwp-exec-heading">
          Lịch sử
        </Typography.Title>
        <div className="dwp-projects-toolbar">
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
            onChange={(value: string | undefined) => {
              setProjectId(value);
              setOffset(0);
            }}
          />
          <Select
            allowClear
            placeholder="Trạng thái"
            aria-label="Lọc theo trạng thái execution"
            className="dwp-projects-select"
            value={state}
            options={ALL_STATES.map((value) => ({ value, label: stateOptionLabel(value) }))}
            onChange={(value: ExecutionStateDto | undefined) => {
              setState(value);
              setOffset(0);
            }}
          />
          <span className="dwp-projects-toolbar-spacer" />
          <Button
            icon={<ReloadOutlined aria-hidden="true" />}
            loading={history.isFetching && !history.isPending}
            onClick={refresh}
          >
            Làm mới
          </Button>
        </div>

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
              action={
                <Button
                  onClick={() => {
                    setProjectId(undefined);
                    setState(undefined);
                    setOffset(0);
                  }}
                >
                  Xóa bộ lọc
                </Button>
              }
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
          <ul className="dwp-exec-list" aria-label="Lịch sử execution">
            {rows.map((execution) => (
              <ExecutionRow
                key={execution.id}
                execution={execution}
                projectName={projectName(execution.projectId)}
              />
            ))}
          </ul>
        )}

        {!history.isPending && !history.isError && (offset > 0 || hasNext) ? (
          <nav className="dwp-exec-pager" aria-label="Phân trang lịch sử">
            <Button
              disabled={offset === 0}
              onClick={() => setOffset((current) => Math.max(0, current - HISTORY_PAGE_SIZE))}
            >
              Trang trước
            </Button>
            <Typography.Text type="secondary" role="status">
              Trang {page}
            </Typography.Text>
            <Button
              disabled={!hasNext}
              onClick={() => setOffset((current) => current + HISTORY_PAGE_SIZE)}
            >
              Trang sau
            </Button>
          </nav>
        ) : null}
      </section>
    </div>
  );
}
