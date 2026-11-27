import { BorderOutlined } from '@ant-design/icons';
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

/** One execution in the queue or history list; wraps instead of overflowing on narrow screens. */
export function ExecutionRow({ execution, projectName, onCancel, cancelling = false }: Props) {
  const active = isActiveState(execution.state);
  const when = execution.startedAt ?? execution.queuedAt;
  return (
    <li className="dwp-exec-row">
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
          <Button
            danger
            size="small"
            icon={<BorderOutlined aria-hidden="true" />}
            loading={cancelling}
            onClick={() => onCancel(execution)}
            aria-label={`Hủy ${execution.actionName}`}
          >
            Hủy
          </Button>
        ) : null}
      </div>
    </li>
  );
}
