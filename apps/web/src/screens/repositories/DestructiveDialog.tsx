import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Alert, Button, Modal, Typography } from 'antd';
import type {
  GitOperationDescription,
  GitOperationRequest,
  GitOperationResult,
} from '@dwp/contracts';
import { describeGitOperation, executeGitOperation } from '../../api/git';
import { describeOperation, executeOperation } from '../../api/git-advanced';
import type { GitTarget } from '../../api/git-target';
import { useT } from '../../i18n';
import {
  confirmationReasonText,
  confirmGate,
  describeGitError,
  destructiveLabel,
  parseConfirmationFailure,
  secondsUntilExpiry,
  type GitFailure,
} from './git-model';
import { GitFailureAlert } from './GitFailureAlert';
import { translateDescription } from './git-consequences';
import './repositories.css';

type Flow = {
  request: GitOperationRequest;
  description: GitOperationDescription | null;
  phase: 'describing' | 'ready' | 'executing';
  failure: GitFailure | null;
  /** Why the description changed under the user's eyes: they must read it and confirm again. */
  notice: string | null;
  /** Caller-supplied context shown above the server's description (e.g. a rebase todo summary). */
  extra?: ReactNode;
};

/**
 * The only path to a destructive Git operation: describe first (what exactly is lost), then a
 * dialog listing the affected files and the consequences, whose confirm button carries the
 * dangerous action's name. A stale, expired or used token never retries by itself: the new
 * description is shown and the user confirms again. There is no one-click destructive button.
 */
export function useDestructiveFlow(
  /** A project id (legacy `/projects/:id/git`) or any `GitTarget` (`/repos/:id/git`). */
  owner: string | GitTarget,
  onExecuted: (result: GitOperationResult) => void | Promise<void>,
  /** Called when execution fails for a reason other than a refused confirmation. */
  onFailure?: (error: unknown) => void,
) {
  const { t } = useT();
  const ownerKind = typeof owner === 'string' ? 'project-id' : owner.kind;
  const ownerId = typeof owner === 'string' ? owner : owner.id;
  const describeRequest = useCallback(
    (request: GitOperationRequest) =>
      ownerKind === 'project-id'
        ? describeGitOperation(ownerId, request)
        : describeOperation({ kind: ownerKind, id: ownerId }, request),
    [ownerKind, ownerId],
  );
  const executeRequest = useCallback(
    (request: GitOperationRequest, token?: string) =>
      ownerKind === 'project-id'
        ? executeGitOperation(ownerId, request, token)
        : executeOperation({ kind: ownerKind, id: ownerId }, request, token),
    [ownerKind, ownerId],
  );
  const [flow, setFlow] = useState<Flow | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!flow?.description?.expiresAt) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [flow?.description?.expiresAt]);

  const describe = useCallback(
    async (request: GitOperationRequest, notice: string | null = null, extra: ReactNode = null) => {
      setFlow({ request, description: null, phase: 'describing', failure: null, notice, extra });
      try {
        const description = await describeRequest(request);
        setNow(Date.now());
        setFlow({ request, description, phase: 'ready', failure: null, notice, extra });
      } catch (error) {
        setFlow({
          request,
          description: null,
          phase: 'ready',
          failure: describeGitError(error),
          notice,
          extra,
        });
      }
    },
    [describeRequest],
  );

  const start = useCallback(
    (request: GitOperationRequest, extra?: ReactNode) => void describe(request, null, extra),
    [describe],
  );
  const close = useCallback(() => setFlow(null), []);

  const confirm = async () => {
    if (!flow?.description) return;
    const { request, description } = flow;
    setFlow({ ...flow, phase: 'executing', failure: null });
    try {
      const result = await executeRequest(request, description.confirmationToken ?? undefined);
      setFlow(null);
      await onExecuted(result);
    } catch (error) {
      const refused = parseConfirmationFailure(error);
      if (refused) {
        const reasonText = refused.reason
          ? confirmationReasonText[refused.reason]
          : t('git.dialog.confirmInvalid');
        const notice = t('git.dialog.staleNotice', { reason: reasonText });
        if (refused.description) {
          setNow(Date.now());
          setFlow({
            request,
            description: refused.description,
            phase: 'ready',
            failure: null,
            notice,
            extra: flow.extra,
          });
        } else {
          await describe(request, notice, flow.extra);
        }
        return;
      }
      onFailure?.(error);
      const failure = describeGitError(error);
      if (failure.kind === 'conflicts') {
        // The operation started and stopped on conflicts: the repository is mid-way, so the
        // dialog (whose confirm would now be refused) gives way to the state banner.
        setFlow(null);
        return;
      }
      setFlow({
        request,
        description,
        phase: 'ready',
        failure: describeGitError(error),
        notice: null,
        extra: flow.extra,
      });
    }
  };

  const dialog = flow ? (
    <DestructiveDialog
      flow={flow}
      now={now}
      onConfirm={() => void confirm()}
      onRefresh={() => void describe(flow.request, t('git.dialog.refreshed'), flow.extra)}
      onClose={close}
    />
  ) : null;

  return { start, dialog, active: flow !== null };
}

function DestructiveDialog({
  flow,
  now,
  onConfirm,
  onRefresh,
  onClose,
}: {
  flow: Flow;
  now: number;
  onConfirm: () => void;
  onRefresh: () => void;
  onClose: () => void;
}) {
  // The server describes in English; the UI shows the same facts in the current language.
  const { t } = useT();
  const description = flow.description ? translateDescription(flow.description) : null;
  // The server names what it classified (a `pull` by rebase is described as `pullRebase`).
  const operation = description?.operation ?? flow.request.operation;
  const label = destructiveLabel(operation);
  const gate = description ? confirmGate(description, now) : null;
  const seconds = description ? secondsUntilExpiry(description, now) : null;
  const executing = flow.phase === 'executing';

  return (
    <Modal
      open
      title={t('git.dialog.confirmTitle', { label })}
      onCancel={onClose}
      mask={{ closable: false }}
      keyboard={!executing}
      closable={!executing}
      width={640}
      styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}
      footer={
        <>
          <Button autoFocus disabled={executing} onClick={onClose}>
            {t('git.dialog.cancel')}
          </Button>
          {gate && !gate.ok && gate.reason === 'expired' ? (
            <Button onClick={onRefresh}>{t('git.dialog.refresh')}</Button>
          ) : null}
          <Button
            danger
            type="primary"
            aria-busy={executing}
            disabled={executing || !description || !gate?.ok}
            onClick={onConfirm}
          >
            {label}
          </Button>
        </>
      }
    >
      {flow.phase === 'describing' ? (
        <Typography.Text role="status">{t('git.dialog.describing')}</Typography.Text>
      ) : null}
      {executing ? (
        <Typography.Text role="status">{t('git.dialog.executing', { label })}</Typography.Text>
      ) : null}
      {flow.notice ? (
        <Alert
          className="dwp-git-dialog-block"
          type="warning"
          showIcon
          title={t('git.dialog.noticeTitle')}
          description={flow.notice}
          role="alert"
        />
      ) : null}
      {flow.extra ? <div className="dwp-git-dialog-block">{flow.extra}</div> : null}
      {description ? (
        <>
          <Alert
            className="dwp-git-dialog-block"
            type={description.destructive ? 'error' : 'info'}
            showIcon
            title={description.summary}
            description={
              description.destructive
                ? t('git.dialog.irreversible')
                : t('git.dialog.nonDestructive')
            }
          />
          {description.affectedFiles.length > 0 ? (
            <div className="dwp-git-dialog-block">
              <Typography.Text strong>
                {t('git.dialog.affectedFiles', { n: description.affectedFiles.length })}
              </Typography.Text>
              <ul className="dwp-git-file-list" aria-label={t('git.dialog.affectedAria')}>
                {description.affectedFiles.map((file) => (
                  <li key={file}>
                    <code>{file}</code>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {description.consequences.length > 0 ? (
            <div className="dwp-git-dialog-block">
              <Typography.Text strong>{t('git.dialog.consequences')}</Typography.Text>
              <ul className="dwp-git-consequences" aria-label={t('git.dialog.consequencesAria')}>
                {description.consequences.map((item, index) => (
                  <li key={`${index}:${item}`}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {gate && !gate.ok ? (
            <Alert
              type="warning"
              showIcon
              role="alert"
              title={
                gate.reason === 'expired'
                  ? t('git.dialog.tokenExpired.title')
                  : t('git.dialog.noToken.title')
              }
              description={
                gate.reason === 'expired'
                  ? t('git.dialog.tokenExpired.desc')
                  : t('git.dialog.noToken.desc')
              }
            />
          ) : seconds !== null ? (
            <Typography.Text type="secondary">
              {t('git.dialog.tokenHint', { n: seconds })}
            </Typography.Text>
          ) : null}
        </>
      ) : null}
      {flow.failure ? <GitFailureAlert failure={flow.failure} /> : null}
    </Modal>
  );
}
