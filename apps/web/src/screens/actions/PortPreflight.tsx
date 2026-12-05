import { useState, type ReactNode } from 'react';
import { Alert, Button, Modal, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { RunActionRequest } from '@dwp/contracts';
import { executionKeys, updateAction } from '../../api/executions';
import { preflightPort } from '../../api/ports';
import { projectKeys } from '../../api/projects';
import { InlineError } from '../../design-system';
import { describeError, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import {
  describeOwner,
  needsPreflight,
  ownerKind,
  preflightOutcome,
  type PreflightOutcome,
} from '../ports/port-model';
import { OwnerBadge } from '../processes/ProcessBadges';
import '../processes/processes.css';

/** The action fields a run needs for its preflight; `port` absent or null skips the check. */
export type PreflightTarget = { id: string; name: string; port?: number | null | undefined };

type Conflict = Extract<PreflightOutcome, { kind: 'conflict' }>;

type DialogState = {
  target: PreflightTarget;
  request: RunActionRequest | undefined;
} & ({ kind: 'conflict'; conflict: Conflict } | { kind: 'error'; message: string });

type Start = (actionId: string, request?: RunActionRequest) => void;

/**
 * Runs an action after checking its port. A free port (or no port) starts the run at once. A taken
 * port opens a dialog naming the owner with the choices "change the action's port to N and run",
 * "run anyway" and "cancel": from the warning to a resolved conflict is a single click (SC-005).
 * The owner is never stopped from here.
 */
export function usePortPreflight(projectId: string, start: Start) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<DialogState | null>(null);

  const check = useMutation({
    mutationFn: (target: PreflightTarget) => preflightPort({ actionId: target.id }),
  });

  const changePort = useMutation({
    mutationFn: ({
      target,
      port,
    }: {
      target: PreflightTarget;
      port: number;
      request?: RunActionRequest | undefined;
    }) => updateAction(target.id, { port }),
    onSuccess: async (_action, { target, request }) => {
      await queryClient.invalidateQueries({ queryKey: projectKeys.actions(projectId) });
      await queryClient.invalidateQueries({ queryKey: projectKeys.lists });
      await queryClient.invalidateQueries({ queryKey: executionKeys.lists });
      setDialog(null);
      start(target.id, request);
    },
  });

  const requestRun = (target: PreflightTarget, request?: RunActionRequest) => {
    if (!needsPreflight(target)) {
      start(target.id, request);
      return;
    }
    if (check.isPending) return;
    check.mutate(target, {
      onSuccess: (result) => {
        const outcome = preflightOutcome(result);
        if (outcome.kind === 'clear') start(target.id, request);
        else setDialog({ kind: 'conflict', target, request, conflict: outcome });
      },
      onError: (error) =>
        setDialog({
          kind: 'error',
          target,
          request,
          message: describeError(error).description,
        }),
    });
  };

  const close = () => {
    changePort.reset();
    setDialog(null);
  };
  const runAnyway = () => {
    if (!dialog) return;
    const { target, request } = dialog;
    close();
    start(target.id, request);
  };

  const element: ReactNode = dialog ? (
    <PortConflictDialog
      state={dialog}
      changing={changePort.isPending}
      changeError={changePort.isError ? describeError(changePort.error).description : null}
      onChangePort={(port) =>
        changePort.mutate({ target: dialog.target, port, request: dialog.request })
      }
      onRunAnyway={runAnyway}
      onCancel={close}
    />
  ) : null;

  return {
    requestRun,
    /** A port check is in flight (the Run button shows its loading state). */
    checking: check.isPending,
    checkingActionId: check.isPending ? check.variables.id : undefined,
    dialog: element,
  };
}

function PortConflictDialog({
  state,
  changing,
  changeError,
  onChangePort,
  onRunAnyway,
  onCancel,
}: {
  state: DialogState;
  changing: boolean;
  changeError: string | null;
  onChangePort: (port: number) => void;
  onRunAnyway: () => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  const { target } = state;
  if (state.kind === 'error') {
    return (
      <Modal
        open
        title={t('actions.preflight.checkFailed', { name: target.name })}
        onCancel={onCancel}
        mask={{ closable: false }}
        footer={
          <div className="dwp-pp-suggestions">
            <Button onClick={onCancel} autoFocus>
              {t('actions.preflight.cancel')}
            </Button>
            <Button onClick={onRunAnyway}>{t('actions.preflight.runAnyway')}</Button>
          </div>
        }
      >
        <Alert
          type="warning"
          showIcon
          title={t('actions.preflight.unknownTitle')}
          description={state.message}
          role="alert"
        />
      </Modal>
    );
  }

  const { conflict } = state;
  const kind = ownerKind(conflict.owner);
  return (
    <Modal
      open
      title={t('actions.preflight.title', { port: conflict.port })}
      onCancel={onCancel}
      mask={{ closable: false }}
      footer={
        <div className="dwp-pp-suggestions">
          {conflict.suggestions.map((port, index) => (
            <Button
              key={port}
              type={index === 0 ? 'primary' : 'default'}
              loading={changing}
              autoFocus={index === 0}
              onClick={() => onChangePort(port)}
            >
              {t('actions.preflight.change', { port })}
            </Button>
          ))}
          <Button onClick={onRunAnyway} disabled={changing}>
            {t('actions.preflight.runAnyway')}
          </Button>
          <Button
            onClick={onCancel}
            disabled={changing}
            autoFocus={conflict.suggestions.length === 0}
          >
            {t('actions.preflight.cancel')}
          </Button>
        </div>
      }
    >
      <Typography.Paragraph>
        {t('actions.preflight.body1')}
        <strong>{target.name}</strong>
        {t('actions.preflight.body2')}
        <strong>{conflict.port}</strong>
        {t('actions.preflight.body3')}
      </Typography.Paragraph>
      <Alert
        type="warning"
        showIcon
        title={t('actions.preflight.owner')}
        description={
          <div className="dwp-pp-cell">
            <span className="dwp-pp-badges">
              <OwnerBadge kind={kind} />
              <span>{describeOwner(conflict.owner)}</span>
            </span>
            {conflict.owner ? (
              <Button
                size="small"
                onClick={() => navigateTo(`/processes?pid=${conflict.owner?.pid}`)}
              >
                {t('actions.preflight.viewProcess', { pid: conflict.owner.pid })}
              </Button>
            ) : null}
          </div>
        }
      />
      <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
        {t('actions.preflight.noStop')}{' '}
        {conflict.suggestions.length > 0
          ? t('actions.preflight.pick')
          : t('actions.preflight.noneNearby')}
      </Typography.Paragraph>
      {changeError ? (
        <InlineError title={t('actions.preflight.changeFailed')} description={changeError} />
      ) : null}
    </Modal>
  );
}
