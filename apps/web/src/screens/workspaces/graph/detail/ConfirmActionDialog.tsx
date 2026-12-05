import { useEffect, useId, useState } from 'react';
import { Alert, Button, Checkbox, Input, Modal } from 'antd';
import { useT } from '../../../../i18n';
import type { ActionFailure } from './action-errors';
import type { NodeCommand, RunCommand } from './node-actions';
import { AUDITED } from './node-actions';

export type ConfirmRequest =
  | {
      kind: 'node';
      command: Extract<NodeCommand, 'skip' | 'mark_success' | 'stop_member' | 'retry_branch'>;
      nodeId: string;
      /** Label of the node. */
      name: string;
      /** Labels of the other nodes the command reaches. */
      affected: readonly string[];
    }
  | {
      kind: 'run';
      command: Extract<RunCommand, 'cancel_run' | 'retry_all'>;
      runLabel: string;
    };

export type ConfirmResult = { reason?: string; stopStarted?: boolean };

/**
 * Says what a command will do before it does it: its effect, the other nodes it reaches, and for
 * `skip` / `mark_success` (which write the audit trail) an optional reason. Antd's modal keeps the
 * focus inside; the dialog is unmounted when it closes (antd only restores the focus on `open`
 * turning false), so it gives the focus back itself. The safe button has the focus first.
 */
export function ConfirmActionDialog({
  request,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  request: ConfirmRequest;
  busy: boolean;
  failure: ActionFailure | null;
  onCancel: () => void;
  onConfirm: (result: ConfirmResult) => void;
}) {
  const { t } = useT();
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const [stopStarted, setStopStarted] = useState(false);
  // What had the focus when the dialog opened (the button that asked), read before the modal moves it.
  const [opener] = useState<Element | null>(() => document.activeElement);
  useEffect(
    () => () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    },
    [opener],
  );
  const audited = request.kind === 'node' && AUDITED.has(request.command);
  const name = request.kind === 'node' ? request.name : request.runLabel;
  const key = request.command;
  const danger = key !== 'retry_branch' && key !== 'retry_all';

  return (
    <Modal
      open
      title={t(`wsdag.action.confirm.title.${key}`, { name })}
      onCancel={() => {
        if (!busy) onCancel();
      }}
      mask={{ closable: false }}
      destroyOnHidden
      footer={
        <>
          <Button autoFocus disabled={busy} onClick={onCancel}>
            {t('wsdag.action.confirm.cancel')}
          </Button>
          <Button
            type="primary"
            danger={danger}
            aria-busy={busy}
            disabled={busy}
            onClick={() =>
              onConfirm({
                ...(audited && reason.trim() ? { reason: reason.trim() } : {}),
                ...(request.command === 'cancel_run' ? { stopStarted } : {}),
              })
            }
          >
            {t(`wsdag.action.confirm.ok.${key}`)}
          </Button>
        </>
      }
    >
      <p>{t(`wsdag.action.confirm.body.${key}`, { name })}</p>
      {request.kind === 'node' && request.affected.length > 0 ? (
        <>
          <p>{t('wsdag.action.confirm.affected', { n: request.affected.length })}</p>
          <ul className="dwp-dag-confirm-list" aria-label={t('wsdag.action.confirm.affectedAria')}>
            {request.affected.slice(0, 12).map((label) => (
              <li key={label}>{label}</li>
            ))}
            {request.affected.length > 12 ? (
              <li>{t('wsdag.action.confirm.more', { n: request.affected.length - 12 })}</li>
            ) : null}
          </ul>
        </>
      ) : request.kind === 'node' && key !== 'retry_branch' ? (
        <p className="dwp-dag-confirm-note">{t('wsdag.action.confirm.noneAffected')}</p>
      ) : null}
      {request.command === 'cancel_run' ? (
        <Checkbox checked={stopStarted} onChange={(event) => setStopStarted(event.target.checked)}>
          {t('wsdag.action.confirm.stopStarted')}
        </Checkbox>
      ) : null}
      {audited ? (
        <div className="dwp-dag-confirm-reason">
          <label htmlFor={reasonId}>{t('wsdag.action.confirm.reasonLabel')}</label>
          <Input.TextArea
            id={reasonId}
            value={reason}
            maxLength={500}
            rows={2}
            showCount
            placeholder={t('wsdag.action.confirm.reasonPlaceholder')}
            onChange={(event) => setReason(event.target.value)}
          />
          <p className="dwp-dag-confirm-note">{t('wsdag.action.confirm.audit')}</p>
        </div>
      ) : null}
      {failure ? (
        <Alert
          type="error"
          showIcon
          role="alert"
          title={failure.title}
          description={failure.description}
        />
      ) : null}
    </Modal>
  );
}
