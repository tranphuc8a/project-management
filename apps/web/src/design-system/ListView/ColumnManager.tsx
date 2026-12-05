import { useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  HolderOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { Button, Checkbox } from 'antd';
import { useT } from '../../i18n';
import type { ListColumns } from './useListColumns';
import './list-view.css';

/**
 * Chooses which table columns show and in which order (docs/design/10 §C3). The ↑/↓ buttons are
 * the way to reorder (they work with keyboard and screen reader, Alt+↑/↓ on a focused row does the
 * same); dragging a row is a convenience on top, not the only way.
 */
export function ColumnManager<T>({ columns }: { columns: ListColumns<T> }) {
  const { t } = useT();
  const [announcement, setAnnouncement] = useState('');
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const total = columns.columns.length;

  const refocus = (id: string, control: 'up' | 'down' | 'check') => {
    // Reordering moves DOM nodes, which can drop focus; put it back on the control just used.
    window.requestAnimationFrame(() => {
      const row = listRef.current?.querySelector<HTMLElement>(`[data-column="${CSS.escape(id)}"]`);
      row?.querySelector<HTMLElement>(`[data-control="${control}"]`)?.focus();
    });
  };

  const moveBy = (id: string, label: string, delta: number, control: 'up' | 'down' | 'check') => {
    const position = columns.move(id, delta);
    setAnnouncement(t('list.cols.moved', { label, n: position, total }));
    refocus(id, control);
  };

  const onRowKeyDown = (event: KeyboardEvent<HTMLElement>, id: string, label: string) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    moveBy(id, label, event.key === 'ArrowUp' ? -1 : 1, 'check');
  };

  const onDrop = (event: DragEvent<HTMLElement>, targetId: string) => {
    event.preventDefault();
    const id = dragging ?? event.dataTransfer.getData('text/plain');
    setDragging(null);
    setOver(null);
    if (!id || id === targetId) return;
    const target = columns.columns.findIndex((column) => column.field.id === targetId);
    const moved = columns.columns.find((column) => column.field.id === id);
    if (target < 0 || !moved) return;
    const position = columns.moveTo(id, target);
    setAnnouncement(t('list.cols.moved', { label: moved.field.label, n: position, total }));
  };

  return (
    <section className="dwp-cols" aria-label={t('list.cols.aria')}>
      <ul ref={listRef} className="dwp-cols-list">
        {columns.columns.map(({ field, visible }, index) => {
          const required = field.required === true;
          return (
            <li
              key={field.id}
              className="dwp-cols-row"
              data-column={field.id}
              data-over={over === field.id && dragging !== field.id ? 'true' : undefined}
              data-dragging={dragging === field.id ? 'true' : undefined}
              onKeyDown={(event) => onRowKeyDown(event, field.id, field.label)}
              onDragOver={(event) => {
                if (dragging === null) return;
                event.preventDefault();
                setOver(field.id);
              }}
              onDrop={(event) => onDrop(event, field.id)}
            >
              <Checkbox
                data-control="check"
                checked={visible}
                disabled={required}
                onChange={(event) => {
                  columns.setVisible(field.id, event.target.checked);
                  setAnnouncement(
                    t(event.target.checked ? 'list.cols.shown' : 'list.cols.hidden', {
                      label: field.label,
                    }),
                  );
                }}
              >
                {field.label}
                {required ? (
                  <span className="dwp-cols-required"> ({t('list.cols.required')})</span>
                ) : null}
              </Checkbox>
              <span className="dwp-cols-move">
                <Button
                  type="text"
                  data-control="up"
                  icon={<ArrowUpOutlined aria-hidden="true" />}
                  aria-label={t('list.cols.up', { label: field.label, n: Math.max(1, index) })}
                  aria-disabled={index === 0 ? true : undefined}
                  onClick={() => {
                    if (index === 0) return;
                    moveBy(field.id, field.label, -1, 'up');
                  }}
                />
                <Button
                  type="text"
                  data-control="down"
                  icon={<ArrowDownOutlined aria-hidden="true" />}
                  aria-label={t('list.cols.down', {
                    label: field.label,
                    n: Math.min(total, index + 2),
                  })}
                  aria-disabled={index === total - 1 ? true : undefined}
                  onClick={() => {
                    if (index === total - 1) return;
                    moveBy(field.id, field.label, 1, 'down');
                  }}
                />
                <span
                  className="dwp-cols-grip"
                  role="img"
                  aria-label={t('list.cols.drag', { label: field.label })}
                  draggable
                  onDragStart={(event) => {
                    setDragging(field.id);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', field.id);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                >
                  <HolderOutlined aria-hidden="true" />
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="dwp-cols-footer">
        <span className="dwp-cols-hint">{t('list.cols.hint')}</span>
        <Button
          size="small"
          icon={<UndoOutlined aria-hidden="true" />}
          disabled={!columns.custom}
          onClick={() => {
            columns.reset();
            setAnnouncement(t('list.cols.resetDone'));
          }}
        >
          {t('list.cols.reset')}
        </Button>
      </div>
      <span className="dwp-visually-hidden" role="status" aria-live="polite">
        {announcement}
      </span>
    </section>
  );
}
