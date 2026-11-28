import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useT } from '../i18n';
import {
  ESCAPE_OWNER_SELECTOR,
  INITIAL_VIEW_STATE,
  OVERLAY_SELECTOR,
  chromeHidden,
  escapeLeavesFocus,
  fullscreenSupported,
  initialFocusFor,
  matchViewShortcut,
  readViewPrefs,
  viewModeOf,
  viewReducer,
  withFocusChoice,
  writeViewPrefs,
  type ViewMode,
} from './view-mode';

export type ViewModeApi = {
  mode: ViewMode;
  /** The chrome (navigation, bars, bottom panel) is hidden: Focus or fullscreen. */
  chromeHidden: boolean;
  /** false on iOS Safari and in embedded frames: the fullscreen buttons are hidden. */
  fullscreenAvailable: boolean;
  toggleFocus: () => void;
  toggleFullscreen: () => void;
  /** Pill / Esc: leaves whichever mode is on. */
  exit: () => void;
  /** Text for the polite live region; changes with every transition and failure. */
  announcement: string;
};

function isVisible(element: Element): boolean {
  return (
    element instanceof HTMLElement &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== 'hidden'
  );
}

/** An antd popup or an ARIA dialog is on screen (hidden ones stay in the DOM, display:none). */
function overlayOpen(): boolean {
  for (const element of document.querySelectorAll(OVERLAY_SELECTOR)) {
    if (element.closest('[data-view-control]')) continue;
    if (isVisible(element)) return true;
  }
  return false;
}

/** Writes the choice of a screen that remembers Focus; other screens write nothing. */
function rememberFocus(screenKey: string, on: boolean) {
  const prefs = readViewPrefs();
  const next = withFocusChoice(prefs, screenKey, on);
  if (next !== prefs) writeViewPrefs(next);
}

function inEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest(ESCAPE_OWNER_SELECTOR) !== null;
}

/**
 * Focus and Fullscreen for the shell (docs/design/10 §B5). Focus is per screen: only the screens
 * that remember it (Terminals, Repositories) come back in it; every other starts normal.
 * Fullscreen is the browser's Fullscreen API called on `document.documentElement`, so antd's
 * portals (Modal, Dropdown, Drawer) stay inside the fullscreen element; it is never remembered.
 */
export function useViewMode(screenKey: string): ViewModeApi {
  const { t } = useT();
  const [state, dispatch] = useReducer(viewReducer, undefined, () => ({
    ...INITIAL_VIEW_STATE,
    focus: initialFocusFor(screenKey, readViewPrefs()),
  }));
  const [announcement, setAnnouncement] = useState('');
  const fullscreenAvailable = typeof document !== 'undefined' && fullscreenSupported(document);

  const mode = viewModeOf(state);
  const stateRef = useRef(state);
  stateRef.current = state;
  const screenKeyRef = useRef(screenKey);
  screenKeyRef.current = screenKey;
  const tRef = useRef(t);
  tRef.current = t;
  const returnFocus = useRef<HTMLElement | null>(null);
  const pendingNote = useRef<string | null>(null);

  // A different screen starts from what that screen remembers (the first run is the mount).
  const lastScreen = useRef(screenKey);
  useEffect(() => {
    if (lastScreen.current === screenKey) return;
    lastScreen.current = screenKey;
    dispatch({ type: 'route', restoreFocus: initialFocusFor(screenKey, readViewPrefs()) });
  }, [screenKey]);

  // The browser is the source of truth for fullscreen (Esc, F11, another tab…).
  useEffect(() => {
    const sync = () =>
      dispatch({ type: 'fullscreen', active: Boolean(document.fullscreenElement) });
    document.addEventListener('fullscreenchange', sync);
    sync();
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  const rememberFocusOrigin = useCallback(() => {
    if (!chromeHidden(stateRef.current)) {
      returnFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
  }, []);

  const setFocus = useCallback(
    (on: boolean) => {
      rememberFocusOrigin();
      dispatch({ type: 'focus', on });
      rememberFocus(screenKeyRef.current, on);
    },
    [rememberFocusOrigin],
  );

  const leaveFullscreen = useCallback(() => {
    try {
      void document.exitFullscreen?.()?.catch(() => undefined);
    } catch {
      // Already out: `fullscreenchange` has told (or will tell) the state.
    }
  }, []);

  const toggleFocus = useCallback(() => {
    if (stateRef.current.fullscreen) {
      dispatch({ type: 'toggleFocus' });
      rememberFocus(screenKeyRef.current, false);
      leaveFullscreen();
      return;
    }
    setFocus(!stateRef.current.focus);
  }, [leaveFullscreen, setFocus]);

  const toggleFullscreen = useCallback(() => {
    if (stateRef.current.fullscreen) {
      leaveFullscreen();
      return;
    }
    rememberFocusOrigin();
    const fallback = () => {
      // Denied (no user gesture, policy) or unsupported: Focus is the next best thing.
      // The mode-change announcement ("Focus on") would overwrite the reason: say it instead.
      pendingNote.current = tRef.current('view.announce.fullscreenDenied');
      if (!stateRef.current.focus) setFocus(true);
      else setAnnouncement(pendingNote.current);
    };
    if (!fullscreenSupported(document) || !document.documentElement.requestFullscreen) {
      fallback();
      return;
    }
    try {
      void document.documentElement.requestFullscreen().catch(fallback);
    } catch {
      fallback();
    }
  }, [leaveFullscreen, rememberFocusOrigin, setFocus]);

  const exit = useCallback(() => {
    if (stateRef.current.fullscreen) {
      dispatch({ type: 'exitAll' });
      rememberFocus(screenKeyRef.current, false);
      leaveFullscreen();
      return;
    }
    if (stateRef.current.focus) setFocus(false);
  }, [leaveFullscreen, setFocus]);

  // Keyboard: the two chords work everywhere (also in text fields; xterm lets Ctrl+Shift+Enter
  // through and keeps Ctrl+Shift+F for its own search); Esc only leaves Focus when nothing else
  // wants it.
  const toggleFocusRef = useRef(toggleFocus);
  toggleFocusRef.current = toggleFocus;
  const toggleFullscreenRef = useRef(toggleFullscreen);
  toggleFullscreenRef.current = toggleFullscreen;
  const exitRef = useRef(exit);
  exitRef.current = exit;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = matchViewShortcut(event);
      if (shortcut) {
        event.preventDefault();
        if (event.repeat) return;
        if (shortcut === 'focus') toggleFocusRef.current();
        else toggleFullscreenRef.current();
        return;
      }
      if (
        escapeLeavesFocus({
          key: event.key,
          defaultPrevented: event.defaultPrevented,
          inEditable: inEditable(event.target),
          overlayOpen: overlayOpen(),
          mode: viewModeOf(stateRef.current),
          repeat: event.repeat,
        })
      ) {
        event.preventDefault();
        exitRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Announce transitions and put keyboard focus somewhere that exists: hiding the chrome removes
  // the focused element, and leaving returns to where the user was.
  const previousMode = useRef<ViewMode>(mode);
  useEffect(() => {
    const before = previousMode.current;
    previousMode.current = mode;
    if (before === mode) return;
    const text = tRef.current;
    if (pendingNote.current) {
      setAnnouncement(pendingNote.current);
      pendingNote.current = null;
    } else if (mode === 'fullscreen') setAnnouncement(text('view.announce.fullscreen'));
    else if (mode === 'focus') {
      setAnnouncement(
        text(before === 'fullscreen' ? 'view.announce.exitFullscreen' : 'view.announce.focus'),
      );
    } else {
      setAnnouncement(
        text(before === 'fullscreen' ? 'view.announce.exitFullscreen' : 'view.announce.exit'),
      );
    }
    const frame = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      const lost = !active || active === document.body || !isVisible(active);
      if (!lost) return;
      if (before === 'normal') {
        document.getElementById('main-content')?.focus({ preventScroll: true });
        return;
      }
      if (mode === 'normal') {
        const target = returnFocus.current;
        if (target?.isConnected && isVisible(target)) target.focus({ preventScroll: true });
        returnFocus.current = null;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mode]);

  return useMemo(
    () => ({
      mode,
      chromeHidden: chromeHidden(state),
      fullscreenAvailable,
      toggleFocus,
      toggleFullscreen,
      exit,
      announcement,
    }),
    [mode, state, fullscreenAvailable, toggleFocus, toggleFullscreen, exit, announcement],
  );
}
