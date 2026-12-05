import { useT } from '../../../../i18n';
import { formatDuration } from '../../../executions/execution-state';
import { memberStateDisplay } from '../../workspace-model';
import { formatOffset, type GanttModel } from './gantt-model';

const NONE = '—';

/**
 * The same data as the chart, as a table: the text equivalent for screen readers and the way to
 * use the timeline on a narrow screen. A node name selects the node (opens its detail panel).
 */
export function TimelineTable({
  model,
  labelOf,
  selectedId,
  onSelect,
}: {
  model: GanttModel;
  labelOf: (memberId: string) => string;
  selectedId: string | null;
  onSelect: (memberId: string) => void;
}) {
  const { t } = useT();
  return (
    <details className="dwp-tl-tablebox" open data-testid="tl-table-box">
      <summary>{t('wsdag.tl.table.title')}</summary>
      <div
        className="dwp-tl-tablewrap"
        role="region"
        aria-label={t('wsdag.tl.table.region')}
        tabIndex={0}
      >
        <table className="dwp-tl-table" data-testid="tl-table">
          <caption className="dwp-visually-hidden">{t('wsdag.tl.table.caption')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('wsdag.tl.col.node')}</th>
              <th scope="col">{t('wsdag.tl.col.state')}</th>
              <th scope="col">{t('wsdag.tl.col.start')}</th>
              <th scope="col">{t('wsdag.tl.col.end')}</th>
              <th scope="col">{t('wsdag.tl.col.duration')}</th>
              <th scope="col">{t('wsdag.tl.col.attempts')}</th>
              <th scope="col">{t('wsdag.tl.col.wait')}</th>
              <th scope="col">{t('wsdag.tl.col.critical')}</th>
            </tr>
          </thead>
          <tbody>
            {model.rows.map((row) => (
              <tr
                key={row.memberId}
                data-testid={`tl-row-${row.memberId}`}
                data-critical={row.critical ? 'true' : undefined}
              >
                <th scope="row">
                  <button
                    type="button"
                    className="dwp-tl-link"
                    aria-pressed={selectedId === row.memberId}
                    onClick={() => onSelect(row.memberId)}
                  >
                    {labelOf(row.memberId)}
                  </button>
                </th>
                <td>{memberStateDisplay(row.state).label}</td>
                <td>{formatOffset(row.startMs)}</td>
                <td>{row.open ? t('wsdag.tl.bar.now') : formatOffset(row.endMs)}</td>
                <td>{formatDuration(row.durationMs)}</td>
                <td>
                  {row.maxAttempts > 1 && row.attempt > 0
                    ? t('wsdag.tl.attemptShort', { n: row.attempt, max: row.maxAttempts })
                    : row.attempt > 0
                      ? String(row.attempt)
                      : NONE}
                </td>
                <td>{row.gatedBy && row.waitMs > 0 ? formatDuration(row.waitMs) : NONE}</td>
                <td>{row.critical ? t('wsdag.tl.yes') : NONE}</td>
              </tr>
            ))}
            {model.idle.map((item) => (
              <tr key={item.memberId} data-testid={`tl-idle-${item.memberId}`}>
                <th scope="row">
                  <button
                    type="button"
                    className="dwp-tl-link"
                    aria-pressed={selectedId === item.memberId}
                    onClick={() => onSelect(item.memberId)}
                  >
                    {labelOf(item.memberId)}
                  </button>
                </th>
                <td>{memberStateDisplay(item.state).label}</td>
                <td colSpan={6}>{t('wsdag.tl.notStarted')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
