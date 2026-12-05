import { useState } from 'react';
import { Alert, App as AntdApp, Checkbox, Modal, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProcessDto } from '@dwp/contracts';
import { TruncatedText } from '../../design-system';
import { useT } from '../../i18n';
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
  const { t } = useT();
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
  const title = t('pp.stop.title', { pid: process.pid });

  return (
    <Modal
      open
      title={title}
      okText={unmanaged ? t('pp.stop.okUnmanaged') : t('pp.stop.ok')}
      cancelText={stale ? t('pp.stop.close') : t('pp.stop.keep')}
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
        <dt>{t('pp.stop.fPid')}</dt>
        <dd>{process.pid}</dd>
        <dt>{t('pp.stop.fName')}</dt>
        <dd>{processTitle(process)}</dd>
        <dt>{t('pp.stop.fCommand')}</dt>
        <dd>
          <TruncatedText text={commandLine(process)} lines={3} mono />
        </dd>
        <dt>{t('pp.stop.fStatus')}</dt>
        <dd>
          <ProcessStatusBadge status={process.status} />
        </dd>
      </dl>
      <Alert
        type={unmanaged ? 'warning' : 'info'}
        showIcon
        title={unmanaged ? t('pp.stop.alertUnmanaged') : t('pp.stop.alertManaged')}
        description={stopConsequence(process)}
      />
      {unmanaged ? (
        <Checkbox
          className="dwp-pp-ack"
          checked={acknowledged}
          onChange={(event) => setAcknowledged(event.target.checked)}
        >
          {t('pp.stop.ack', { pid: process.pid, command: process.command })}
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
        {t('pp.stop.note')}
      </Typography.Paragraph>
    </Modal>
  );
}
