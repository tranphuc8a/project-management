import { Button, Typography } from 'antd';
import type { ExecutionDto } from '@dwp/contracts';
import { navigateTo } from '../../shell/navigation';
import { ExecutionStatus } from '../projects/ExecutionStatus';
import {
  describeCommand,
  displayDuration,
  formatTimestamp,
  isActiveState,
} from './execution-state';
import { StopExecutionButton } from './StopExecutionButton';
import './executions.css';

export function executionPath(id: string): string {
  return `/executions/${encodeURIComponent(id)}`;
}

type Props = {
  execution: ExecutionDto;
  projectName: string;
  onCancel?: (execution: ExecutionDto) => void;
  cancelling?: boolean;
};

/** Content of one execution row; the caller supplies the `<li>` (queue or shared list frame). */
export function ExecutionRowContent({
  execution,
  projectName,
  onCancel,
  cancelling = false,
}: Props) {
  const active = isActiveState(execution.state);
  const when = execution.startedAt ?? execution.queuedAt;
  return (
    <>
      <div className="dwp-exec-row-main">
        <Button
          type="link"
          className="dwp-exec-link"
          onClick={() => navigateTo(executionPath(execution.id))}
          aria-label={`Mở execution ${execution.actionName} lúc ${formatTimestamp(when)}`}
        >
          {execution.actionName}
        </Button>
        <span className="dwp-exec-row-meta">{projectName}</span>
        <Typography.Text
          type="secondary"
          className="dwp-project-path"
          title={describeCommand(execution.command)}
        >
          {describeCommand(execution.command)}
        </Typography.Text>
      </div>
      <div className="dwp-exec-row-meta">
        <ExecutionStatus state={execution.state} />
        <span>
          Lần {execution.attempt}/{execution.maxAttempts}
        </span>
        <span>
          {execution.startedAt ? 'Bắt đầu' : 'Xếp hàng'} {formatTimestamp(when)}
        </span>
        <span>{displayDuration(execution)}</span>
        {execution.exitCode !== null ? <span>exit {execution.exitCode}</span> : null}
        {active && onCancel ? (
          <StopExecutionButton
            execution={execution}
            size="small"
            loading={cancelling}
            ariaLabel={`Hủy ${execution.actionName}`}
            onStop={() => onCancel(execution)}
          >
            Hủy
          </StopExecutionButton>
        ) : null}
      </div>
    </>
  );
}

/** One execution in the queue list; wraps instead of overflowing on narrow screens. */
export function ExecutionRow(props: Props) {
  return (
    <li className="dwp-exec-row">
      <ExecutionRowContent {...props} />
    </li>
  );
}
