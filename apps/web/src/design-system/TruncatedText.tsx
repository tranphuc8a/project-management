import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Button, Tooltip } from 'antd';
import { CheckOutlined, CopyOutlined } from '@ant-design/icons';
import { useT } from '../i18n';
import {
  MAX_INLINE_CHARS,
  MAX_TIP_CHARS,
  clipText,
  copyToClipboard,
  isOverflowing,
  observeSize,
} from './truncate-model';
import './truncated-text.css';

export type TruncatedTextProps = {
  /** The full text: what the popup shows and what "copy" gives. */
  text: string;
  /**
   * The popup and the copy give this instead of `text` when the cell shows a short form (a program
   * name for a whole command line). The cell then always has the popup.
   */
  tip?: string;
  /** What to draw inline instead of `text` (a link, a badge); `text` is still the popup. */
  children?: ReactNode;
  /** 1 (default): one line with an ellipsis. 2+: that many lines, then an ellipsis. */
  lines?: number;
  /** Code font (commands, paths, ids). */
  mono?: boolean;
  /** Secondary text colour. */
  secondary?: boolean;
  /** A button with "copy" in the popup and Ctrl+C on the focused text. Default true. */
  copyable?: boolean;
  /**
   * false inside a button or link (no focusable element within another): the popup then opens on
   * hover only and the host control must carry the full text in its own accessible name.
   */
  focusable?: boolean;
  className?: string;
};

/**
 * Shortens a text to the room its cell has: an ellipsis, and the whole text in a popup on hover and
 * on keyboard focus (Esc closes it). Only a text that really is cut is focusable and has the popup,
 * so short cells cost nothing. The element has `min-width: 0` and never grows with its content, so a
 * command of thousands of characters cannot stretch a table. Docs: docs/design/16-table-truncate.md.
 */
export function TruncatedText({
  text,
  tip: tipText,
  children,
  lines = 1,
  mono = false,
  secondary = false,
  copyable = true,
  focusable = true,
  className,
}: TruncatedTextProps) {
  const { t } = useT();
  const ref = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  openRef.current = open;
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');
  const shown = children === undefined ? clipText(text, MAX_INLINE_CHARS) : null;
  const full = tipText ?? text;
  const hasMore = tipText !== undefined && tipText !== text;
  const truncated = Boolean(full) && ((shown?.clipped ?? false) || overflow || hasMore);
  const maxLines = Math.max(1, Math.floor(lines));

  const measure = useCallback(() => {
    const element = ref.current;
    if (element) setOverflow(isOverflowing(element, maxLines));
  }, [maxLines]);

  // Measure after every render that can change the content, then follow the cell's size.
  useLayoutEffect(measure, [measure, text, children]);
  useEffect(() => {
    const element = ref.current;
    return element ? observeSize(element, measure) : undefined;
  }, [measure]);

  // Inside a button or link the host control owns the focus: its keyboard focus opens the popup.
  useEffect(() => {
    if (focusable) return undefined;
    const host = ref.current?.closest<HTMLElement>('button, a[href], [role="button"]');
    if (!host) return undefined;
    const show = () => {
      if (host.matches(':focus-visible')) setOpen(true);
    };
    const hide = () => setOpen(false);
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !openRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    host.addEventListener('focus', show);
    host.addEventListener('blur', hide);
    host.addEventListener('keydown', escape);
    return () => {
      host.removeEventListener('focus', show);
      host.removeEventListener('blur', hide);
      host.removeEventListener('keydown', escape);
    };
  }, [focusable]);

  useEffect(() => {
    if (copy === 'idle') return undefined;
    const timer = window.setTimeout(() => setCopy('idle'), 1600);
    return () => window.clearTimeout(timer);
  }, [copy]);

  const doCopy = useCallback(async () => {
    setCopy((await copyToClipboard(full)) ? 'done' : 'failed');
  }, [full]);

  const onKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    if (!truncated) return;
    if (event.key === 'Escape' && open) {
      // The popup is ours: closing it must not also leave Focus mode or close a dialog.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (
      copyable &&
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === 'c' &&
      (window.getSelection()?.toString() ?? '') === ''
    ) {
      event.preventDefault();
      void doCopy();
    }
  };

  const tip = clipText(full, MAX_TIP_CHARS);
  const inlineClass = ['dwp-trunc', className].filter(Boolean).join(' ');
  const cell = (
    <span
      ref={ref}
      className={inlineClass}
      data-truncated={truncated ? 'true' : undefined}
      data-lines={maxLines > 1 ? maxLines : undefined}
      data-mono={mono ? 'true' : undefined}
      data-secondary={secondary ? 'true' : undefined}
      tabIndex={truncated && focusable ? 0 : undefined}
      onKeyDown={onKeyDown}
      style={{ WebkitLineClamp: maxLines, lineClamp: maxLines }}
    >
      {children ?? shown?.text}
    </span>
  );
  if (!full) return cell;

  const popup = (
    <div className="dwp-trunc-tip-body">
      <div className="dwp-trunc-tip-text" data-mono={mono ? 'true' : undefined}>
        {tip.text}
        {tip.clipped ? '…' : ''}
      </div>
      {tip.clipped ? (
        <div className="dwp-trunc-tip-note">
          {t('trunc.clipped', { shown: tip.text.length, total: tip.total })}
        </div>
      ) : null}
      {copyable ? (
        <div className="dwp-trunc-tip-actions">
          <Button
            size="small"
            type="text"
            icon={copy === 'done' ? <CheckOutlined aria-hidden="true" /> : <CopyOutlined />}
            aria-label={t('trunc.copyAria')}
            onClick={() => void doCopy()}
          >
            {copy === 'done'
              ? t('trunc.copied')
              : copy === 'failed'
                ? t('trunc.copyFailed')
                : t('trunc.copy')}
          </Button>
          {focusable ? <span className="dwp-trunc-tip-hint">{t('trunc.hint')}</span> : null}
        </div>
      ) : null}
    </div>
  );

  return (
    <Tooltip
      title={popup}
      open={open && truncated}
      onOpenChange={setOpen}
      trigger={['hover', 'focus']}
      mouseEnterDelay={0.2}
      mouseLeaveDelay={0.15}
      placement="topLeft"
      classNames={{ root: 'dwp-trunc-tip' }}
      destroyOnHidden
    >
      {cell}
    </Tooltip>
  );
}
