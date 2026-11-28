import type { ReactNode } from 'react';
import { BorderOutlined } from '@ant-design/icons';
import { Button, Popconfirm } from 'antd';
import type { ExecutionStateDto } from '@dwp/contracts';
import {
  needsStopConfirmation,
  STOP_CONFIRM_DESCRIPTION,
  stopConfirmTitle,
} from './execution-state';

type Props = {
  execution: { actionName: string; state: ExecutionStateDto };
  onStop: () => void;
  children: ReactNode;
  loading?: boolean;
  size?: 'small' | 'middle';
  ariaLabel?: string;
};

/**
 * Cancels an execution. A `queued` one is cancelled immediately; one whose process is already
 * started asks first because stopping kills the process tree and is never retried.
 */
export function StopExecutionButton({
  execution,
  onStop,
  children,
  loading = false,
  size,
  ariaLabel,
}: Props) {
  const button = (
    <Button
      danger
      {...(size ? { size } : {})}
      icon={<BorderOutlined aria-hidden="true" />}
      loading={loading}
      {...(needsStopConfirmation(execution.state) ? {} : { onClick: onStop })}
      {...(ariaLabel ? { 'aria-label': ariaLabel } : {})}
    >
      {children}
    </Button>
  );
  if (!needsStopConfirmation(execution.state)) return button;
  return (
    <Popconfirm
      title={stopConfirmTitle(execution.actionName)}
      description={STOP_CONFIRM_DESCRIPTION}
      okText="Dừng"
      cancelText="Không dừng"
      okButtonProps={{ danger: true }}
      onConfirm={onStop}
    >
      {button}
    </Popconfirm>
  );
}
