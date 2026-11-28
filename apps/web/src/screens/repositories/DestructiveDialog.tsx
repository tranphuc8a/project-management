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
          : 'Xác nhận không còn hiệu lực.';
        const notice = `${reasonText} Chưa có gì bị thay đổi. Đọc kỹ mô tả mới bên dưới và xác nhận lại nếu vẫn muốn thực hiện.`;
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
      onRefresh={() =>
        void describe(flow.request, 'Mô tả đã được làm mới; xác nhận lại để tiếp tục.', flow.extra)
      }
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
  // The server describes in English; the UI shows the same facts in Vietnamese.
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
      title={`Xác nhận: ${label}`}
      onCancel={onClose}
      mask={{ closable: false }}
      keyboard={!executing}
      closable={!executing}
      width={640}
      styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}
      footer={
        <>
          <Button autoFocus disabled={executing} onClick={onClose}>
            Hủy, giữ nguyên
          </Button>
          {gate && !gate.ok && gate.reason === 'expired' ? (
            <Button onClick={onRefresh}>Làm mới mô tả</Button>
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
        <Typography.Text role="status">Đang mô tả chính xác điều sẽ xảy ra…</Typography.Text>
      ) : null}
      {executing ? <Typography.Text role="status">Đang thực hiện {label}…</Typography.Text> : null}
      {flow.notice ? (
        <Alert
          className="dwp-git-dialog-block"
          type="warning"
          showIcon
          title="Mô tả đã thay đổi"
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
                ? 'Portal không có nút hoàn tác. Xem phần Hậu quả để biết cách cứu (nếu có).'
                : 'Thao tác này không hủy diệt.'
            }
          />
          {description.affectedFiles.length > 0 ? (
            <div className="dwp-git-dialog-block">
              <Typography.Text strong>
                {description.affectedFiles.length} file bị ảnh hưởng:
              </Typography.Text>
              <ul className="dwp-git-file-list" aria-label="File bị ảnh hưởng">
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
              <Typography.Text strong>Hậu quả:</Typography.Text>
              <ul className="dwp-git-consequences" aria-label="Hậu quả">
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
                  ? 'Mã xác nhận đã hết hạn'
                  : 'Thao tác này không có mã xác nhận'
              }
              description={
                gate.reason === 'expired'
                  ? 'Chọn “Làm mới mô tả” để xem lại điều sẽ xảy ra với trạng thái hiện tại rồi xác nhận lại.'
                  : 'Máy chủ không cấp mã nên portal không thực hiện thao tác này.'
              }
            />
          ) : seconds !== null ? (
            <Typography.Text type="secondary">
              Mã xác nhận dùng một lần, hết hạn sau {seconds} giây.
            </Typography.Text>
          ) : null}
        </>
      ) : null}
      {flow.failure ? <GitFailureAlert failure={flow.failure} /> : null}
    </Modal>
  );
}
