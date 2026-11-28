import type { ReactNode } from 'react';
import { AppstoreOutlined, BarsOutlined, ClearOutlined, TableOutlined } from '@ant-design/icons';
import { Button, Input } from 'antd';
import {
  LIST_SIZES,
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
    /** Accessible name of the input, e.g. "Tìm project". */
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
  const narrowFallback = mode !== shown;
  return (
    <div className="dwp-lv-toolbar" role="toolbar" aria-label={`Công cụ danh sách ${label}`}>
      {search || filters || onReset ? (
        <div className="dwp-lv-filters" role="search" aria-label={`Tìm và lọc ${label}`}>
          {search ? (
            <Input.Search
              allowClear
              className="dwp-lv-search"
              placeholder={search.placeholder ?? `Tìm ${label}…`}
              aria-label={search.label}
              value={search.value}
              onChange={(event) => search.onChange(event.target.value)}
            />
          ) : null}
          {filters}
          {onReset && activeFilters > 0 ? (
            <Button icon={<ClearOutlined aria-hidden="true" />} onClick={onReset}>
              Bỏ lọc ({activeFilters})
            </Button>
          ) : null}
        </div>
      ) : null}
      <span className="dwp-projects-toolbar-spacer" />
      {actions ? <div className="dwp-lv-actions">{actions}</div> : null}
      <div className="dwp-lv-controls">
        <div className="dwp-lv-group" role="group" aria-label="Chế độ xem">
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
                title={disabled ? 'Bảng chi tiết cần màn hình rộng hơn' : undefined}
                type={shown === item ? 'primary' : 'default'}
                onClick={() => onModeChange(item)}
              >
                <span className="dwp-lv-mode-text">{viewModeLabels[item]}</span>
              </Button>
            );
          })}
        </div>
        <div className="dwp-lv-group" role="group" aria-label="Cỡ hiển thị">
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
