// Pure logic of the Focus and Fullscreen view modes (docs/design/10-layout-redesign.md §B5): the
// state machine, which screens remember Focus, the keyboard chords and when Esc leaves Focus.
// The React hook (`useViewMode.ts`) wires this to the DOM; nothing here touches it, so it is unit
// tested without one.

// --- State machine ----------------------------------------------------------------------------

/**
 * `focus`: the screen's main content only (navigation, top bar, status bar, bottom panel and page
 * bar are hidden by CSS, never unmounted). `fullscreen`: focus plus the browser's Fullscreen API.
 */
export type ViewMode = 'normal' | 'focus' | 'fullscreen';

export type ViewState = {
  focus: boolean;
  /** The document is in browser fullscreen (mirrors `document.fullscreenElement`). */
  fullscreen: boolean;
  /** What Focus was when fullscreen began, so leaving fullscreen puts it back. */
  focusBeforeFullscreen: boolean;
};

export const INITIAL_VIEW_STATE: ViewState = {
  focus: false,
  fullscreen: false,
  focusBeforeFullscreen: false,
};

export type ViewAction =
  | { type: 'focus'; on: boolean }
  | { type: 'toggleFocus' }
  /** Fullscreen and Focus both end (chord or pill pressed while in fullscreen). */
  | { type: 'exitAll' }
  /** `fullscreenchange`: `active` is whether the document is now in fullscreen. */
  | { type: 'fullscreen'; active: boolean }
  /** A different screen: Focus restarts from what that screen remembers. */
  | { type: 'route'; restoreFocus: boolean };

export function viewModeOf(state: ViewState): ViewMode {
  if (state.fullscreen) return 'fullscreen';
  return state.focus ? 'focus' : 'normal';
}

/** True while the chrome (navigation, bars, bottom panel) is hidden. */
export function chromeHidden(state: ViewState): boolean {
  return state.focus || state.fullscreen;
}

export function viewReducer(state: ViewState, action: ViewAction): ViewState {
  switch (action.type) {
    case 'focus':
      if (state.fullscreen) return { ...state, focusBeforeFullscreen: action.on };
      return state.focus === action.on ? state : { ...state, focus: action.on };
    case 'toggleFocus':
      // In fullscreen the chord means "leave": both end once the browser reports it.
      if (state.fullscreen) return { ...state, focusBeforeFullscreen: false };
      return { ...state, focus: !state.focus };
    case 'exitAll':
      return { ...state, focus: false, focusBeforeFullscreen: false };
    case 'fullscreen':
      if (action.active === state.fullscreen) return state;
      // Fullscreen is Focus plus the browser's chrome gone; leaving it restores what Focus was.
      return action.active
        ? { focus: true, fullscreen: true, focusBeforeFullscreen: state.focus }
        : { focus: state.focusBeforeFullscreen, fullscreen: false, focusBeforeFullscreen: false };
    case 'route':
      // The browser keeps its fullscreen across screens; only Focus is per screen.
      return state.fullscreen
        ? { ...state, focusBeforeFullscreen: action.restoreFocus }
        : { ...state, focus: action.restoreFocus };
  }
}

// --- Which screens remember Focus -------------------------------------------------------------

/** Keys (`navigation.tsx`) of the screens that come back in Focus; every other starts normal. */
export const FOCUS_REMEMBERING_SCREENS: readonly string[] = ['terminals', 'repositories'];

export function remembersFocus(screenKey: string): boolean {
  return FOCUS_REMEMBERING_SCREENS.includes(screenKey);
}

export const VIEW_PREFS_KEY = 'dwp.view.v1';

export type ViewPrefs = {
  /** Focus on/off, per screen key. Only the remembering screens are ever written. */
  focus: Record<string, boolean>;
};

export const DEFAULT_VIEW_PREFS: ViewPrefs = { focus: {} };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Tolerant: unreadable or mistyped data falls back to "no screen remembers anything". */
export function parseViewPrefs(raw: string | null | undefined): ViewPrefs {
  if (!raw) return DEFAULT_VIEW_PREFS;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || !isRecord(value.focus)) return DEFAULT_VIEW_PREFS;
    const focus: Record<string, boolean> = {};
    for (const [key, on] of Object.entries(value.focus)) {
      if (typeof on === 'boolean') focus[key] = on;
    }
    return { focus };
  } catch {
    return DEFAULT_VIEW_PREFS;
  }
}

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

function defaultStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** localStorage can be missing, blocked or throw (private windows): Focus still works. */
export function readViewPrefs(storage: ReadableStorage | null = defaultStorage()): ViewPrefs {
  if (!storage) return DEFAULT_VIEW_PREFS;
  try {
    return parseViewPrefs(storage.getItem(VIEW_PREFS_KEY));
  } catch {
    return DEFAULT_VIEW_PREFS;
  }
}

export function writeViewPrefs(
  prefs: ViewPrefs,
  storage: WritableStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(VIEW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Quota or privacy mode: the choice lasts for this page only.
  }
}

/** Whether a screen opens in Focus: only the remembering screens, and only if left that way. */
export function initialFocusFor(screenKey: string, prefs: ViewPrefs): boolean {
  return remembersFocus(screenKey) && prefs.focus[screenKey] === true;
}

/** Records the user's choice for a screen; screens that do not remember Focus are not written. */
export function withFocusChoice(prefs: ViewPrefs, screenKey: string, on: boolean): ViewPrefs {
  if (!remembersFocus(screenKey)) return prefs;
  return { ...prefs, focus: { ...prefs.focus, [screenKey]: on } };
}

// --- Keyboard ---------------------------------------------------------------------------------

export type ViewShortcutId = 'focus' | 'fullscreen';

/** Display form of the chords (KeyHint, tooltips, cheat sheet). */
export const VIEW_SHORTCUT_KEYS: Record<ViewShortcutId, string[]> = {
  focus: ['Ctrl', 'Shift', 'F'],
  fullscreen: ['Ctrl', 'Shift', 'Enter'],
};

type KeyLike = Pick<KeyboardEvent, 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'code'>;

/**
 * `Ctrl+Shift+F` and `Ctrl+Shift+Enter` (physical keys, so other layouts work). Only Ctrl, not
 * Cmd: Cmd+Shift+F is "Always Show Toolbar in Full Screen" in Chrome on macOS.
 */
export function matchViewShortcut(event: KeyLike): ViewShortcutId | null {
  if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return null;
  if (event.code === 'KeyF') return 'focus';
  if (event.code === 'Enter' || event.code === 'NumpadEnter') return 'fullscreen';
  return null;
}

/**
 * Esc belongs to whatever is open or being typed into: an xterm (vim, tmux, the shell), a text
 * field, a dialog, a menu or a dropdown. It leaves Focus only when none of them wants it.
 */
export function escapeLeavesFocus(input: {
  key: string;
  defaultPrevented: boolean;
  /** The focused element is an xterm or an editable control. */
  inEditable: boolean;
  /** A dialog, drawer, menu or dropdown is open. */
  overlayOpen: boolean;
  mode: ViewMode;
  repeat?: boolean;
}): boolean {
  if (input.key !== 'Escape' || input.repeat) return false;
  // Fullscreen: the browser handles Esc and the app follows `fullscreenchange`.
  if (input.mode !== 'focus') return false;
  return !input.defaultPrevented && !input.inEditable && !input.overlayOpen;
}

/** Selector of the controls whose Esc is theirs (see `escapeLeavesFocus`). */
export const ESCAPE_OWNER_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="textbox"], .xterm';

/** Open popups of antd and ARIA dialogs/menus; hidden ones stay in the DOM with display:none. */
export const OVERLAY_SELECTOR = [
  '.ant-modal-wrap',
  '.ant-drawer-content-wrapper',
  '.ant-dropdown',
  '.ant-select-dropdown',
  '.ant-picker-dropdown',
  '.ant-popover',
  '.ant-cascader-dropdown',
  '.ant-tree-select-dropdown',
  '[role="dialog"]',
  '[role="alertdialog"]',
].join(', ');

// --- Fullscreen API ---------------------------------------------------------------------------

/** iOS Safari has no Fullscreen API for pages: the buttons are hidden there, Focus still works. */
export function fullscreenSupported(doc: Pick<Document, 'fullscreenEnabled'> | undefined): boolean {
  return doc?.fullscreenEnabled === true;
}

export type FullscreenFailure = 'unsupported' | 'denied';
