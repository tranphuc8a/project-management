import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Button, Input, Tooltip, Typography } from 'antd';
import {
  CaretDownOutlined,
  CaretRightOutlined,
  DeleteOutlined,
  MinusOutlined,
  PlusOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import type { GitOperationRequest, GitStatus } from '@dwp/contracts';
import { stageGitPaths, unstageGitPaths, type GitOwner } from '../../api/git';
import { useT } from '../../i18n';
import {
  buildChangeRows,
  nextFileRow,
  rowIndexOfKey,
  splitPath,
  type ChangeRow,
} from './changes-model';
import {
  areaTitles,
  changeKindLabels,
  changeKindLetters,
  groupStatus,
  pathsToStage,
  pathsToUnstage,
  type ChangeArea,
  type ChangeEntry,
} from './git-model';
import { VirtualRows, type RowProps, type VirtualRowsApi } from './panes/VirtualRows';
import type { GitActions } from './useGitAction';
import './repositories.css';

type Props = {
  target: GitOwner;
  status: GitStatus;
  selectedKey: string | null;
  onSelect: (entry: ChangeEntry) => void;
  actions: GitActions;
  /** Opens the describe → confirm flow for a destructive operation. */
  onDestructive: (request: GitOperationRequest) => void;
  /** Opens the conflict tab (advanced Git); without it conflicts are only reported. */
  onOpenConflicts?: (() => void) | undefined;
  /** Enter on a file moves focus to its diff. */
  onFocusDiff?: () => void;
  /** Buttons at the end of the toolbar row (hide the panes). */
  toolbarEnd?: ReactNode;
};

export const CHANGE_ROW_HEIGHT = 28;

/**
 * Changed files by area in one windowed list (3,000 files keep about 40 rows in the DOM): a
 * group header per area with its own "stage / unstage all", then one 28px row per file with icon
 * buttons for stage, unstage and discard (discards still go through confirmation). Arrow keys move
 * the selection and the diff follows; `S` stages or unstages the selected file.
 */
export function ChangesPanel({
  target,
  status,
  selectedKey,
  onSelect,
  actions,
  onDestructive,
  onOpenConflicts,
  onFocusDiff,
  toolbarEnd,
}: Props) {
  const { t } = useT();
  const grouped = useMemo(() => groupStatus(status), [status]);
  const [filter, setFilter] = useState('');
  const [collapsed, setCollapsed] = useState<ReadonlySet<ChangeArea>>(new Set());
  const rows = useMemo(
    () => buildChangeRows(grouped, { filter, collapsed }),
    [grouped, filter, collapsed],
  );
  const api = useRef<VirtualRowsApi | null>(null);
  const focusKey = useRef<string | null>(null);
  const busy = actions.busy;
  const toStage = pathsToStage(grouped);
  const toUnstage = pathsToUnstage(grouped);
  const stageAllLabel = t('repo.changes.stageAll', { n: toStage.length });
  const unstageAllLabel = t('repo.changes.unstageAll', { n: toUnstage.length });

  const selectedIndex = rowIndexOfKey(rows, selectedKey);
  const firstFile = rows.findIndex((row) => row.type === 'file');
  const activeIndex = selectedIndex !== -1 ? selectedIndex : firstFile;

  useEffect(() => {
    const key = focusKey.current;
    if (key === null) return;
    const element = api.current?.element?.querySelector<HTMLElement>(
      `[data-row-key="${CSS.escape(key)}"] .dwp-cfile-select`,
    );
    if (element) {
      focusKey.current = null;
      element.focus();
    }
  });

  const stage = (paths: string[], label: string) =>
    void actions.run(label, () => stageGitPaths(target, paths));
  const unstage = (paths: string[], label: string) =>
    void actions.run(label, () => unstageGitPaths(target, paths));

  const toggleGroup = (area: ChangeArea) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(area)) next.add(area);
      return next;
    });

  const move = (step: 1 | -1) => {
    const from = activeIndex === -1 ? (step === 1 ? -1 : rows.length) : activeIndex;
    const next = nextFileRow(rows, from, step);
    const row = rows[next];
    if (!row || row.type !== 'file' || next === activeIndex) return;
    focusKey.current = row.key;
    api.current?.scrollToIndex(next);
    onSelect(row.entry);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target_ = event.target as HTMLElement;
    if (!target_.classList.contains('dwp-cfile-select')) return;
    if (event.key === 'ArrowDown') move(1);
    else if (event.key === 'ArrowUp') move(-1);
    else if (event.key === 'Enter') onFocusDiff?.();
    else if ((event.key === 's' || event.key === 'S') && !event.ctrlKey && !event.metaKey) {
      const row = rows[activeIndex];
      if (!row || row.type !== 'file' || busy || row.entry.area === 'conflict') return;
      if (row.entry.area === 'staged') unstage([row.entry.path], 'unstage');
      else stage([row.entry.path], 'stage');
    } else return;
    event.preventDefault();
  };

  const fileActions = (entry: ChangeEntry) => {
    if (entry.area === 'conflict') {
      return onOpenConflicts ? (
        <Button
          size="small"
          onClick={onOpenConflicts}
          aria-label={t('repo.changes.resolveAria', { path: entry.path })}
        >
          {t('repo.changes.resolve')}
        </Button>
      ) : (
        <Typography.Text type="secondary">{t('repo.changes.resolveOutside')}</Typography.Text>
      );
    }
    const iconButton = (label: string, icon: ReactNode, onClick: () => void, danger = false) => (
      <Tooltip title={label}>
        <Button
          size="small"
          type="text"
          danger={danger}
          disabled={busy}
          icon={icon}
          aria-label={label}
          onClick={onClick}
        />
      </Tooltip>
    );
    return (
      <>
        {entry.area === 'staged'
          ? iconButton(
              t('repo.changes.unstage', { path: entry.path }),
              <MinusOutlined aria-hidden="true" />,
              () => unstage([entry.path], 'unstage'),
            )
          : iconButton(
              t('repo.changes.stage', { path: entry.path }),
              <PlusOutlined aria-hidden="true" />,
              () => stage([entry.path], 'stage'),
            )}
        {entry.area === 'unstaged'
          ? iconButton(
              t('repo.changes.discard', { path: entry.path }),
              <UndoOutlined aria-hidden="true" />,
              () => onDestructive({ operation: 'discardChanges', paths: [entry.path] }),
              true,
            )
          : null}
        {entry.area === 'untracked'
          ? iconButton(
              t('repo.changes.deleteUntracked', { path: entry.path }),
              <DeleteOutlined aria-hidden="true" />,
              () => onDestructive({ operation: 'cleanUntracked', paths: [entry.path] }),
              true,
            )
          : null}
      </>
    );
  };

  const renderRow = (index: number, props: RowProps) => {
    const row = rows[index] as ChangeRow | undefined;
    if (!row) return null;
    if (row.type === 'group') {
      return (
        <div key={`g:${row.area}`} role="row" {...props} className="dwp-cgroup">
          <div role="gridcell" className="dwp-cgroup-cell">
            <button
              type="button"
              className="dwp-cgroup-toggle"
              aria-expanded={!row.collapsed}
              onClick={() => toggleGroup(row.area)}
            >
              {row.collapsed ? (
                <CaretRightOutlined aria-hidden="true" />
              ) : (
                <CaretDownOutlined aria-hidden="true" />
              )}
              <span>
                {areaTitles[row.area]} ({row.count}
                {row.count !== row.total ? `/${row.total}` : ''})
              </span>
            </button>
          </div>
        </div>
      );
    }
    const { entry } = row;
    const selected = row.key === selectedKey;
    const { dir, name } = splitPath(entry.path);
    return (
      <div
        key={row.key}
        role="row"
        {...props}
        data-row-key={row.key}
        aria-selected={selected}
        className={`dwp-cfile${selected ? ' is-selected' : ''}`}
      >
        <div role="gridcell" className="dwp-cfile-main">
          <button
            type="button"
            className="dwp-cfile-select"
            tabIndex={index === activeIndex ? 0 : -1}
            aria-current={selected ? 'true' : undefined}
            onClick={() => onSelect(entry)}
            title={entry.originalPath ? `${entry.originalPath} → ${entry.path}` : entry.path}
          >
            {/* The name is one piece of text; the visible parts are for the eye only. */}
            <span className="dwp-visually-hidden">
              {`${t('repo.changes.viewDiff')} ${entry.originalPath ? `${entry.originalPath} → ` : ''}${entry.path}, ${changeKindLabels[entry.kind]}${entry.code ? ` (${entry.code})` : ''}`}
            </span>
            <span
              className={`dwp-git-kind is-${entry.kind}`}
              aria-hidden="true"
              title={changeKindLabels[entry.kind]}
            >
              {changeKindLetters[entry.kind]}
            </span>
            <span className="dwp-cfile-path" aria-hidden="true">
              {entry.originalPath ? (
                <span className="dwp-cfile-dir">{`${entry.originalPath} → `}</span>
              ) : null}
              {dir ? <span className="dwp-cfile-dir">{dir}</span> : null}
              <strong className="dwp-cfile-name">{name}</strong>
            </span>
          </button>
        </div>
        <div role="gridcell" className="dwp-cfile-actions">
          {fileActions(entry)}
        </div>
      </div>
    );
  };

  return (
    <section className="dwp-changes-list" aria-label={t('repo.changes.region')}>
      <div className="dwp-changes-toolbar">
        <Input
          size="small"
          allowClear
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          aria-label={t('repo.changes.filter')}
          placeholder={t('repo.changes.filterPlaceholder')}
        />
        <span className="dwp-visually-hidden" role="status" data-testid="changes-count">
          {t('repo.changes.count', { n: grouped.total })}
        </span>
        <span className="dwp-changes-bulk">
          <Tooltip title={stageAllLabel}>
            <Button
              size="small"
              type="text"
              disabled={busy || toStage.length === 0}
              loading={actions.pending === 'stage-all'}
              icon={<PlusOutlined aria-hidden="true" />}
              aria-label={stageAllLabel}
              onClick={() => stage(toStage, 'stage-all')}
            />
          </Tooltip>
          <Tooltip title={unstageAllLabel}>
            <Button
              size="small"
              type="text"
              disabled={busy || toUnstage.length === 0}
              loading={actions.pending === 'unstage-all'}
              icon={<MinusOutlined aria-hidden="true" />}
              aria-label={unstageAllLabel}
              onClick={() => unstage(toUnstage, 'unstage-all')}
            />
          </Tooltip>
        </span>
        {toolbarEnd}
      </div>
      {grouped.total === 0 ? (
        <Typography.Text type="secondary" role="status" className="dwp-changes-empty">
          {t('repo.changes.clean')}
        </Typography.Text>
      ) : rows.length === 0 ? (
        <Typography.Text type="secondary" role="status" className="dwp-changes-empty">
          {t('repo.changes.noMatch')}
        </Typography.Text>
      ) : (
        <VirtualRows
          label={t('repo.changes.list')}
          className="dwp-changes-rows"
          count={rows.length}
          rowHeight={CHANGE_ROW_HEIGHT}
          keepIndex={activeIndex}
          apiRef={api}
          onKeyDown={onKeyDown}
          renderRow={renderRow}
        />
      )}
      {grouped.conflict.length > 0 ? (
        <Typography.Text type="secondary" className="dwp-changes-note">
          {onOpenConflicts ? t('repo.changes.conflictNote') : t('repo.changes.conflictNoteOutside')}
        </Typography.Text>
      ) : null}
    </section>
  );
}
