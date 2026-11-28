import { Button, Typography } from 'antd';
import type { WorkspaceRunDto, WorkspaceStatusDto } from '@dwp/contracts';
import { EmptyState } from '../../design-system';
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
  return `${operationLabel(run.operation)} workspace: ${runStatusDisplay(run.status).label}. ${runSummaryText(run)}.`;
}

function StateTable({ rows, byRun }: { rows: StateRow[]; byRun: boolean }) {
  return (
    <table className="dwp-ws-table" aria-label="Trạng thái từng member">
      <thead>
        <tr>
          <th scope="col">Member</th>
          {byRun ? <th scope="col">Lớp</th> : null}
          <th scope="col">Trạng thái</th>
          <th scope="col">Chi tiết</th>
          <th scope="col">Execution</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          return (
            <tr key={row.memberId} data-member-id={row.memberId}>
              <th scope="row" data-label="Member">
                {row.label}
              </th>
              {byRun ? (
                <td data-label="Lớp">{row.layer === null ? '—' : `Lớp ${row.layer + 1}`}</td>
              ) : null}
              <td data-label="Trạng thái">
                <StateBadge display={row.display} />
              </td>
              <td data-label="Chi tiết">{row.reason ?? '—'}</td>
              <td data-label="Execution">
                {row.executionId ? (
                  <Button
                    type="link"
                    className="dwp-exec-link"
                    onClick={() => navigateTo(executionPath(row.executionId as string))}
                  >
                    Xem execution/output
                    <span className="dwp-visually-hidden"> của {row.label}</span>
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
  const rows = run ? rowsFromRun(run) : status ? rowsFromStatus(status, labelOf) : [];
  const display = run ? runStatusDisplay(run.status) : null;
  const elapsed = run ? runElapsedMs(run) : null;

  return (
    <>
      <section className="dwp-exec-panel" aria-labelledby="run-heading">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="run-heading" className="dwp-exec-heading">
            {run ? `${operationLabel(run.operation)} workspace` : 'Trạng thái member'}
          </Typography.Title>
          {display ? <StateBadge display={display} /> : null}
          <span className="dwp-visually-hidden" role="status">
            {runAnnouncement(run)}
          </span>
        </div>
        {run ? (
          <div className="dwp-exec-row-meta">
            <span>Bắt đầu {formatTimestamp(run.startedAt)}</span>
            <span>
              {isRunActive(run) ? 'đã trôi qua' : 'thời lượng'} {formatDuration(elapsed)}
            </span>
            <span>{runSummaryText(run)}</span>
          </div>
        ) : (
          <Typography.Text type="secondary">
            Chưa có lần khởi động/dừng nào trong phiên backend này; bảng dưới là trạng thái hiện tại
            suy ra từ execution thật.
          </Typography.Text>
        )}
        {rows.length === 0 ? (
          <EmptyState compact title="Workspace chưa có member" />
        ) : (
          <div className="dwp-ws-table-wrap">
            <StateTable rows={rows} byRun={run !== null} />
          </div>
        )}
      </section>

      <section className="dwp-exec-panel" aria-labelledby="history-heading">
        <Typography.Title level={2} id="history-heading" className="dwp-exec-heading">
          Lịch sử run
        </Typography.Title>
        {runs.length === 0 ? (
          <EmptyState
            compact
            title="Chưa có run nào"
            description="Run được giữ trong bộ nhớ backend (50 lần gần nhất) và mất khi backend khởi động lại."
          />
        ) : (
          <ul className="dwp-exec-list" aria-label="Lịch sử run của workspace">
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
                  Xem run
                  <span className="dwp-visually-hidden">
                    {' '}
                    {operationLabel(item.operation)} lúc {formatTimestamp(item.startedAt)}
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
