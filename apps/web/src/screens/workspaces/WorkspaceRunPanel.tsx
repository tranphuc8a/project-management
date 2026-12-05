import { Button, Typography } from 'antd';
import type { WorkspaceRunDto, WorkspaceStatusDto } from '@dwp/contracts';
import { EmptyState } from '../../design-system';
import { translate, useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { formatDuration, formatTimestamp } from '../executions/execution-state';
import { executionPath } from '../executions/ExecutionRow';
import { StateBadge } from './StateBadge';
import {
  isRunActive,
  operationLabel,
  rowsFromRun,
  runElapsedMs,
  rowsFromStatus,
  runStatusDisplay,
  runSummaryText,
  type StateRow,
} from './workspace-model';

/** Announces the run for screen readers without re-reading the whole table on each change. */
export function runAnnouncement(run: WorkspaceRunDto | null): string {
  if (!run) return '';
  return translate('ws.run.announce', {
    op: operationLabel(run.operation),
    status: runStatusDisplay(run.status).label,
    summary: runSummaryText(run),
  });
}

function StateTable({ rows, byRun }: { rows: StateRow[]; byRun: boolean }) {
  const { t } = useT();
  return (
    <table className="dwp-ws-table" aria-label={t('ws.run.tableAria')}>
      <thead>
        <tr>
          <th scope="col">{t('ws.run.col.member')}</th>
          {byRun ? <th scope="col">{t('ws.run.col.layer')}</th> : null}
          <th scope="col">{t('ws.run.col.state')}</th>
          <th scope="col">{t('ws.run.col.detail')}</th>
          <th scope="col">{t('ws.run.col.execution')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          return (
            <tr key={row.memberId} data-member-id={row.memberId}>
              <th scope="row" data-label={t('ws.run.col.member')}>
                {row.label}
              </th>
              {byRun ? (
                <td data-label={t('ws.run.col.layer')}>
                  {row.layer === null ? '—' : t('ws.layer.label', { n: row.layer + 1 })}
                </td>
              ) : null}
              <td data-label={t('ws.run.col.state')}>
                <StateBadge display={row.display} />
              </td>
              <td data-label={t('ws.run.col.detail')}>{row.reason ?? '—'}</td>
              <td data-label={t('ws.run.col.execution')}>
                {row.executionId ? (
                  <Button
                    type="link"
                    className="dwp-exec-link"
                    onClick={() => navigateTo(executionPath(row.executionId as string))}
                  >
                    {t('ws.run.viewExecution')}
                    <span className="dwp-visually-hidden">
                      {t('ws.run.viewExecutionOf', { label: row.label })}
                    </span>
                  </Button>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

type Props = {
  runs: readonly WorkspaceRunDto[];
  run: WorkspaceRunDto | null;
  status: WorkspaceStatusDto | undefined;
  labelOf: (memberId: string, projectId: string) => string;
  selectedRunId: string | null;
  onSelect: (runId: string) => void;
};

/** The selected run's per-member states (or, before any run, the live status) plus run history. */
export function WorkspaceRunPanel({ runs, run, status, labelOf, selectedRunId, onSelect }: Props) {
  const { t } = useT();
  const rows = run ? rowsFromRun(run) : status ? rowsFromStatus(status, labelOf) : [];
  const display = run ? runStatusDisplay(run.status) : null;
  const elapsed = run ? runElapsedMs(run) : null;

  return (
    <>
      <section className="dwp-exec-panel" aria-labelledby="run-heading">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="run-heading" className="dwp-exec-heading">
            {run
              ? t('ws.run.heading', { op: operationLabel(run.operation) })
              : t('ws.run.statusHeading')}
          </Typography.Title>
          {display ? <StateBadge display={display} /> : null}
          <span className="dwp-visually-hidden" role="status">
            {runAnnouncement(run)}
          </span>
        </div>
        {run ? (
          <div className="dwp-exec-row-meta">
            <span>{t('ws.run.started', { when: formatTimestamp(run.startedAt) })}</span>
            <span>
              {t(isRunActive(run) ? 'ws.run.elapsed' : 'ws.run.duration', {
                duration: formatDuration(elapsed),
              })}
            </span>
            <span>{runSummaryText(run)}</span>
          </div>
        ) : (
          <Typography.Text type="secondary">{t('ws.run.noRun')}</Typography.Text>
        )}
        {rows.length === 0 ? (
          <EmptyState compact title={t('ws.run.noMembers')} />
        ) : (
          <div className="dwp-ws-table-wrap">
            <StateTable rows={rows} byRun={run !== null} />
          </div>
        )}
      </section>

      <section className="dwp-exec-panel" aria-labelledby="history-heading">
        <Typography.Title level={2} id="history-heading" className="dwp-exec-heading">
          {t('ws.run.history')}
        </Typography.Title>
        {runs.length === 0 ? (
          <EmptyState
            compact
            title={t('ws.run.historyEmpty')}
            description={t('ws.run.historyEmptyHint')}
          />
        ) : (
          <ul className="dwp-exec-list" aria-label={t('ws.run.historyAria')}>
            {runs.map((item) => (
              <li key={item.id} className="dwp-exec-row">
                <div className="dwp-exec-row-main">
                  <strong>{operationLabel(item.operation)}</strong>
                  <div className="dwp-exec-row-meta">
                    <StateBadge display={runStatusDisplay(item.status)} />
                    <span>{formatTimestamp(item.startedAt)}</span>
                    <span>{runSummaryText(item)}</span>
                  </div>
                </div>
                <Button
                  aria-pressed={run?.id === item.id && selectedRunId === item.id}
                  onClick={() => onSelect(item.id)}
                >
                  {t('ws.run.viewRun')}
                  <span className="dwp-visually-hidden">
                    {' '}
                    {t('ws.run.viewRunAt', {
                      op: operationLabel(item.operation),
                      when: formatTimestamp(item.startedAt),
                    })}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
