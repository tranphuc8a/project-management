import { useId, type ReactNode } from 'react';
import { AppstoreOutlined, BarsOutlined, ClearOutlined, TableOutlined } from '@ant-design/icons';
import { Button, Input } from 'antd';
import { useT } from '../../i18n';
import {
  LIST_SIZES,
  NARROW_MAX_WIDTH,
  listSizeLabels,
  viewModeLabels,
  VIEW_MODES,
  type ListSize,
  type ViewMode,
} from './list-model';
import './list-view.css';

const modeIcons: Record<ViewMode, ReactNode> = {
  grid: <AppstoreOutlined aria-hidden="true" />,
  list: <BarsOutlined aria-hidden="true" />,
  detail: <TableOutlined aria-hidden="true" />,
};

export type ListToolbarProps = {
  /** Plural name of what is listed, e.g. "project"; used in the accessible names. */
  label: string;
  search?: {
    value: string;
    onChange: (value: string) => void;
    /** Accessible name of the input, e.g. "Search projects". */
    label: string;
    placeholder?: string;
  };
  /** Screen-specific filters, sort and grouping (antd Select, Radio.Group, Checkbox...). */
  filters?: ReactNode;
  /** Clears the search and filters; the button only shows while `activeFilters` > 0. */
  onReset?: () => void;
  activeFilters?: number;
  /** Right-aligned primary actions (Import, Refresh...). */
  actions?: ReactNode;
  /** Mode the user picked and the one actually drawn (a table becomes rows on narrow screens). */
  mode: ViewMode;
  effectiveMode: ViewMode;
  modes?: readonly ViewMode[];
  onModeChange: (mode: ViewMode) => void;
  size: ListSize;
  onSizeChange: (size: ListSize) => void;
};

/** Search, filters, view mode and density in one labelled toolbar. */
export function ListToolbar({
  label,
  search,
  filters,
  onReset,
  activeFilters = 0,
  actions,
  mode,
  effectiveMode: shown,
  modes = VIEW_MODES,
  onModeChange,
  size,
  onSizeChange,
}: ListToolbarProps) {
  const { t } = useT();
  const narrowFallback = mode !== shown;
  const noteId = useId();
  return (
    <div className="dwp-lv-toolbar" role="toolbar" aria-label={t('list.toolbar.aria', { label })}>
      {search || filters || onReset ? (
        <div
          className="dwp-lv-filters"
          role="search"
          aria-label={t('list.toolbar.filters', { label })}
        >
          {search ? (
            <Input.Search
              allowClear
              className="dwp-lv-search"
              placeholder={search.placeholder ?? t('list.toolbar.search', { label })}
              aria-label={search.label}
              value={search.value}
              onChange={(event) => search.onChange(event.target.value)}
            />
          ) : null}
          {filters}
          {onReset && activeFilters > 0 ? (
            <Button icon={<ClearOutlined aria-hidden="true" />} onClick={onReset}>
              {t('list.toolbar.reset', { n: activeFilters })}
            </Button>
          ) : null}
        </div>
      ) : null}
      <span className="dwp-projects-toolbar-spacer" />
      {actions ? <div className="dwp-lv-actions">{actions}</div> : null}
      <div className="dwp-lv-controls">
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
                size="small"
                icon={modeIcons[item]}
                aria-label={viewModeLabels[item]}
                aria-pressed={shown === item}
                disabled={disabled}
                aria-describedby={disabled ? noteId : undefined}
                type={shown === item ? 'primary' : 'default'}
                onClick={() => onModeChange(item)}
              >
                <span className="dwp-lv-mode-text">{viewModeLabels[item]}</span>
              </Button>
            );
          })}
        </div>
        {narrowFallback ? (
          <span id={noteId} className="dwp-lv-note">
            {t('list.toolbar.narrowNote', {
              px: NARROW_MAX_WIDTH + 1,
              mode: viewModeLabels[shown],
            })}
          </span>
        ) : null}
        <div className="dwp-lv-group" role="group" aria-label={t('list.toolbar.sizeGroup')}>
          {LIST_SIZES.map((item) => (
            <Button
              key={item}
              size="small"
              aria-pressed={size === item}
              type={size === item ? 'primary' : 'default'}
              onClick={() => onSizeChange(item)}
            >
              {listSizeLabels[item]}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
