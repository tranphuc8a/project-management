import { useState } from 'react';
import { Alert, App as AntdApp, Checkbox, Modal, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProcessDto } from '@dwp/contracts';
import { executionKeys } from '../../api/executions';
import { portKeys } from '../../api/ports';
import { processKeys, stopProcess } from '../../api/processes';
import {
  canSubmitStop,
  commandLine,
  describeStopFailure,
  needsAcknowledgement,
  processTitle,
  stopConsequence,
  stopRequestFor,
  stopSuccessMessage,
} from './process-model';
import { ProcessStatusBadge } from './ProcessBadges';
import './processes.css';

type Props = {
  process: ProcessDto;
  onClose: () => void;
  /** Called after the process was stopped (or found already gone). */
  onStopped?: () => void;
};

/**
 * Confirms stopping one process. Managed/orphan processes get a plain confirmation; a process the
 * portal does not manage names the consequence and needs an explicit acknowledgement before
 * `acknowledged: true` is sent. The `startTicks` the user saw is always sent as the identity guard.
 */
export function StopProcessDialog({ process, onClose, onStopped }: Props) {
  const queryClient = useQueryClient();
  const { message } = AntdApp.useApp();
  const [acknowledged, setAcknowledged] = useState(false);
  const unmanaged = needsAcknowledgement(process);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: processKeys.all });
    void queryClient.invalidateQueries({ queryKey: portKeys.all });
    void queryClient.invalidateQueries({ queryKey: executionKeys.all });
  };

  const stop = useMutation({
    mutationFn: () => stopProcess(process.pid, stopRequestFor(process, acknowledged)),
    onSuccess: (result) => {
      refresh();
      void message.success(stopSuccessMessage(process.pid, result));
      onStopped?.();
      onClose();
    },
    onError: (error) => {
      const failure = describeStopFailure(error, process.pid);
      // The pid changed or vanished: whatever the list showed is stale.
      if (failure.kind === 'identity_mismatch' || failure.kind === 'not_found') refresh();
    },
  });

  const failure = stop.isError ? describeStopFailure(stop.error, process.pid) : null;
  const stale = failure?.kind === 'identity_mismatch' || failure?.kind === 'not_found';
  const title = `Dừng process ${process.pid}?`;

  return (
    <Modal
      open
      title={title}
      okText={unmanaged ? 'Dừng process không được quản lý' : 'Dừng'}
      cancelText={stale ? 'Đóng' : 'Không dừng'}
      // Enter right after opening must never stop a process.
      cancelButtonProps={{ autoFocus: true }}
      okButtonProps={{
        danger: true,
        loading: stop.isPending,
        disabled: !canSubmitStop(process, acknowledged) || stale,
      }}
      onOk={() => stop.mutate()}
      onCancel={onClose}
      mask={{ closable: false }}
    >
      <dl className="dwp-pp-facts dwp-pp-confirm-facts">
        <dt>PID</dt>
        <dd>{process.pid}</dd>
        <dt>Tên</dt>
        <dd>{processTitle(process)}</dd>
        <dt>Lệnh</dt>
        <dd>
          <code>{commandLine(process)}</code>
        </dd>
        <dt>Trạng thái</dt>
        <dd>
          <ProcessStatusBadge status={process.status} />
        </dd>
      </dl>
      <Alert
        type={unmanaged ? 'warning' : 'info'}
        showIcon
        title={unmanaged ? 'Không do portal quản lý' : 'Portal quản lý process này'}
        description={stopConsequence(process)}
      />
      {unmanaged ? (
        <Checkbox
          className="dwp-pp-ack"
          checked={acknowledged}
          onChange={(event) => setAcknowledged(event.target.checked)}
        >
          Tôi hiểu hậu quả: dừng process {process.pid} (<code>{process.command}</code>) có thể làm
          mất dữ liệu của chương trình khác, và tôi muốn dừng nó.
        </Checkbox>
      ) : null}
      {failure ? (
        <Alert
          style={{ marginTop: 12 }}
          type="error"
          showIcon
          title={failure.title}
          description={failure.description}
          role="alert"
        />
      ) : null}
      <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
        Portal dừng process này cùng các process con của nó.
      </Typography.Paragraph>
    </Modal>
  );
}
