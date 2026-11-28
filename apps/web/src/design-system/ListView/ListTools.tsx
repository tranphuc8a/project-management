import { useId, type ReactNode } from 'react';
import {
  AppstoreOutlined,
  BarsOutlined,
  CloseOutlined,
  ClearOutlined,
  EyeOutlined,
  FilterOutlined,
  SearchOutlined,
  TableOutlined,
} from '@ant-design/icons';
import { Button, Input } from 'antd';
import { useT } from '../../i18n';
import { ColumnManager } from './ColumnManager';
import {
  LIST_SIZES,
  NARROW_MAX_WIDTH,
  listSizeLabels,
  viewModeLabels,
  VIEW_MODES,
  type ListSize,
  type ViewMode,
} from './list-model';
import { ToolPopover } from './ToolPopover';
import type { ListColumns } from './useListColumns';
import './list-view.css';

const modeIcons: Record<ViewMode, ReactNode> = {
  grid: <AppstoreOutlined aria-hidden="true" />,
  list: <BarsOutlined aria-hidden="true" />,
  detail: <TableOutlined aria-hidden="true" />,
};

const MAX_CHIPS = 3;

export type FilterChip = { id: string; label: string; onRemove: () => void };

export type ListToolsProps<T> = {
  /** Plural name of what is listed, e.g. "project"; used in accessible names. */
  label: string;
  search?: {
    value: string;
    onChange: (value: string) => void;
    /** Accessible name of the input, e.g. "Search projects". */
    label: string;
    placeholder?: string;
  };
  /** Content of the "Filters" dialog: a vertical form (Select, Radio.Group, Checkbox...). */
  filters?: ReactNode;
  /** Filters applied, as removable chips (the first three show, the rest as "+n"). */
  chips?: readonly FilterChip[];
  /** Search and filters that differ from the defaults; the clear button shows while > 0. */
  activeFilters?: number;
  /** Filters (not the search) applied: the count on the "Filters" button. */
  filterCount?: number;
  onReset?: () => void;
  mode: ViewMode;
  effectiveMode: ViewMode;
  modes?: readonly ViewMode[];
  onModeChange: (mode: ViewMode) => void;
  size: ListSize;
  onSizeChange: (size: ListSize) => void;
  /** Column preferences of the table; the "Columns" section shows while the table is drawn. */
  columns?: ListColumns<T>;
  /** Back to the default density and columns. */
  onResetDisplay?: () => void;
};

/**
 * The content of a screen's Tray, in one row: search, "Filters" dialog with the applied filters
 * as chips, view mode, and the "View" dialog (density and table columns). Put it inside
 * `<PageTray>`; every control has the same height.
 */
export function ListTools<T>({
  label,
  search,
  filters,
  chips = [],
  activeFilters = 0,
  filterCount,
  onReset,
  mode,
  effectiveMode: shown,
  modes = VIEW_MODES,
  onModeChange,
  size,
  onSizeChange,
  columns,
  onResetDisplay,
}: ListToolsProps<T>) {
  const { t } = useT();
  const noteId = useId();
  const narrowFallback = mode !== shown;
  const filtersApplied = filterCount ?? activeFilters;
  const shownChips = chips.slice(0, MAX_CHIPS);
  return (
    <>
      {search ? (
        <Input
          allowClear
          type="search"
          className="dwp-lv-search"
          prefix={<SearchOutlined aria-hidden="true" />}
          placeholder={search.placeholder ?? t('list.toolbar.search', { label })}
          aria-label={search.label}
          value={search.value}
          onChange={(event) => search.onChange(event.target.value)}
        />
      ) : null}
      {filters ? (
        <ToolPopover
          label={
            filtersApplied > 0
              ? t('list.tray.filtersCount', { n: filtersApplied })
              : t('list.tray.filters')
          }
          dialogLabel={t('list.tray.filtersDialog', { label })}
          icon={<FilterOutlined aria-hidden="true" />}
          active={filtersApplied > 0}
          width={320}
        >
          <div className="dwp-lv-filter-form">{filters}</div>
        </ToolPopover>
      ) : null}
      {shownChips.map((chip) => (
        <span key={chip.id} className="dwp-lv-chip">
          <span>{chip.label}</span>
          <button
            type="button"
            className="dwp-lv-chip-remove"
            aria-label={t('list.tray.chipRemove', { label: chip.label })}
            onClick={chip.onRemove}
          >
            <CloseOutlined aria-hidden="true" />
          </button>
        </span>
      ))}
      {chips.length > MAX_CHIPS ? (
        <span className="dwp-lv-chip-more">
          {t('list.tray.moreChips', { n: chips.length - MAX_CHIPS })}
        </span>
      ) : null}
      {onReset && activeFilters > 0 ? (
        <Button type="text" icon={<ClearOutlined aria-hidden="true" />} onClick={onReset}>
          {t('list.toolbar.reset', { n: activeFilters })}
        </Button>
      ) : null}
      <span className="dwp-lv-spacer" />
      <div
        className="dwp-lv-group"
        role="group"
        aria-label={t('list.toolbar.modeGroup')}
        aria-describedby={narrowFallback ? noteId : undefined}
      >
        {modes.map((item) => {
          const disabled = item === 'detail' && narrowFallback && shown !== 'detail';
          return (
            <Button
              key={item}
              icon={modeIcons[item]}
              aria-label={viewModeLabels[item]}
              aria-pressed={shown === item}
              disabled={disabled}
              aria-describedby={disabled ? noteId : undefined}
              type={shown === item ? 'primary' : 'default'}
              title={viewModeLabels[item]}
              onClick={() => onModeChange(item)}
            />
          );
        })}
      </div>
      <ToolPopover
        label={t('list.tray.display')}
        dialogLabel={t('list.tray.displayDialog')}
        icon={<EyeOutlined aria-hidden="true" />}
        width={340}
      >
        <div className="dwp-lv-display">
          <div className="dwp-lv-display-block">
            <div className="dwp-lv-display-title" id={`${noteId}-size`}>
              {t('list.toolbar.sizeGroup')}
            </div>
            <div
              className="dwp-lv-group dwp-lv-size-group"
              role="group"
              aria-labelledby={`${noteId}-size`}
            >
              {LIST_SIZES.map((item) => (
                <Button
                  key={item}
                  aria-pressed={size === item}
                  type={size === item ? 'primary' : 'default'}
                  onClick={() => onSizeChange(item)}
                >
                  {listSizeLabels[item]}
                </Button>
              ))}
            </div>
            <div className="dwp-lv-display-hint">{t('list.display.sizeHint')}</div>
          </div>
          {columns && shown === 'detail' ? (
            <div className="dwp-lv-display-block">
              <div className="dwp-lv-display-title">{t('list.display.columns')}</div>
              <ColumnManager columns={columns} />
            </div>
          ) : null}
          {onResetDisplay ? (
            <Button
              size="small"
              type="text"
              icon={<ClearOutlined aria-hidden="true" />}
              onClick={onResetDisplay}
            >
              {t('list.display.reset')}
            </Button>
          ) : null}
        </div>
      </ToolPopover>
      {narrowFallback ? (
        <span id={noteId} className="dwp-lv-note">
          {t('list.toolbar.narrowNote', { px: NARROW_MAX_WIDTH + 1, mode: viewModeLabels[shown] })}
        </span>
      ) : null}
    </>
  );
}
