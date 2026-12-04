import type { ReactNode } from 'react';
import { BorderOutlined } from '@ant-design/icons';
import { Button, Popconfirm } from 'antd';
import type { ExecutionStateDto } from '@dwp/contracts';
import { useT } from '../../i18n';
import { needsStopConfirmation, stopConfirmDescription, stopConfirmTitle } from './execution-state';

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
  const { t } = useT();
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
      description={stopConfirmDescription()}
      okText={t('exec.stop.ok')}
      cancelText={t('exec.stop.cancel')}
      okButtonProps={{ danger: true }}
      onConfirm={onStop}
    >
      {button}
    </Popconfirm>
  );
}
