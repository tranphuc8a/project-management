import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VIEW_PREFS,
  INITIAL_VIEW_STATE,
  VIEW_PREFS_KEY,
  chromeHidden,
  escapeLeavesFocus,
  fullscreenSupported,
  initialFocusFor,
  matchViewShortcut,
  parseViewPrefs,
  readViewPrefs,
  remembersFocus,
  viewModeOf,
  viewReducer,
  withFocusChoice,
  writeViewPrefs,
  type ViewAction,
  type ViewState,
} from '../../src/shell/view-mode';

const run = (actions: ViewAction[], from: ViewState = INITIAL_VIEW_STATE) =>
  actions.reduce(viewReducer, from);

describe('view state machine', () => {
  it('starts normal and toggles Focus on and off', () => {
    expect(viewModeOf(INITIAL_VIEW_STATE)).toBe('normal');
    const on = run([{ type: 'toggleFocus' }]);
    expect(viewModeOf(on)).toBe('focus');
    expect(chromeHidden(on)).toBe(true);
    expect(viewModeOf(run([{ type: 'toggleFocus' }], on))).toBe('normal');
  });

  it('fullscreen is Focus plus the browser; leaving it restores the Focus it started from', () => {
    const fromNormal = run([{ type: 'fullscreen', active: true }]);
    expect(viewModeOf(fromNormal)).toBe('fullscreen');
    expect(fromNormal.focus).toBe(true);
    const back = run([{ type: 'fullscreen', active: false }], fromNormal);
    expect(viewModeOf(back)).toBe('normal');

    const fromFocus = run([
      { type: 'focus', on: true },
      { type: 'fullscreen', active: true },
    ]);
    const backToFocus = run([{ type: 'fullscreen', active: false }], fromFocus);
    expect(viewModeOf(backToFocus)).toBe('focus');
  });

  it('the Focus chord inside fullscreen leaves both once the browser reports it', () => {
    const inFull = run([
      { type: 'focus', on: true },
      { type: 'fullscreen', active: true },
    ]);
    const asked = run([{ type: 'toggleFocus' }], inFull);
    expect(viewModeOf(asked)).toBe('fullscreen');
    expect(viewModeOf(run([{ type: 'fullscreen', active: false }], asked))).toBe('normal');
  });

  it('exitAll drops Focus even if it was on before fullscreen', () => {
    const inFull = run([
      { type: 'focus', on: true },
      { type: 'fullscreen', active: true },
    ]);
    const out = run([{ type: 'exitAll' }, { type: 'fullscreen', active: false }], inFull);
    expect(viewModeOf(out)).toBe('normal');
  });

  it('a fullscreenchange that changes nothing returns the same state', () => {
    expect(viewReducer(INITIAL_VIEW_STATE, { type: 'fullscreen', active: false })).toBe(
      INITIAL_VIEW_STATE,
    );
    const focus = run([{ type: 'focus', on: true }]);
    expect(viewReducer(focus, { type: 'focus', on: true })).toBe(focus);
  });

  it('a new screen restarts Focus from what it remembers; fullscreen survives the change', () => {
    const focus = run([{ type: 'focus', on: true }]);
    expect(viewModeOf(run([{ type: 'route', restoreFocus: false }], focus))).toBe('normal');
    expect(viewModeOf(run([{ type: 'route', restoreFocus: true }]))).toBe('focus');

    const inFull = run([
      { type: 'focus', on: true },
      { type: 'fullscreen', active: true },
    ]);
    const moved = run([{ type: 'route', restoreFocus: false }], inFull);
    expect(viewModeOf(moved)).toBe('fullscreen');
    expect(viewModeOf(run([{ type: 'fullscreen', active: false }], moved))).toBe('normal');
  });
});

describe('screens that remember Focus', () => {
  it('only Terminals and Repositories remember it', () => {
    expect(remembersFocus('terminals')).toBe(true);
    expect(remembersFocus('repositories')).toBe(true);
    for (const key of ['overview', 'projects', 'files', 'settings', 'executions']) {
      expect(remembersFocus(key)).toBe(false);
    }
  });

  it('restores Focus only on those screens, and only when it was left on', () => {
    const prefs = { focus: { terminals: true, repositories: false, projects: true } };
    expect(initialFocusFor('terminals', prefs)).toBe(true);
    expect(initialFocusFor('repositories', prefs)).toBe(false);
    expect(initialFocusFor('projects', prefs)).toBe(false);
    expect(initialFocusFor('terminals', DEFAULT_VIEW_PREFS)).toBe(false);
  });

  it('never writes the choice of a screen that does not remember it', () => {
    expect(withFocusChoice(DEFAULT_VIEW_PREFS, 'projects', true)).toBe(DEFAULT_VIEW_PREFS);
    expect(withFocusChoice(DEFAULT_VIEW_PREFS, 'terminals', true)).toEqual({
      focus: { terminals: true },
    });
  });

  it('parses stored prefs tolerantly', () => {
    expect(parseViewPrefs(undefined)).toBe(DEFAULT_VIEW_PREFS);
    expect(parseViewPrefs('not json')).toBe(DEFAULT_VIEW_PREFS);
    expect(parseViewPrefs('[]')).toBe(DEFAULT_VIEW_PREFS);
    expect(parseViewPrefs('{"focus":3}')).toBe(DEFAULT_VIEW_PREFS);
    expect(parseViewPrefs('{"focus":{"terminals":true,"x":"yes"}}')).toEqual({
      focus: { terminals: true },
    });
  });

  it('survives a storage that is missing or throws', () => {
    expect(readViewPrefs(null)).toBe(DEFAULT_VIEW_PREFS);
    expect(
      readViewPrefs({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toBe(DEFAULT_VIEW_PREFS);
    expect(() =>
      writeViewPrefs(DEFAULT_VIEW_PREFS, {
        setItem: () => {
          throw new Error('quota');
        },
      }),
    ).not.toThrow();
    const store = new Map<string, string>();
    writeViewPrefs({ focus: { terminals: true } }, { setItem: (k, v) => void store.set(k, v) });
    expect(readViewPrefs({ getItem: (k) => store.get(k) ?? null })).toEqual({
      focus: { terminals: true },
    });
    expect(store.has(VIEW_PREFS_KEY)).toBe(true);
  });
});

describe('keyboard', () => {
  const chord = (code: string, extra: Partial<Parameters<typeof matchViewShortcut>[0]> = {}) => ({
    ctrlKey: true,
    shiftKey: true,
    altKey: false,
    metaKey: false,
    code,
    ...extra,
  });

  it('Ctrl+Shift+F is Focus and Ctrl+Shift+Enter is fullscreen', () => {
    expect(matchViewShortcut(chord('KeyF'))).toBe('focus');
    expect(matchViewShortcut(chord('Enter'))).toBe('fullscreen');
    expect(matchViewShortcut(chord('NumpadEnter'))).toBe('fullscreen');
  });

  it('ignores near misses (no Shift, Alt, Cmd, other keys)', () => {
    expect(matchViewShortcut(chord('KeyF', { shiftKey: false }))).toBeNull();
    expect(matchViewShortcut(chord('KeyF', { ctrlKey: false }))).toBeNull();
    expect(matchViewShortcut(chord('KeyF', { altKey: true }))).toBeNull();
    expect(matchViewShortcut(chord('KeyF', { metaKey: true }))).toBeNull();
    expect(matchViewShortcut(chord('KeyM'))).toBeNull();
  });

  const esc = (over: Partial<Parameters<typeof escapeLeavesFocus>[0]> = {}) =>
    escapeLeavesFocus({
      key: 'Escape',
      defaultPrevented: false,
      inEditable: false,
      overlayOpen: false,
      mode: 'focus',
      ...over,
    });

  it('Esc leaves Focus when nothing else wants it', () => {
    expect(esc()).toBe(true);
  });

  it('Esc belongs to xterm/fields, open dialogs and whoever already handled it', () => {
    expect(esc({ inEditable: true })).toBe(false);
    expect(esc({ overlayOpen: true })).toBe(false);
    expect(esc({ defaultPrevented: true })).toBe(false);
  });

  it('Esc does nothing in normal mode, in fullscreen (the browser owns it) or for other keys', () => {
    expect(esc({ mode: 'normal' })).toBe(false);
    expect(esc({ mode: 'fullscreen' })).toBe(false);
    expect(esc({ key: 'Enter' })).toBe(false);
    expect(esc({ repeat: true })).toBe(false);
  });
});

describe('fullscreen support', () => {
  it('needs fullscreenEnabled === true', () => {
    expect(fullscreenSupported({ fullscreenEnabled: true })).toBe(true);
    expect(fullscreenSupported({ fullscreenEnabled: false })).toBe(false);
    expect(fullscreenSupported(undefined)).toBe(false);
  });
});
