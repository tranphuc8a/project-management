import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { GitGraphCommit } from '@dwp/contracts';
import { useDwpTheme } from '../../../design-system';
import { useT } from '../../../i18n';
import { formatCommitTime } from '../git-model';
import { VirtualRows, type VirtualRowsApi } from '../panes/VirtualRows';
import { RefChip } from './AdvancedShared';
import {
  graphGeometry,
  laneStyle,
  layoutRows,
  nextRowIndex,
  rowLabel,
  shapePath,
  usedLanes,
  type GraphGeometry,
  type LaneStyle,
  type RowLayout,
} from './graph-model';
import './advanced.css';

/** True while the viewport is at most `width` px wide; keeps the graph readable on phones. */
export function useNarrow(width = 768): boolean {
  const query = `(max-width: ${width}px)`;
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.(query).matches === true,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const media = window.matchMedia(query);
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return narrow;
}

function LaneNode({
  layout,
  style,
  geometry,
  surface,
}: {
  layout: RowLayout;
  style: LaneStyle;
  geometry: GraphGeometry;
  surface: string;
}) {
  const r = geometry.nodeRadius;
  const common = { fill: style.color, stroke: surface, strokeWidth: 1.5 } as const;
  return (
    <>
      {layout.isMerge ? (
        <circle
          cx={layout.nodeX}
          cy={layout.nodeY}
          r={r + 3}
          fill="none"
          stroke={style.color}
          strokeWidth={1.5}
        />
      ) : null}
      {style.shape === 'circle' ? (
        <circle cx={layout.nodeX} cy={layout.nodeY} r={r} {...common} />
      ) : (
        <path d={shapePath(style.shape, layout.nodeX, layout.nodeY, r)} {...common} />
      )}
    </>
  );
}

function RowGraph({
  layout,
  geometry,
  mode,
}: {
  layout: RowLayout;
  geometry: GraphGeometry;
  mode: 'dark' | 'light';
}) {
  const style = laneStyle(layout.lane, mode);
  return (
    <svg
      width={geometry.width}
      height={geometry.rowHeight}
      viewBox={`0 0 ${geometry.width} ${geometry.rowHeight}`}
      aria-hidden="true"
      focusable="false"
      className="dwp-adv-graph-svg"
    >
      {layout.edges.map((edge, index) => (
        <path
          key={`${edge.kind}-${edge.lane}-${index}`}
          d={edge.d}
          fill="none"
          stroke={laneStyle(edge.lane, mode).color}
          strokeWidth={2}
          strokeLinecap="round"
        />
      ))}
      <LaneNode layout={layout} style={style} geometry={geometry} surface="var(--dwp-surface)" />
    </svg>
  );
}

/** Small key to the lane symbols: colour, shape and letter, plus the merge-commit mark. */
export function GraphLegend({
  commits,
  mode,
}: {
  commits: readonly GitGraphCommit[];
  mode: 'dark' | 'light';
}) {
  const { t } = useT();
  const lanes = usedLanes(commits).slice(0, 12);
  if (lanes.length === 0) return null;
  const geometry = graphGeometry(1, { maxWidth: 20 });
  return (
    <ul className="dwp-adv-legend" aria-label={t('adv.legend.aria')}>
      {lanes.map((lane) => {
        const style = laneStyle(lane, mode);
        const layout: RowLayout = {
          sha: '',
          lane: 0,
          nodeX: 10,
          nodeY: 10,
          isMerge: false,
          edges: [],
        };
        return (
          <li key={lane} className="dwp-adv-legend-item">
            <svg width={20} height={20} viewBox="0 0 20 20" aria-hidden="true" focusable="false">
              <LaneNode
                layout={layout}
                style={style}
                geometry={geometry}
                surface="var(--dwp-surface)"
              />
            </svg>
            <span>{t('adv.legend.lane', { letter: style.letter })}</span>
          </li>
        );
      })}
      <li className="dwp-adv-legend-item">
        <svg width={20} height={20} viewBox="0 0 20 20" aria-hidden="true" focusable="false">
          <LaneNode
            layout={{ sha: '', lane: 0, nodeX: 10, nodeY: 10, isMerge: true, edges: [] }}
            style={laneStyle(0, mode)}
            geometry={geometry}
            surface="var(--dwp-surface)"
          />
        </svg>
        <span>{t('adv.legend.merge')}</span>
      </li>
    </ul>
  );
}

export type CommitGraphProps = {
  commits: readonly GitGraphCommit[];
  laneCount: number;
  selectedSha: string | null;
  compareSha?: string | null;
  matches: ReadonlySet<string>;
  /** Index of the row that takes Tab focus and receives the highlight to jump to. */
  activeIndex: number;
  onActiveChange: (index: number) => void;
  onSelect: (commit: GitGraphCommit) => void;
  /** Changes when the active row should be scrolled into view (search next/previous). */
  revealToken?: number;
  /** Rendered at the end of the selected row (the commit action menu). */
  rowAction?: (commit: GitGraphCommit) => ReactNode;
  /** Draws the lane column; without it the list is a plain, lighter list of commits. */
  showLanes?: boolean;
  /** The last rows came into view: load the next page. */
  onNearEnd?: () => void;
};

export const GRAPH_ROW_HEIGHT = 28;

/**
 * The commit list with its graph: one 28px row per commit, windowed (10,000 commits keep about
 * forty rows in the DOM), an SVG lane column drawn from the server's lane data, ref chips,
 * subject, the "3 files +120 -8" chip when the server sent it, author and time. A `grid` with
 * roving tabindex: arrows move, Home/End/PageUp/PageDown jump, Enter or Space opens the commit.
 * The active row stays mounted so focus never falls into a row that was scrolled away.
 */
export function CommitGraph({
  commits,
  laneCount,
  selectedSha,
  compareSha = null,
  matches,
  activeIndex,
  onActiveChange,
  onSelect,
  revealToken = 0,
  rowAction,
  showLanes = true,
  onNearEnd,
}: CommitGraphProps) {
  const { mode } = useDwpTheme();
  const { t } = useT();
  const narrow = useNarrow();
  const geometry = useMemo(
    () =>
      graphGeometry(laneCount, {
        maxWidth: narrow ? 64 : 176,
        maxLaneWidth: narrow ? 12 : 16,
        rowHeight: GRAPH_ROW_HEIGHT,
      }),
    [laneCount, narrow],
  );
  const layouts = useMemo(() => layoutRows(commits, geometry), [commits, geometry]);
  const rows = useRef<Array<HTMLDivElement | null>>([]);
  const api = useRef<VirtualRowsApi | null>(null);
  const focusAfterRender = useRef(false);

  useEffect(() => {
    if (focusAfterRender.current) {
      focusAfterRender.current = false;
      rows.current[activeIndex]?.focus();
    }
  });

  useEffect(() => {
    if (revealToken > 0) api.current?.scrollToIndex(activeIndex);
    // Only a new token reveals; activeIndex changes by keyboard already scroll below.
  }, [revealToken]);

  const onKeyDown = (
    event: KeyboardEvent<HTMLDivElement>,
    index: number,
    commit: GitGraphCommit,
  ) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(commit);
      return;
    }
    const next = nextRowIndex(index, event.key, commits.length);
    if (next === null) return;
    event.preventDefault();
    if (next !== index) {
      focusAfterRender.current = true;
      api.current?.scrollToIndex(next);
      onActiveChange(next);
    }
  };

  return (
    <VirtualRows
      label={t('repo.history.graphLabel')}
      className="dwp-adv-graph"
      count={commits.length}
      rowHeight={GRAPH_ROW_HEIGHT}
      keepIndex={activeIndex}
      apiRef={api}
      {...(onNearEnd ? { onNearEnd } : {})}
      renderRow={(index, props) => {
        const commit = commits[index];
        const layout = layouts[index];
        if (!commit || !layout) return null;
        const style = laneStyle(commit.lane, mode);
        const selected = commit.sha === selectedSha;
        const classes = [
          'dwp-adv-row',
          selected ? 'is-selected' : '',
          commit.sha === compareSha ? 'is-compare' : '',
          matches.has(commit.sha) ? 'is-match' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <div
            key={commit.sha}
            role="row"
            {...props}
            aria-selected={selected}
            aria-label={rowLabel(commit, style, commit.sha === compareSha)}
            tabIndex={index === activeIndex ? 0 : -1}
            className={classes}
            data-sha={commit.sha}
            data-lane={commit.lane}
            ref={(element) => {
              rows.current[index] = element;
            }}
            onClick={() => {
              onActiveChange(index);
              onSelect(commit);
            }}
            onFocus={(event) => {
              if (event.target === event.currentTarget && index !== activeIndex)
                onActiveChange(index);
            }}
            onKeyDown={(event) => onKeyDown(event, index, commit)}
          >
            {showLanes ? (
              <div role="gridcell" className="dwp-adv-cell-lanes" style={{ width: geometry.width }}>
                <RowGraph layout={layout} geometry={geometry} mode={mode} />
              </div>
            ) : null}
            <div role="gridcell" className="dwp-adv-cell-main">
              <span className="dwp-adv-refs">
                {commit.refs.map((ref) => (
                  <RefChip key={`${ref.kind}:${ref.fullName}`} gitRef={ref} />
                ))}
              </span>
              <span className="dwp-adv-subject">{commit.subject}</span>
              {matches.has(commit.sha) ? (
                <span className="dwp-adv-badge">{t('repo.history.match')}</span>
              ) : null}
              {commit.sha === compareSha ? (
                <span className="dwp-adv-badge">{t('repo.history.comparePoint')}</span>
              ) : null}
              {commit.stats ? (
                <span
                  className="dwp-adv-stat-chip"
                  aria-label={t('repo.history.statsAria', {
                    files: commit.stats.files,
                    additions: commit.stats.additions,
                    deletions: commit.stats.deletions,
                  })}
                >
                  {t('repo.history.stats', {
                    files: commit.stats.files,
                    additions: commit.stats.additions,
                    deletions: commit.stats.deletions,
                  })}
                </span>
              ) : null}
            </div>
            <div role="gridcell" className="dwp-adv-cell-meta">
              <span className="dwp-adv-author">{commit.authorName}</span>
              <time dateTime={commit.authoredAt}>{formatCommitTime(commit.authoredAt)}</time>
              <code className="dwp-adv-sha">{commit.shortSha}</code>
            </div>
            <div role="gridcell" className="dwp-adv-cell-action">
              {selected && rowAction ? rowAction(commit) : null}
            </div>
          </div>
        );
      }}
    />
  );
}
