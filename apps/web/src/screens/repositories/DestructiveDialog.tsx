import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Modal, Typography } from 'antd';
import type {
  GitOperationDescription,
  GitOperationRequest,
  GitOperationResult,
} from '@dwp/contracts';
import { describeGitOperation, executeGitOperation } from '../../api/git';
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
import './repositories.css';

type Flow = {
  request: GitOperationRequest;
  description: GitOperationDescription | null;
  phase: 'describing' | 'ready' | 'executing';
  failure: GitFailure | null;
  /** Why the description changed under the user's eyes: they must read it and confirm again. */
  notice: string | null;
};

/**
 * The only path to a destructive Git operation: describe first (what exactly is lost), then a
 * dialog listing the affected files and the consequences, whose confirm button carries the
 * dangerous action's name. A stale, expired or used token never retries by itself: the new
 * description is shown and the user confirms again. There is no one-click destructive button.
 */
export function useDestructiveFlow(
  projectId: string,
  onExecuted: (result: GitOperationResult) => void | Promise<void>,
) {
  const [flow, setFlow] = useState<Flow | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!flow?.description?.expiresAt) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [flow?.description?.expiresAt]);

  const describe = useCallback(
    async (request: GitOperationRequest, notice: string | null = null) => {
      setFlow({ request, description: null, phase: 'describing', failure: null, notice });
      try {
        const description = await describeGitOperation(projectId, request);
        setNow(Date.now());
        setFlow({ request, description, phase: 'ready', failure: null, notice });
      } catch (error) {
        setFlow({
          request,
          description: null,
          phase: 'ready',
          failure: describeGitError(error),
          notice,
        });
      }
    },
    [projectId],
  );

  const start = useCallback((request: GitOperationRequest) => void describe(request), [describe]);
  const close = useCallback(() => setFlow(null), []);

  const confirm = async () => {
    if (!flow?.description) return;
    const { request, description } = flow;
    setFlow({ ...flow, phase: 'executing', failure: null });
    try {
      const result = await executeGitOperation(
        projectId,
        request,
        description.confirmationToken ?? undefined,
      );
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
          });
        } else {
          await describe(request, notice);
        }
        return;
      }
      setFlow({
        request,
        description,
        phase: 'ready',
        failure: describeGitError(error),
        notice: null,
      });
    }
  };

  const dialog = flow ? (
    <DestructiveDialog
      flow={flow}
      now={now}
      onConfirm={() => void confirm()}
      onRefresh={() =>
        void describe(flow.request, 'Mô tả đã được làm mới; xác nhận lại để tiếp tục.')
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
  const { description } = flow;
  const operation = flow.request.operation;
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
      {description ? (
        <>
          <Alert
            className="dwp-git-dialog-block"
            type={description.destructive ? 'error' : 'info'}
            showIcon
            title={description.summary}
            description={
              description.destructive
                ? 'Thao tác này không thể hoàn tác từ portal.'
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
                {description.consequences.map((item) => (
                  <li key={item}>{item}</li>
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
