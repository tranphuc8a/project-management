import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../../../i18n';
import { commandGroup, commandLabel, disabledText } from './command-text';
import type { CommandItem, NodeCommand } from './node-actions';
import './detail.css';

export type MenuAnchor = { x: number; y: number };

/**
 * The action menu of one node (right click, the "..." button, Shift+F10 / ContextMenu / "."). A
 * `role="menu"` list in a portal: arrows move, Home/End jump, Esc and Tab close, and focus goes back
 * to where it came from. A command that applies but is switched off stays in the list (reachable,
 * `aria-disabled`) with the reason next to it; one that does not apply is not there at all.
 */
export function ActionMenu({
  name,
  items,
  anchor,
  returnFocus,
  onChoose,
  onClose,
}: {
  name: string;
  items: readonly CommandItem[];
  anchor: MenuAnchor;
  returnFocus: HTMLElement | null;
  onChoose: (command: NodeCommand) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>({
    left: anchor.x,
    top: anchor.y,
  });
  const entries = useMemo(
    () =>
      [...items]
        .sort((a, b) => commandGroup(a.command) - commandGroup(b.command))
        .map((item, index, all) => ({
          item,
          separator:
            index > 0 && commandGroup(all[index - 1]!.command) !== commandGroup(item.command),
        })),
    [items],
  );

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const box = root.getBoundingClientRect();
    const left = Math.max(4, Math.min(anchor.x, window.innerWidth - box.width - 4));
    const top = Math.max(4, Math.min(anchor.y, window.innerHeight - box.height - 4));
    setPosition({ left, top });
  }, [anchor.x, anchor.y, entries]);

  const focusAt = (index: number) => {
    const nodes = rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    if (!nodes || nodes.length === 0) return;
    const at = (index + nodes.length) % nodes.length;
    nodes[at]?.focus();
  };

  useEffect(() => {
    const first = rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus();
  }, []);

  // A click or touch elsewhere, a scroll or a resize closes the menu.
  useEffect(() => {
    const away = (event: Event) => {
      if (
        rootRef.current &&
        event.target instanceof Node &&
        rootRef.current.contains(event.target)
      ) {
        return;
      }
      onClose();
    };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  const close = (restore: boolean) => {
    onClose();
    if (restore) returnFocus?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const nodes = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    const current = nodes.indexOf(document.activeElement as HTMLElement);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusAt(current + 1);
        return;
      case 'ArrowUp':
        event.preventDefault();
        focusAt(current < 0 ? -1 : current - 1);
        return;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        return;
      case 'End':
        event.preventDefault();
        focusAt(nodes.length - 1);
        return;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      case 'Tab':
        close(true);
        return;
      default:
    }
  };

  return createPortal(
    <div
      ref={rootRef}
      role="menu"
      aria-label={t('wsdag.action.menu', { name })}
      className="dwp-dag-menu"
      style={{ left: position.left, top: position.top }}
      data-testid="dag-menu"
      onKeyDown={onKeyDown}
    >
      {entries.map(({ item, separator }) => (
        <div key={item.command} role="none">
          {separator ? <div role="separator" className="dwp-dag-menu-sep" /> : null}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={`dwp-dag-menu-item${item.danger ? ' is-danger' : ''}`}
            aria-disabled={item.enabled ? undefined : 'true'}
            data-command={item.command}
            onClick={() => {
              if (!item.enabled) return;
              onClose();
              // Focus goes back first so a dialog opened next returns it to the same place.
              returnFocus?.focus();
              onChoose(item.command);
            }}
          >
            <span>{commandLabel(item)}</span>
            {item.reason ? (
              <span className="dwp-dag-menu-reason">{disabledText(item.reason)}</span>
            ) : null}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
