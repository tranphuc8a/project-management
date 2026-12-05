import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ValidationReportDto } from '@dwp/contracts';
import { backupKeys, previewRestore, restoreConfig, validateSnapshot } from '../../api/backup';
import { LoadingState } from '../../design-system';
import { useT } from '../../i18n';
import { formatTimestamp } from '../environments/env-model';
import {
  changedImpactRows,
  describeBackupError,
  describeReport,
  impactRows,
  parseSnapshotText,
  replaceConfirmText,
  restoreBlockers,
  restoreReplaceText,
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
  const { t } = useT();
  const view = describeReport(report);
  return (
    <div className="dwp-set-report" data-report-valid={view.valid ? 'true' : 'false'}>
      <Alert
        type={view.valid ? 'success' : 'error'}
        showIcon
        role={view.valid ? 'status' : 'alert'}
        title={view.headline}
        description={t('settings.restore.rowsSummary', {
          schema: view.schemaText,
          secrets: view.secretsText,
          n: view.totalRows,
        })}
      />
      {report.secrets === 'plaintext' ? (
        <Alert
          type="warning"
          showIcon
          title={t('settings.restore.plainTitle')}
          description={t('settings.restore.plainDesc')}
        />
      ) : null}
      {view.errors.length > 0 ? (
        <div>
          <Typography.Text strong>{t('settings.restore.errorsHeading')}</Typography.Text>
          <ul className="dwp-set-list" aria-label={t('settings.restore.errorsAria')}>
            {view.errors.map((message, index) => (
              <li key={`${index}:${message}`}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.warnings.length > 0 ? (
        <div>
          <Typography.Text strong>{t('settings.restore.warningsHeading')}</Typography.Text>
          <ul className="dwp-set-list" aria-label={t('settings.restore.warningsAria')}>
            {view.warnings.map((message, index) => (
              <li key={`${index}:${message}`}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.rows.length > 0 ? (
        <table className="dwp-set-table" aria-label={t('settings.restore.rowsAria')}>
          <thead>
            <tr>
              <th scope="col">{t('settings.restore.colTable')}</th>
              <th scope="col">{t('settings.restore.colRows')}</th>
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
  const { t } = useT();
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
                  {t('settings.restore.previewAgain')}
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
  const { t } = useT();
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
        {t('settings.restore.heading')}
      </Typography.Title>
      <Typography.Paragraph className="dwp-set-line">
        {restoreReplaceText()} {t('settings.restore.safetyNote')}
      </Typography.Paragraph>

      <div className="dwp-set-field">
        <label htmlFor="snapshot-file" className="dwp-set-label">
          {t('settings.restore.file')}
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
          {t('settings.restore.considering', { label: source.label })}
        </Typography.Text>
      ) : null}

      {validate.isPending ? <LoadingState label={t('settings.restore.validating')} /> : null}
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
            {t('settings.restore.previewButton')}
          </Button>
        </div>
      ) : null}
      {previewFailure ? <FailureView failure={previewFailure} /> : null}

      {previewData && source && !restore.isSuccess ? (
        <div className="dwp-set-preview" aria-label={t('settings.restore.previewAria')}>
          <Typography.Title level={4} className="dwp-exec-heading">
            {t('settings.restore.previewButton')}
          </Typography.Title>
          {rows.length === 0 ? (
            <Typography.Text type="secondary">{t('settings.restore.unchanged')}</Typography.Text>
          ) : (
            <table className="dwp-set-table" aria-label={t('settings.restore.deltaAria')}>
              <thead>
                <tr>
                  <th scope="col">{t('settings.restore.colTable')}</th>
                  <th scope="col">{t('settings.restore.colCurrent')}</th>
                  <th scope="col">{t('settings.restore.colAfter')}</th>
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
              title={t('settings.restore.lostTitle', { n: previewData.impact.secrets.lost })}
              description={t('settings.restore.lostDesc')}
            />
          ) : null}
          <ul className="dwp-set-list" aria-label={t('settings.restore.secretsAria')}>
            {secretImpactLines(previewData.impact).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {previewData.consequences.length > 0 ? (
            <div>
              <Typography.Text strong>{t('settings.restore.consequences')}</Typography.Text>
              <ul className="dwp-set-list" aria-label={t('settings.restore.consequencesAria')}>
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
              title={t('settings.restore.activeTitle')}
              description={t('settings.restore.activeDesc', {
                executions: previewData.activeRuns.executions,
                workflowRuns: previewData.activeRuns.workflowRuns,
              })}
            />
          ) : null}
          <Typography.Text type="secondary" role="status">
            {expired
              ? t('settings.restore.expired')
              : t('settings.restore.expiresAt', { time: formatTimestamp(previewData.expiresAt) })}
          </Typography.Text>
          <Checkbox checked={replaceAck} onChange={(event) => setReplaceAck(event.target.checked)}>
            {replaceConfirmText(previewData.impact)}
          </Checkbox>
          {previewData.requiresActiveRunsAcknowledgement ? (
            <Checkbox checked={runsAck} onChange={(event) => setRunsAck(event.target.checked)}>
              {t('settings.restore.ackRuns')}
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
              {t('settings.restore.button')}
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
          title={t('settings.restore.doneTitle', {
            time: formatTimestamp(restore.data.restoredAt),
          })}
          description={
            <div>
              <p className="dwp-set-line">
                {t('settings.restore.doneCopy')} <code>{restore.data.preRestoreBackup}</code>{' '}
                {t('settings.restore.doneCopyHint')}
              </p>
              {restore.data.retainedSecrets > 0 ? (
                <p className="dwp-set-line">
                  {t('settings.restore.retained', { n: restore.data.retainedSecrets })}
                </p>
              ) : null}
              {restore.data.warnings.length > 0 ? (
                <ul className="dwp-set-list" aria-label={t('settings.restore.doneWarningsAria')}>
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
