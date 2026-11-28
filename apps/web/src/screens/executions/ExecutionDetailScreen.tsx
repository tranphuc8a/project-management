import {
  ArrowLeftOutlined,
  DownloadOutlined,
  RedoOutlined,
  WarningFilled,
} from '@ant-design/icons';
import { Button, Descriptions, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExecutionDetailDto } from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import {
  cancelExecution,
  executionKeys,
  executionLogUrl,
  getExecution,
  rerunExecution,
} from '../../api/executions';
import { getProject, projectKeys } from '../../api/projects';
import { useRealtimeStatus } from '../../api/useRealtime';
import { EmptyState, ErrorState, InlineError, LoadingState } from '../../design-system';
import { navigateTo } from '../../shell/navigation';
import { ExecutionStatus } from '../projects/ExecutionStatus';
import {
  describeCommand,
  formatDuration,
  formatTimestamp,
  isActiveState,
  isTerminalState,
  stateLabel,
} from './execution-state';
import { describeRunError } from '../environments/env-model';
import { executionPath } from './ExecutionRow';
import { OutputViewer } from './OutputViewer';
import { StopExecutionButton } from './StopExecutionButton';
import { useExecutionOutput } from './useExecutionOutput';
import './executions.css';
import '../projects/projects.css';

const POLL_DISCONNECTED_MS = 1000;
const POLL_CONNECTED_MS = 5000;

function Attempts({ execution }: { execution: ExecutionDetailDto }) {
  const attempts = execution.attempts ?? [];
  return (
    <section className="dwp-exec-panel" aria-labelledby="attempts-heading">
      <Typography.Title level={3} id="attempts-heading" className="dwp-exec-heading">
        Các lần thử ({attempts.length}/{execution.maxAttempts})
      </Typography.Title>
      {attempts.length === 0 ? (
        <Typography.Text type="secondary">Chưa có lần thử nào bắt đầu.</Typography.Text>
      ) : (
        <ul className="dwp-exec-list" aria-label="Các lần thử">
          {attempts.map((attempt) => (
            <li key={attempt.attempt} className="dwp-exec-row">
              <div className="dwp-exec-row-meta">
                <strong>Lần {attempt.attempt}</strong>
                <ExecutionStatus state={attempt.state} />
                <span>exit {attempt.exitCode ?? '—'}</span>
                {attempt.signal ? <span>tín hiệu {attempt.signal}</span> : null}
              </div>
              <div className="dwp-exec-row-meta">
                <span>
                  {formatTimestamp(attempt.startedAt)} → {formatTimestamp(attempt.endedAt)}
                </span>
                <span>
                  {attempt.endedAt
                    ? formatDuration(attempt.endedAt - attempt.startedAt)
                    : 'đang chạy'}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Environment({ environment }: { environment: Record<string, string> }) {
  const entries = Object.entries(environment ?? {}).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  return (
    <section className="dwp-exec-panel" aria-labelledby="env-heading">
      <Typography.Title level={3} id="env-heading" className="dwp-exec-heading">
        Environment ({entries.length})
      </Typography.Title>
      <Typography.Text type="secondary">
        Ảnh chụp lúc xếp hàng. Giá trị bí mật được che thành <code>***</code>.
      </Typography.Text>
      {entries.length === 0 ? (
        <Typography.Text type="secondary">Không có biến môi trường nào.</Typography.Text>
      ) : (
        <details>
          <summary>Xem {entries.length} biến</summary>
          <dl className="dwp-exec-env">
            {entries.map(([key, value]) => (
              <div key={key} style={{ display: 'contents' }}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}

export function ExecutionDetailScreen({
  executionId,
  focusSeq = null,
}: {
  executionId: string;
  /** Output line to mark and scroll to (`?seq=`), e.g. the first error of a failed run. */
  focusSeq?: number | null;
}) {
  const queryClient = useQueryClient();
  const status = useRealtimeStatus();
  const pollMs = status === 'connected' ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS;

  const query = useQuery({
    queryKey: executionKeys.detail(executionId),
    queryFn: () => getExecution(executionId),
    refetchInterval: (current) =>
      isActiveState(current.state.data?.state) && !current.state.error ? pollMs : false,
  });
  const execution = query.data;
  const active = isActiveState(execution?.state);

  const project = useQuery({
    queryKey: projectKeys.detail(execution?.projectId ?? ''),
    queryFn: () => getProject(execution?.projectId ?? ''),
    enabled: execution !== undefined,
    retry: false,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: executionKeys.detail(executionId) });
    void queryClient.invalidateQueries({ queryKey: executionKeys.queue });
    void queryClient.invalidateQueries({ queryKey: executionKeys.lists });
  };
  const { output, loading, error, reload } = useExecutionOutput(executionId, active, invalidate);

  const cancel = useMutation({
    mutationFn: () => cancelExecution(executionId),
    onSuccess: (updated) => {
      queryClient.setQueryData(executionKeys.detail(executionId), updated);
      invalidate();
    },
  });
  const rerun = useMutation({
    mutationFn: () => rerunExecution(executionId),
    onSuccess: (created) => {
      invalidate();
      navigateTo(executionPath(created.id));
    },
  });

  const back = (
    <Button
      type="link"
      icon={<ArrowLeftOutlined aria-hidden="true" />}
      onClick={() => navigateTo('/executions')}
    >
      Quay lại Executions
    </Button>
  );

  if (query.isPending) return <LoadingState label="Đang tải execution" />;
  if (query.isError) {
    const missing = query.error instanceof ApiClientError && query.error.status === 404;
    return (
      <div className="dwp-projects-screen">
        {back}
        {missing ? (
          <EmptyState
            title="Không tìm thấy execution"
            description="Execution không tồn tại hoặc lịch sử của nó đã bị dọn."
          />
        ) : (
          <ErrorState
            title="Không tải được execution"
            description={query.error.message}
            onRetry={() => void query.refetch()}
          />
        )}
      </div>
    );
  }

  const data = query.data;
  const projectName = project.data?.name ?? data.projectId;
  return (
    <div className="dwp-projects-screen">
      <div className="dwp-project-form-row">
        {back}
        <span className="dwp-projects-toolbar-spacer" />
        {active ? (
          <StopExecutionButton
            execution={data}
            loading={cancel.isPending}
            onStop={() => cancel.mutate()}
          >
            Hủy execution
          </StopExecutionButton>
        ) : null}
        {isTerminalState(data.state) ? (
          <Button
            type="primary"
            icon={<RedoOutlined aria-hidden="true" />}
            loading={rerun.isPending}
            aria-describedby="rerun-note"
            onClick={() => rerun.mutate()}
          >
            Chạy lại
          </Button>
        ) : null}
        <Button
          icon={<DownloadOutlined aria-hidden="true" />}
          href={executionLogUrl(data.id)}
          download
        >
          Tải log
        </Button>
      </div>

      {isTerminalState(data.state) ? (
        <Typography.Text type="secondary" id="rerun-note" className="dwp-exec-note">
          Chạy lại dùng đúng lệnh ở mục “Lệnh đã chạy”, không dùng cấu hình action hiện tại.
        </Typography.Text>
      ) : null}
      {cancel.isError ? (
        <InlineError title="Không hủy được execution" description={cancel.error.message} />
      ) : null}
      {rerun.isError ? (
        <InlineError title="Không chạy lại được" description={describeRunError(rerun.error)} />
      ) : null}

      <section className="dwp-exec-panel" aria-labelledby="execution-title">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="execution-title" className="dwp-exec-heading">
            {data.actionName}
          </Typography.Title>
          <ExecutionStatus state={data.state} />
          {/* Screen readers hear state changes and the end of the run without a reload. */}
          <span className="dwp-visually-hidden" role="status">
            {isTerminalState(data.state)
              ? `Execution kết thúc: ${stateLabel(data.state)}${
                  data.exitCode !== null ? `, exit code ${data.exitCode}` : ''
                }`
              : `Execution ${stateLabel(data.state)}`}
          </span>
        </div>
        <Descriptions
          size="small"
          column={{ xs: 1, md: 2 }}
          items={[
            {
              key: 'project',
              label: 'Project',
              children: project.isSuccess ? (
                <Button
                  type="link"
                  className="dwp-exec-link"
                  onClick={() => navigateTo(`/projects/${encodeURIComponent(data.projectId)}`)}
                >
                  {projectName}
                </Button>
              ) : (
                projectName
              ),
            },
            { key: 'attempt', label: 'Lần thử', children: `${data.attempt}/${data.maxAttempts}` },
            { key: 'exit', label: 'Exit code', children: data.exitCode ?? '—' },
            { key: 'signal', label: 'Tín hiệu', children: data.signal ?? '—' },
            {
              key: 'timeout',
              label: 'Timeout',
              children: data.timeoutMs ? formatDuration(data.timeoutMs) : 'Không giới hạn',
            },
            { key: 'queued', label: 'Xếp hàng', children: formatTimestamp(data.queuedAt) },
            { key: 'started', label: 'Bắt đầu', children: formatTimestamp(data.startedAt) },
            { key: 'ended', label: 'Kết thúc', children: formatTimestamp(data.endedAt) },
            { key: 'duration', label: 'Thời lượng', children: formatDuration(data.durationMs) },
            {
              key: 'rerun',
              label: 'Chạy lại từ',
              children: data.rerunOf ? (
                <Button
                  type="link"
                  className="dwp-exec-link"
                  onClick={() => navigateTo(executionPath(data.rerunOf as string))}
                >
                  {data.rerunOf}
                </Button>
              ) : (
                '—'
              ),
            },
            { key: 'id', label: 'ID', children: <code>{data.id}</code> },
          ]}
        />
      </section>

      <section className="dwp-exec-panel" aria-labelledby="command-heading">
        <Typography.Title level={3} id="command-heading" className="dwp-exec-heading">
          Lệnh đã chạy{' '}
          {data.command.useShell ? (
            <Tag icon={<WarningFilled aria-hidden="true" />} className="dwp-tag-caution">
              shell
            </Tag>
          ) : null}
        </Typography.Title>
        <pre className="dwp-exec-command" role="region" tabIndex={0} aria-label="Command snapshot">
          {describeCommand(data.command)}
        </pre>
        <Typography.Text type="secondary">
          Thư mục làm việc: <code>{data.command.cwd}</code>
          {data.command.useShell ? ' · chạy qua shell' : ' · không qua shell'}
        </Typography.Text>
      </section>

      <Attempts execution={data} />

      <section className="dwp-exec-panel" aria-labelledby="output-heading">
        <Typography.Title level={3} id="output-heading" className="dwp-exec-heading">
          Output
        </Typography.Title>
        <OutputViewer
          output={output}
          loading={loading}
          error={error}
          onRetry={reload}
          live={active}
          logUrl={executionLogUrl(data.id)}
          focusSeq={focusSeq}
          focusLabel={
            data.state === 'failed' || data.state === 'timed_out'
              ? 'Dòng lỗi đầu tiên'
              : 'Dòng được chọn'
          }
        />
      </section>

      <Environment environment={data.environment} />
    </div>
  );
}
