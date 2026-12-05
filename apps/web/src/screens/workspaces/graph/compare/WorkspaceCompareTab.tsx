import { useMemo, useState } from 'react';
import { Button } from 'antd';
import { SwapOutlined } from '@ant-design/icons';
import type { WorkspaceDependencyDto, WorkspaceRunDto } from '@dwp/contracts';
import { EmptyState } from '../../../../design-system';
import { useT, type TFunction } from '../../../../i18n';
import { formatDuration } from '../../../executions/execution-state';
import { memberStateDisplay } from '../../workspace-model';
import { runOptionLabel, wallText } from '../timeline/run-label';
import { diffRuns, trendOf, type CompareRow, type CompareSide } from './compare-model';
import '../timeline/timeline.css';
import './compare.css';

export type WorkspaceCompareTabProps = {
  runs: readonly WorkspaceRunDto[];
  dependencies: readonly WorkspaceDependencyDto[];
  /** Label of a node by id (the member's own label or "project · action"); `fallback` from the run. */
  labelOf: (memberId: string, fallback: string) => string;
};

const signed = (ms: number): string =>
  `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${formatDuration(Math.abs(ms))}`;

const percent = (ratio: number): string => {
  const value = Math.round(Math.abs(ratio) * 100);
  return `${ratio > 0 ? '+' : ratio < 0 ? '−' : ''}${value}%`;
};

/** What changed on one node, in words (never a colour alone): a list of short phrases. */
export function changeNotes(row: CompareRow, t: TFunction): string[] {
  if (row.kind === 'added') return [t('wsdag.cmp.change.added')];
  if (row.kind === 'removed') return [t('wsdag.cmp.change.removed')];
  const notes: string[] = [];
  if (row.stateChanged && row.a && row.b) {
    notes.push(
      t('wsdag.cmp.change.state', {
        from: memberStateDisplay(row.a.state).label,
        to: memberStateDisplay(row.b.state).label,
      }),
    );
  }
  if (row.trend === 'slower' || row.trend === 'faster') {
    notes.push(
      t(row.trend === 'slower' ? 'wsdag.cmp.change.slower' : 'wsdag.cmp.change.faster', {
        delta: signed(row.deltaMs ?? 0),
        pct: row.deltaPct === null ? '' : ` (${percent(row.deltaPct)})`,
      }),
    );
  }
  if (row.attemptDelta !== 0) {
    notes.push(
      t('wsdag.cmp.change.attempts', { from: row.a?.attempt ?? 0, to: row.b?.attempt ?? 0 }),
    );
  }
  if (notes.length === 0) {
    notes.push(row.trend === 'unknown' ? t('wsdag.cmp.change.noData') : t('wsdag.cmp.change.same'));
  }
  return notes;
}

const NONE = '—';
const stateText = (side: CompareSide | null): string =>
  side ? memberStateDisplay(side.state).label : NONE;
const durationText = (side: CompareSide | null): string =>
  side && side.durationMs !== null ? formatDuration(side.durationMs) : NONE;

/** The "So sánh" tab: pick run A and run B, read what changed per node and in total. */
export default function WorkspaceCompareTab({
  runs,
  dependencies,
  labelOf,
}: WorkspaceCompareTabProps) {
  const { t } = useT();
  // Runs come newest first: by default compare the newest (B) with the one before it (A).
  const [aId, setAId] = useState<string | null>(null);
  const [bId, setBId] = useState<string | null>(null);
  const [onlyDiff, setOnlyDiff] = useState(false);

  const runB = runs.find((run) => run.id === bId) ?? runs[0];
  const runA = runs.find((run) => run.id === aId) ?? runs.find((run) => run.id !== runB?.id);

  const comparison = useMemo(
    () =>
      runA && runB && runA.id !== runB.id
        ? diffRuns({ a: runA, b: runB, labelOf, dependencies })
        : null,
    // `labelOf` is rebuilt every render by the screen; the runs and edges decide the result.
    [runA, runB, dependencies],
  );

  if (runs.length < 2 || !runA || !runB) {
    return (
      <div className="dwp-cmp" data-testid="cmp-empty">
        <EmptyState title={t('wsdag.cmp.empty')} description={t('wsdag.cmp.emptyHint')} />
      </div>
    );
  }

  const options = (current: string) =>
    runs.map((run) => (
      <option key={run.id} value={run.id} disabled={run.id === current}>
        {runOptionLabel(run)}
      </option>
    ));
  const summary = comparison?.summary;
  const rows = comparison
    ? onlyDiff
      ? comparison.rows.filter((row) => row.differs)
      : comparison.rows
    : [];

  let verdict: string | null = null;
  if (summary) {
    const trend = trendOf(summary.wallA, summary.wallB);
    if (trend === 'unknown') verdict = t('wsdag.cmp.verdict.unknown');
    else if (trend === 'same') verdict = t('wsdag.cmp.verdict.same');
    else {
      verdict = t(trend === 'slower' ? 'wsdag.cmp.verdict.slower' : 'wsdag.cmp.verdict.faster', {
        delta: formatDuration(Math.abs(summary.wallDeltaMs ?? 0)),
      });
    }
  }

  return (
    <div className="dwp-cmp" data-testid="cmp-tab">
      <div className="dwp-cmp-pick">
        <label className="dwp-cmp-field">
          <span>{t('wsdag.cmp.a')}</span>
          <select
            className="dwp-cmp-select"
            value={runA.id}
            onChange={(event) => setAId(event.target.value)}
            data-testid="cmp-run-a"
          >
            {options(runB.id)}
          </select>
        </label>
        <Button
          size="small"
          icon={<SwapOutlined aria-hidden="true" />}
          onClick={() => {
            setAId(runB.id);
            setBId(runA.id);
          }}
          data-testid="cmp-swap"
        >
          {t('wsdag.cmp.swap')}
        </Button>
        <label className="dwp-cmp-field">
          <span>{t('wsdag.cmp.b')}</span>
          <select
            className="dwp-cmp-select"
            value={runB.id}
            onChange={(event) => setBId(event.target.value)}
            data-testid="cmp-run-b"
          >
            {options(runA.id)}
          </select>
        </label>
      </div>

      {summary ? (
        <section
          className="dwp-cmp-summary"
          aria-labelledby="cmp-summary-title"
          data-testid="cmp-summary"
        >
          <h4 id="cmp-summary-title" className="dwp-tl-h">
            {t('wsdag.cmp.summary.title')}
          </h4>
          <p className="dwp-cmp-verdict" data-testid="cmp-verdict">
            {verdict}
          </p>
          <ul className="dwp-cmp-facts">
            <li>
              {t('wsdag.cmp.summary.wall', {
                a: wallText(summary.wallA),
                b: wallText(summary.wallB),
              })}
              {summary.wallDeltaMs !== null ? ` (${signed(summary.wallDeltaMs)})` : ''}
            </li>
            <li>
              {t('wsdag.cmp.summary.critical', {
                a: summary.criticalA === null ? NONE : formatDuration(summary.criticalA),
                b: summary.criticalB === null ? NONE : formatDuration(summary.criticalB),
              })}
            </li>
          </ul>
          <ul className="dwp-cmp-counts" data-testid="cmp-counts">
            <li>{t('wsdag.cmp.count.slower', { n: summary.slower })}</li>
            <li>{t('wsdag.cmp.count.faster', { n: summary.faster })}</li>
            <li>{t('wsdag.cmp.count.stateChanged', { n: summary.stateChanged })}</li>
            <li>{t('wsdag.cmp.count.added', { n: summary.added })}</li>
            <li>{t('wsdag.cmp.count.removed', { n: summary.removed })}</li>
            <li>{t('wsdag.cmp.count.unchanged', { n: summary.unchanged })}</li>
          </ul>
        </section>
      ) : (
        <p className="dwp-cmp-note" role="note" data-testid="cmp-same">
          {t('wsdag.cmp.same')}
        </p>
      )}

      {comparison ? (
        <>
          <label className="dwp-cmp-filter">
            <input
              type="checkbox"
              checked={onlyDiff}
              onChange={(event) => setOnlyDiff(event.target.checked)}
              data-testid="cmp-only-diff"
            />
            {t('wsdag.cmp.onlyDiff')}
          </label>
          <div
            className="dwp-tl-tablewrap"
            role="region"
            aria-label={t('wsdag.cmp.table.region')}
            tabIndex={0}
          >
            <table className="dwp-tl-table dwp-cmp-table" data-testid="cmp-table">
              <caption className="dwp-visually-hidden">{t('wsdag.cmp.table.caption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('wsdag.tl.col.node')}</th>
                  <th scope="col">{t('wsdag.cmp.col.stateA')}</th>
                  <th scope="col">{t('wsdag.cmp.col.stateB')}</th>
                  <th scope="col">{t('wsdag.cmp.col.durationA')}</th>
                  <th scope="col">{t('wsdag.cmp.col.durationB')}</th>
                  <th scope="col">{t('wsdag.cmp.col.delta')}</th>
                  <th scope="col">{t('wsdag.cmp.col.change')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={7}>{t('wsdag.cmp.noDiff')}</td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr
                      key={row.memberId}
                      data-testid={`cmp-row-${row.memberId}`}
                      data-kind={row.kind}
                      data-trend={row.trend}
                      data-differs={row.differs ? 'true' : 'false'}
                    >
                      <th scope="row">
                        {row.label}
                        {row.critical.a || row.critical.b ? (
                          <span className="dwp-cmp-tag">
                            {t('wsdag.cmp.critical', {
                              where:
                                row.critical.a && row.critical.b
                                  ? 'A, B'
                                  : row.critical.a
                                    ? 'A'
                                    : 'B',
                            })}
                          </span>
                        ) : null}
                      </th>
                      <td>{stateText(row.a)}</td>
                      <td>{stateText(row.b)}</td>
                      <td>{durationText(row.a)}</td>
                      <td>{durationText(row.b)}</td>
                      <td>
                        {row.deltaMs === null
                          ? NONE
                          : `${signed(row.deltaMs)}${row.deltaPct === null ? '' : ` (${percent(row.deltaPct)})`}`}
                      </td>
                      <td data-testid={`cmp-change-${row.memberId}`}>
                        <ul className="dwp-cmp-notes">
                          {changeNotes(row, t).map((note) => (
                            <li key={note}>{note}</li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
