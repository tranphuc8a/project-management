import { useMemo, useRef, type KeyboardEvent } from 'react';
import { Alert } from 'antd';
import { useT } from '../../i18n';
import { useDiffMode } from './diff-mode';
import {
  DIFF_GUTTER_COLUMNS,
  DIFF_ROW_HEIGHT,
  diffMaxColumns,
  hunkIndexes,
  splitHunkIndexes,
  splitMaxColumns,
  stepHunk,
  toSplitRows,
  type SplitSide,
} from './diff-model';
import { diffSpoken, diffSymbols, type ParsedDiffFile } from './git-model';
import { VirtualRows, type VirtualRowsApi } from './panes/VirtualRows';
import './repositories.css';

/**
 * Unified diff of one file in its own scroll area, windowed by rows (a 20,000-line diff keeps about
 * a hundred rows in the DOM). Line numbers stay on the left while the code scrolls sideways, the
 * +/- symbol and a spoken prefix carry the meaning (never colour alone), `[` / `]` jump between
 * hunks and `n` / `p` (when `onFileStep` is given) move to the next / previous file.
 */
export function DiffViewer({
  file,
  label,
  fill = true,
  onFileStep,
}: {
  file: ParsedDiffFile;
  label?: string;
  /** `true`: take the height of the parent; `false`: a bounded block inside flowing content. */
  fill?: boolean;
  onFileStep?: (direction: 1 | -1) => void;
}) {
  const { t } = useT();
  const [mode] = useDiffMode();
  const api = useRef<VirtualRowsApi | null>(null);
  const hunks = useRef<number[]>([]);
  const split = useMemo(() => (mode === 'split' ? toSplitRows(file.lines) : null), [mode, file]);
  hunks.current = split ? splitHunkIndexes(split) : hunkIndexes(file.lines);
  const width = split
    ? `calc(${2 * (SPLIT_GUTTER_COLUMNS + splitMaxColumns(split) + 2)}ch)`
    : `calc(${DIFF_GUTTER_COLUMNS + diffMaxColumns(file.lines) + 3}ch)`;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey)
      return;
    if (event.key === '[' || event.key === ']') {
      const top = api.current?.topIndex() ?? 0;
      const next = stepHunk(hunks.current, top, event.key === ']' ? 1 : -1);
      if (next !== null) api.current?.scrollToIndex(next);
      event.preventDefault();
    } else if ((event.key === 'n' || event.key === 'p') && onFileStep) {
      onFileStep(event.key === 'n' ? 1 : -1);
      event.preventDefault();
    }
  };

  return (
    <VirtualRows
      role="region"
      label={label ?? t('repo.diff.region', { path: file.path || t('repo.diff.fileFallback') })}
      className={`dwp-diff${fill ? ' is-fill' : ''}`}
      tabIndex={0}
      count={split ? split.length : file.lines.length}
      rowHeight={DIFF_ROW_HEIGHT}
      contentMinWidth={width}
      apiRef={api}
      onKeyDown={onKeyDown}
      renderRow={(index, props) => {
        if (split) {
          const row = split[index];
          if (!row) return null;
          if (row.type === 'meta') {
            return (
              <div key={index} {...props} className={`dwp-diff-line is-${row.line.kind} is-meta`}>
                <code className="dwp-diff-text">
                  <span className="dwp-visually-hidden">{diffSpoken[row.line.kind]}</span>
                  {row.line.text}
                </code>
              </div>
            );
          }
          return (
            <div key={index} {...props} className="dwp-diff-split">
              <SplitCell side={row.left} />
              <SplitCell side={row.right} />
            </div>
          );
        }
        const line = file.lines[index];
        if (!line) return null;
        return (
          <div key={index} {...props} className={`dwp-diff-line is-${line.kind}`}>
            <span className="dwp-diff-no" aria-hidden="true">
              {line.oldNo ?? ''}
            </span>
            <span className="dwp-diff-no" aria-hidden="true">
              {line.newNo ?? ''}
            </span>
            <span className="dwp-diff-sym" aria-hidden="true">
              {diffSymbols[line.kind]}
            </span>
            <code className="dwp-diff-text">
              <span className="dwp-visually-hidden">{diffSpoken[line.kind]}</span>
              {line.text}
            </code>
          </div>
        );
      }}
    />
  );
}

/** Columns of a side-by-side half besides its text: line number and the +/- symbol. */
const SPLIT_GUTTER_COLUMNS = 7;

function SplitCell({ side }: { side: SplitSide | null }) {
  if (!side) return <div className="dwp-diff-half is-empty" aria-hidden="true" />;
  return (
    <div className={`dwp-diff-half is-${side.kind}`}>
      <span className="dwp-diff-no" aria-hidden="true">
        {side.no ?? ''}
      </span>
      <span className="dwp-diff-sym" aria-hidden="true">
        {diffSymbols[side.kind]}
      </span>
      <code className="dwp-diff-text">
        <span className="dwp-visually-hidden">{diffSpoken[side.kind]}</span>
        {side.text}
      </code>
    </div>
  );
}

/** One file of a diff: the viewer, or the reason there is nothing to show. */
export function DiffFileView({
  file,
  fill = true,
  onFileStep,
}: {
  file: ParsedDiffFile;
  fill?: boolean;
  onFileStep?: (direction: 1 | -1) => void;
}) {
  const { t } = useT();
  if (file.binary) {
    return (
      <Alert
        type="info"
        showIcon
        title={t('repo.diff.binary.title')}
        description={t('repo.diff.binary.description')}
      />
    );
  }
  if (file.lines.length === 0) {
    return <p className="dwp-diff-empty">{t('repo.diff.noLines')}</p>;
  }
  return <DiffViewer file={file} fill={fill} {...(onFileStep ? { onFileStep } : {})} />;
}

/** Compatibility name used by the commit / compare / stash panels (bounded block, not filling). */
export function DiffView({ file }: { file: ParsedDiffFile }) {
  return <DiffFileView file={file} fill={false} />;
}
