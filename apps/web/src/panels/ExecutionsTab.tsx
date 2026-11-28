import { Button, Typography } from 'antd';
import type { ExecutionDto } from '@dwp/contracts';
import { EmptyState, InlineError, LoadingState } from '../design-system';
import { displayDuration, formatTimestamp } from '../screens/executions/execution-state';
import { executionPath } from '../screens/executions/ExecutionRow';
import { StopExecutionButton } from '../screens/executions/StopExecutionButton';
import { useStopExecution } from '../screens/projects/executions';
import { ExecutionStatus } from '../screens/projects/ExecutionStatus';
import { LinkButton } from './LinkButton';
import type { PanelExecutionsControls } from './usePanelExecutions';
import './panels.css';

type Props = {
  executions: PanelExecutionsControls;
  /** Shows the output of this execution (switches to the Output tab). */
  onShowOutput: (executionId: string) => void;
};

function Group({
  label,
  items,
  projectName,
  onShowOutput,
  onStop,
  stopping,
}: {
  label: string;
  items: ExecutionDto[];
  projectName: (id: string) => string;
  onShowOutput: (id: string) => void;
  onStop: (execution: ExecutionDto) => void;
  stopping: string | null;
}) {
  if (items.length === 0) return null;
  return (
    <div className="dwp-panel-group">
      <Typography.Text type="secondary" className="dwp-panel-group-label">
        {label} ({items.length})
      </Typography.Text>
      <ul className="dwp-panel-list" aria-label={label}>
        {items.map((execution) => {
          const active =
            execution.state === 'queued' ||
            execution.state === 'starting' ||
            execution.state === 'running';
          return (
            <li key={execution.id} className="dwp-panel-row">
              <div className="dwp-panel-row-main">
                <ExecutionStatus state={execution.state} />
                <LinkButton
                  to={executionPath(execution.id)}
                  type="link"
                  size="small"
                  className="dwp-panel-link"
                  aria-label={`Mở execution ${execution.actionName} lúc ${formatTimestamp(execution.startedAt ?? execution.queuedAt)}`}
                >
                  {execution.actionName}
                </LinkButton>
                <span className="dwp-panel-meta">{projectName(execution.projectId)}</span>
                <span className="dwp-panel-meta">{displayDuration(execution)}</span>
                {execution.exitCode !== null ? (
                  <span className="dwp-panel-meta">exit {execution.exitCode}</span>
                ) : null}
              </div>
              <div className="dwp-panel-row-actions">
                <Button
                  size="small"
                  onClick={() => onShowOutput(execution.id)}
                  aria-label={`Xem output ${execution.actionName}`}
                >
                  Output
                </Button>
                {active ? (
                  <StopExecutionButton
                    execution={execution}
                    size="small"
                    loading={stopping === execution.id}
                    ariaLabel={`Hủy ${execution.actionName}`}
                    onStop={() => onStop(execution)}
                  >
                    Hủy
                  </StopExecutionButton>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Compact list of what is running, queued and just finished, with Stop and "open" actions. */
export function ExecutionsTab({ executions, onShowOutput }: Props) {
  const { data, loading, error, historyError, projectName, retry } = executions;
  const stop = useStopExecution();

  if (error) {
    return (
      <InlineError
        title="Không tải được hàng đợi execution"
        description={error.message}
        onRetry={retry}
      />
    );
  }
  if (loading || !data) return <LoadingState label="Đang tải execution" />;
  if (data.running.length + data.queued.length + data.recent.length === 0) {
    return (
      <EmptyState
        compact
        title="Chưa có execution nào"
        description="Chạy một action từ trang chi tiết project để thấy nó ở đây."
        action={<LinkButton to="/projects">Mở Projects</LinkButton>}
      />
    );
  }

  const stopping = stop.isPending ? (stop.variables ?? null) : null;
  return (
    <div className="dwp-panel-scroll">
      <div className="dwp-panel-toolbar">
        <Typography.Text type="secondary" role="status">
          {data.running.length} đang chạy · {data.queued.length} trong hàng đợi
        </Typography.Text>
        <span className="dwp-panel-spacer" />
        <LinkButton to="/executions" size="small">
          Mở trang Executions
        </LinkButton>
      </div>
      {stop.isError ? (
        <InlineError title="Không hủy được execution" description={stop.error.message} />
      ) : null}
      {historyError ? (
        <InlineError
          title="Không tải được các execution gần đây"
          description={historyError.message}
          onRetry={retry}
        />
      ) : null}
      {data.running.length + data.queued.length === 0 ? (
        <Typography.Text type="secondary" className="dwp-panel-note">
          Không có execution nào đang chạy hoặc chờ.
        </Typography.Text>
      ) : null}
      <Group
        label="Đang chạy"
        items={data.running}
        projectName={projectName}
        onShowOutput={onShowOutput}
        onStop={(execution) => stop.mutate(execution.id)}
        stopping={stopping}
      />
      <Group
        label="Hàng đợi"
        items={data.queued}
        projectName={projectName}
        onShowOutput={onShowOutput}
        onStop={(execution) => stop.mutate(execution.id)}
        stopping={stopping}
      />
      <Group
        label="Vừa xong"
        items={data.recent}
        projectName={projectName}
        onShowOutput={onShowOutput}
        onStop={(execution) => stop.mutate(execution.id)}
        stopping={stopping}
      />
    </div>
  );
}
