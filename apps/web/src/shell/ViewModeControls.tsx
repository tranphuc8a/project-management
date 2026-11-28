import './view-mode.css';
import { CloseOutlined, ExpandOutlined, FullscreenOutlined } from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import { KeyHint } from '../design-system';
import { useT } from '../i18n';
import { VIEW_SHORTCUT_KEYS } from './view-mode';
import type { ViewModeApi } from './useViewMode';

const keysText = (keys: string[]) => keys.join('+');

/** Focus and fullscreen buttons for the right end of the PageBar. */
export function ViewModeButtons({ view }: { view: ViewModeApi }) {
  const { t } = useT();
  return (
    <span className="dwp-view-buttons" role="group" aria-label={t('view.group.aria')}>
      <Tooltip title={t('view.focus.tooltip', { keys: keysText(VIEW_SHORTCUT_KEYS.focus) })}>
        <Button
          type="text"
          className="dwp-icon-button"
          data-view-toggle="focus"
          aria-label={t('view.focus.aria')}
          aria-keyshortcuts="Control+Shift+F"
          aria-pressed={view.mode === 'focus'}
          icon={<ExpandOutlined aria-hidden="true" />}
          onClick={view.toggleFocus}
        />
      </Tooltip>
      {view.fullscreenAvailable ? (
        <Tooltip
          title={t('view.fullscreen.tooltip', { keys: keysText(VIEW_SHORTCUT_KEYS.fullscreen) })}
        >
          <Button
            type="text"
            className="dwp-icon-button"
            data-view-toggle="fullscreen"
            aria-label={t('view.fullscreen.aria')}
            aria-keyshortcuts="Control+Shift+Enter"
            aria-pressed={view.mode === 'fullscreen'}
            icon={<FullscreenOutlined aria-hidden="true" />}
            onClick={view.toggleFullscreen}
          />
        </Tooltip>
      ) : null}
    </span>
  );
}

/**
 * The way out of Focus and fullscreen that is always on screen (the PageBar is hidden): a small
 * floating button, top right. Esc and the chord leave too, except where Esc belongs to the
 * terminal, a field or an open dialog.
 */
export function FocusExitPill({ view }: { view: ViewModeApi }) {
  const { t } = useT();
  if (!view.chromeHidden) return null;
  const fullscreen = view.mode === 'fullscreen';
  const label = fullscreen ? t('view.exit.fullscreen') : t('view.exit.focus');
  const keys = fullscreen ? VIEW_SHORTCUT_KEYS.fullscreen : VIEW_SHORTCUT_KEYS.focus;
  return (
    <Tooltip
      title={t('view.exit.tooltip', {
        label,
        keys: keysText(keys),
        esc: t('view.exit.esc'),
      })}
      placement="bottomRight"
    >
      <button type="button" className="dwp-view-pill" data-view-control="exit" onClick={view.exit}>
        <CloseOutlined aria-hidden="true" />
        <span className="dwp-view-pill-label">{label}</span>
        <KeyHint keys={keys} className="dwp-view-pill-keys" />
      </button>
    </Tooltip>
  );
}

/** Polite live region: "Focus mode on. Press Ctrl+Shift+F to leave." (outside the hidden chrome). */
export function ViewModeAnnouncer({ view }: { view: ViewModeApi }) {
  return (
    <div className="dwp-visually-hidden" role="status" aria-live="polite" data-view-announcer>
      {view.announcement}
    </div>
  );
}
