import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ValidationReportDto } from '@dwp/contracts';
import { backupKeys, previewRestore, restoreConfig, validateSnapshot } from '../../api/backup';
import { LoadingState } from '../../design-system';
import { formatTimestamp } from '../environments/env-model';
import {
  changedImpactRows,
  describeBackupError,
  describeReport,
  impactRows,
  parseSnapshotText,
  replaceConfirmText,
  RESTORE_REPLACE_TEXT,
  restoreBlockers,
  secretImpactLines,
  type BackupFailure,
} from './settings-model';
import './settings.css';

/** A snapshot waiting to be validated: from an imported file or from a stored backup. */
export type IncomingSnapshot = { label: string; snapshot: unknown; nonce: number };

function useNow(intervalMs: number, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, active]);
  return now;
}

function ReportView({ report }: { report: ValidationReportDto }) {
  const view = describeReport(report);
  return (
    <div className="dwp-set-report" data-report-valid={view.valid ? 'true' : 'false'}>
      <Alert
        type={view.valid ? 'success' : 'error'}
        showIcon
        role={view.valid ? 'status' : 'alert'}
        title={view.headline}
        description={`${view.schemaText} · ${view.secretsText} · ${view.totalRows} dòng cấu hình`}
      />
      {report.secrets === 'plaintext' ? (
        <Alert
          type="warning"
          showIcon
          title="Snapshot chứa secret dạng văn bản thường"
          description="Xóa tệp sau khi dùng. Khôi phục sẽ ghi các secret này vào portal."
        />
      ) : null}
      {view.errors.length > 0 ? (
        <div>
          <Typography.Text strong>Lỗi (không kèm giá trị trong tệp)</Typography.Text>
          <ul className="dwp-set-list" aria-label="Lỗi của snapshot">
            {view.errors.map((message, index) => (
              <li key={`${index}:${message}`}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.warnings.length > 0 ? (
        <div>
          <Typography.Text strong>Cảnh báo</Typography.Text>
          <ul className="dwp-set-list" aria-label="Cảnh báo của snapshot">
            {view.warnings.map((message, index) => (
              <li key={`${index}:${message}`}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.rows.length > 0 ? (
        <table className="dwp-set-table" aria-label="Số dòng theo bảng trong snapshot">
          <thead>
            <tr>
              <th scope="col">Bảng</th>
              <th scope="col">Số dòng</th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row) => (
              <tr key={row.table}>
                <th scope="row">{row.table}</th>
                <td>{row.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

function FailureView({ failure, onRetry }: { failure: BackupFailure; onRetry?: () => void }) {
  return (
    <div className="dwp-set-failure" data-failure-kind={failure.kind}>
      <Alert
        type={failure.kind === 'restore-failed' && failure.intact ? 'warning' : 'error'}
        showIcon
        role="alert"
        title={failure.title}
        description={failure.description}
        {...(failure.retryable && onRetry
          ? {
              action: (
                <Button size="small" onClick={onRetry}>
                  Xem trước lại
                </Button>
              ),
            }
          : {})}
      />
      {failure.report ? <ReportView report={failure.report} /> : null}
    </div>
  );
}

/**
 * Import → validate → preview → confirm → restore. The snapshot stays in this component's state
 * only; after a successful restore it is dropped. Nothing from the snapshot is ever displayed
 * except the server's report (counts, table names, error positions).
 */
export function RestorePanel({ incoming }: { incoming: IncomingSnapshot | null }) {
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<{ label: string; snapshot: unknown } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [replaceAck, setReplaceAck] = useState(false);
  const [runsAck, setRunsAck] = useState(false);

  const validate = useMutation({ mutationFn: (snapshot: unknown) => validateSnapshot(snapshot) });
  const preview = useMutation({ mutationFn: (snapshot: unknown) => previewRestore(snapshot) });
  const restore = useMutation({
    mutationFn: (variables: { snapshot: unknown; token: string; acknowledgeActiveRuns: boolean }) =>
      restoreConfig({
        snapshot: variables.snapshot,
        token: variables.token,
        ...(variables.acknowledgeActiveRuns ? { acknowledgeActiveRuns: true } : {}),
      }),
    onSuccess: () => {
      setSource(null);
      void queryClient.invalidateQueries();
    },
    onError: (error, variables) => {
      void queryClient.invalidateQueries({ queryKey: backupKeys.all });
      setReplaceAck(false);
      setRunsAck(false);
      // The token is spent either way. Active runs: preview again at once so the extra
      // acknowledgement appears; anything else: no restore button until a fresh preview.
      if (describeBackupError(error).kind === 'active-runs') preview.mutate(variables.snapshot);
      else preview.reset();
    },
  });

  const load = (label: string, snapshot: unknown) => {
    setSource({ label, snapshot });
    setFileError(null);
    setReplaceAck(false);
    setRunsAck(false);
    preview.reset();
    restore.reset();
    validate.reset();
    validate.mutate(snapshot);
  };

  useEffect(() => {
    if (incoming) load(incoming.label, incoming.snapshot);
    // `load` only touches mutation state; a new `nonce` is the one trigger.
  }, [incoming?.nonce]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const parsed = parseSnapshotText(await file.text(), file.size);
    if (!parsed.ok) {
      setSource(null);
      validate.reset();
      preview.reset();
      restore.reset();
      setFileError(parsed.error);
      return;
    }
    load(file.name, parsed.snapshot);
  };

  const previewData = preview.data;
  const expired = useNow(1000, previewData !== undefined) >= (previewData?.expiresAt ?? Infinity);
  const blockers = previewData
    ? restoreBlockers({
        replaceAcknowledged: replaceAck,
        requiresActiveRunsAcknowledgement: previewData.requiresActiveRunsAcknowledgement,
        activeRunsAcknowledged: runsAck,
        expired,
      })
    : [];

  const validateFailure = validate.error ? describeBackupError(validate.error) : null;
  const previewFailure = preview.error ? describeBackupError(preview.error) : null;
  const restoreFailure = restore.error ? describeBackupError(restore.error) : null;
  const report = validate.data;
  const rows = previewData ? changedImpactRows(impactRows(previewData.impact)) : [];

  return (
    <section className="dwp-exec-panel" aria-labelledby="restore-heading">
      <Typography.Title level={3} id="restore-heading" className="dwp-exec-heading">
        Nhập và khôi phục cấu hình
      </Typography.Title>
      <Typography.Paragraph className="dwp-set-line">
        {RESTORE_REPLACE_TEXT} Luôn có bản sao cấu hình cũ (pre-restore) được ghi trước khi thay;
        nếu lỗi giữa chừng, cấu hình cũ giữ nguyên.
      </Typography.Paragraph>

      <div className="dwp-set-field">
        <label htmlFor="snapshot-file" className="dwp-set-label">
          Tệp snapshot (.json)
        </label>
        <input
          id="snapshot-file"
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            void onFile(file);
            event.target.value = '';
          }}
        />
      </div>
      {fileError ? <Alert type="error" showIcon role="alert" title={fileError} /> : null}

      {source ? (
        <Typography.Text type="secondary" role="status">
          Đang xét: {source.label}
        </Typography.Text>
      ) : null}

      {validate.isPending ? <LoadingState label="Đang kiểm tra snapshot" /> : null}
      {validateFailure ? <FailureView failure={validateFailure} /> : null}
      {report ? <ReportView report={report} /> : null}

      {report?.valid && source && !restore.isSuccess ? (
        <div>
          <Button
            loading={preview.isPending}
            onClick={() => {
              setReplaceAck(false);
              setRunsAck(false);
              restore.reset();
              preview.mutate(source.snapshot);
            }}
          >
            Xem trước khôi phục
          </Button>
        </div>
      ) : null}
      {previewFailure ? <FailureView failure={previewFailure} /> : null}

      {previewData && source && !restore.isSuccess ? (
        <div className="dwp-set-preview" aria-label="Xem trước khôi phục">
          <Typography.Title level={4} className="dwp-exec-heading">
            Xem trước khôi phục
          </Typography.Title>
          {rows.length === 0 ? (
            <Typography.Text type="secondary">
              Số dòng trong mọi bảng không đổi; nội dung vẫn sẽ bị thay bằng snapshot.
            </Typography.Text>
          ) : (
            <table className="dwp-set-table" aria-label="Thay đổi số dòng theo bảng">
              <thead>
                <tr>
                  <th scope="col">Bảng</th>
                  <th scope="col">Hiện có</th>
                  <th scope="col">Sau khôi phục</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.table}>
                    <th scope="row">{row.table}</th>
                    <td>{row.current}</td>
                    <td>
                      {row.incoming} ({row.delta > 0 ? `+${row.delta}` : row.delta})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {previewData.impact.secrets.lost > 0 ? (
            <Alert
              type="warning"
              showIcon
              title={`${previewData.impact.secrets.lost} giá trị secret hiện có sẽ mất`}
              description="Snapshot không mang giá trị của các secret này nên sau khôi phục chúng không còn. Xuất bản sao kèm secret trước nếu cần giữ."
            />
          ) : null}
          <ul className="dwp-set-list" aria-label="Secret khi khôi phục">
            {secretImpactLines(previewData.impact).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {previewData.consequences.length > 0 ? (
            <div>
              <Typography.Text strong>Hậu quả</Typography.Text>
              <ul className="dwp-set-list" aria-label="Hậu quả của khôi phục">
                {previewData.consequences.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {previewData.activeRuns.executions + previewData.activeRuns.workflowRuns > 0 ? (
            <Alert
              type="warning"
              showIcon
              title="Đang có tiến trình chạy"
              description={`${previewData.activeRuns.executions} execution và ${previewData.activeRuns.workflowRuns} workflow run đang hoạt động; khôi phục thay cấu hình dưới chân chúng.`}
            />
          ) : null}
          <Typography.Text type="secondary" role="status">
            {expired
              ? 'Bản xem trước đã hết hạn.'
              : `Mã xác nhận hết hạn lúc ${formatTimestamp(previewData.expiresAt)}.`}
          </Typography.Text>
          <Checkbox checked={replaceAck} onChange={(event) => setReplaceAck(event.target.checked)}>
            {replaceConfirmText(previewData.impact)}
          </Checkbox>
          {previewData.requiresActiveRunsAcknowledgement ? (
            <Checkbox checked={runsAck} onChange={(event) => setRunsAck(event.target.checked)}>
              Tôi hiểu các execution/workflow run đang chạy sẽ bị ảnh hưởng.
            </Checkbox>
          ) : null}
          <div>
            <Button
              type="primary"
              danger
              loading={restore.isPending}
              disabled={blockers.length > 0}
              aria-describedby={blockers.length > 0 ? 'restore-blockers' : undefined}
              onClick={() =>
                restore.mutate({
                  snapshot: source.snapshot,
                  token: previewData.token,
                  acknowledgeActiveRuns: runsAck,
                })
              }
            >
              Khôi phục cấu hình
            </Button>
            {blockers.length > 0 ? (
              <Typography.Text type="secondary" id="restore-blockers" className="dwp-set-hint">
                {blockers.join(' ')}
              </Typography.Text>
            ) : null}
          </div>
        </div>
      ) : null}

      {restoreFailure ? (
        <FailureView
          failure={restoreFailure}
          onRetry={() => source && preview.mutate(source.snapshot)}
        />
      ) : null}
      {restore.isSuccess ? (
        <Alert
          type="success"
          showIcon
          role="status"
          title={`Đã khôi phục cấu hình lúc ${formatTimestamp(restore.data.restoredAt)}`}
          description={
            <div>
              <p className="dwp-set-line">
                Bản sao cấu hình cũ: <code>{restore.data.preRestoreBackup}</code> (xem ở danh sách
                bản sao lưu bên dưới).
              </p>
              {restore.data.retainedSecrets > 0 ? (
                <p className="dwp-set-line">
                  Giữ lại {restore.data.retainedSecrets} giá trị secret hiện có.
                </p>
              ) : null}
              {restore.data.warnings.length > 0 ? (
                <ul className="dwp-set-list" aria-label="Cảnh báo sau khôi phục">
                  {restore.data.warnings.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          }
        />
      ) : null}
    </section>
  );
}
