import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { DownOutlined } from '@ant-design/icons';
import { Button, Popover } from 'antd';
import './list-view.css';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type ToolPopoverProps = {
  /** Visible text of the trigger button. */
  label: string;
  /** Accessible name of the dialog the button opens. */
  dialogLabel: string;
  icon?: ReactNode;
  /** Number shown in the trigger ("Filters (2)"), already part of `label` when given. */
  active?: boolean;
  width?: number;
  children: ReactNode;
};

/**
 * A trigger button that opens a small dialog (filters, display options). It is a real dialog for
 * the keyboard: focus moves in, Tab cycles inside, Esc closes and returns to the button. The
 * popup lives in a portal, so DOM order alone would leave it unreachable.
 */
export function ToolPopover({
  label,
  dialogLabel,
  icon,
  active,
  width,
  children,
}: ToolPopoverProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const dialogId = useId();

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) window.requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  // Move focus into the dialog when it opens.
  useEffect(() => {
    if (!open) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const first = dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE);
      (first ?? dialogRef.current)?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // A Select's list closes itself on Esc; only an Esc that reaches the dialog closes it.
    const inDropdown = target.closest('.ant-select-dropdown, .ant-picker-dropdown') !== null;
    const expanded = (document.activeElement as HTMLElement | null)?.getAttribute('aria-expanded');
    if (event.key === 'Escape' && !inDropdown && expanded !== 'true') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key !== 'Tab' || inDropdown) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (item) => item.getAttribute('aria-disabled') !== 'true' && item.offsetParent !== null,
    );
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => (next ? setOpen(true) : close(false))}
      trigger="click"
      placement="bottomLeft"
      arrow={false}
      destroyOnHidden
      content={
        <div
          ref={dialogRef}
          id={dialogId}
          role="dialog"
          aria-label={dialogLabel}
          tabIndex={-1}
          className="dwp-lv-pop-body"
          style={width ? { width } : undefined}
          onKeyDown={onKeyDown}
        >
          {children}
        </div>
      }
    >
      <Button
        ref={triggerRef}
        {...(icon ? { icon } : {})}
        aria-haspopup="dialog"
        aria-expanded={open}
        {...(open ? { 'aria-controls': dialogId } : {})}
        type={active ? 'primary' : 'default'}
        ghost={active === true}
      >
        {label}
        <DownOutlined className="dwp-lv-caret" aria-hidden="true" />
      </Button>
    </Popover>
  );
}
