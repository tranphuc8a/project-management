import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useViewMode, type ViewModeApi } from '../../src/shell/useViewMode';
import { VIEW_PREFS_KEY } from '../../src/shell/view-mode';
import { cleanup, mount } from '../design-system/render-helpers';

let latest: ViewModeApi;
function Probe({ screen }: { screen: string }) {
  latest = useViewMode(screen);
  return (
    <div>
      <output data-mode={latest.mode} />
      <button id="origin" type="button">
        origin
      </button>
    </div>
  );
}

function key(init: KeyboardEventInit & { target?: Element }) {
  const { target, ...rest } = init;
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...rest });
  act(() => {
    (target ?? document.body).dispatchEvent(event);
  });
  return event;
}
const focusChord = () => key({ ctrlKey: true, shiftKey: true, code: 'KeyF', key: 'F' });
const fullscreenChord = () => key({ ctrlKey: true, shiftKey: true, code: 'Enter', key: 'Enter' });

/** A browser with a working Fullscreen API (jsdom has none). */
function fakeFullscreen(options: { reject?: boolean } = {}) {
  let element: Element | null = null;
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => element,
  });
  const request = vi.fn(async function (this: Element) {
    if (options.reject) throw new TypeError('denied');
    element = document.documentElement;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  const exit = vi.fn(async () => {
    element = null;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  document.documentElement.requestFullscreen = request as never;
  document.exitFullscreen = exit as never;
  return { request, exit };
}

function removeFakeFullscreen() {
  for (const name of ['fullscreenEnabled', 'fullscreenElement']) {
    Reflect.deleteProperty(document, name);
  }
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  Reflect.deleteProperty(document, 'exitFullscreen');
}

const mode = () => latest.mode;

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  removeFakeFullscreen();
});

describe('useViewMode', () => {
  it('the chord toggles Focus', () => {
    mount(<Probe screen="projects" />);
    expect(mode()).toBe('normal');
    const event = focusChord();
    expect(event.defaultPrevented).toBe(true);
    expect(mode()).toBe('focus');
    expect(latest.chromeHidden).toBe(true);
    focusChord();
    expect(mode()).toBe('normal');
  });

  it('Terminals remembers Focus across a reload; Projects does not', () => {
    const terminals = mount(<Probe screen="terminals" />);
    focusChord();
    expect(JSON.parse(window.localStorage.getItem(VIEW_PREFS_KEY) ?? '{}')).toEqual({
      focus: { terminals: true },
    });
    terminals.unmount();
    mount(<Probe screen="terminals" />);
    expect(mode()).toBe('focus');
    cleanup();

    mount(<Probe screen="projects" />);
    focusChord();
    expect(mode()).toBe('focus');
    cleanup();
    mount(<Probe screen="projects" />);
    expect(mode()).toBe('normal');
  });

  it('moving between screens restarts Focus from what each screen remembers', () => {
    window.localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify({ focus: { terminals: true } }));
    const view = mount(<Probe screen="terminals" />);
    expect(mode()).toBe('focus');
    act(() => view.root.render(<Probe screen="projects" />));
    expect(mode()).toBe('normal');
    act(() => view.root.render(<Probe screen="terminals" />));
    expect(mode()).toBe('focus');
  });

  it('turning Focus off on Terminals is remembered too', () => {
    window.localStorage.setItem(VIEW_PREFS_KEY, JSON.stringify({ focus: { terminals: true } }));
    mount(<Probe screen="terminals" />);
    key({ key: 'Escape', code: 'Escape' });
    expect(mode()).toBe('normal');
    cleanup();
    mount(<Probe screen="terminals" />);
    expect(mode()).toBe('normal');
  });

  it('Esc leaves Focus from the page but not from an xterm, a field or with a dialog open', () => {
    mount(<Probe screen="projects" />);
    focusChord();

    const xterm = document.createElement('div');
    xterm.className = 'xterm';
    const helper = document.createElement('textarea');
    xterm.appendChild(helper);
    document.body.appendChild(xterm);
    key({ key: 'Escape', code: 'Escape', target: helper });
    expect(mode()).toBe('focus');
    xterm.remove();

    const modal = document.createElement('div');
    modal.className = 'ant-modal-wrap';
    modal.getClientRects = () => [{} as DOMRect] as unknown as DOMRectList;
    document.body.appendChild(modal);
    key({ key: 'Escape', code: 'Escape' });
    expect(mode()).toBe('focus');
    modal.remove();

    // A closed antd modal stays in the DOM with display:none: no rects, no veto.
    const closed = document.createElement('div');
    closed.className = 'ant-modal-wrap';
    document.body.appendChild(closed);
    key({ key: 'Escape', code: 'Escape' });
    expect(mode()).toBe('normal');
    closed.remove();
  });

  it('Esc does nothing in normal mode', () => {
    mount(<Probe screen="projects" />);
    const event = key({ key: 'Escape', code: 'Escape' });
    expect(event.defaultPrevented).toBe(false);
    expect(mode()).toBe('normal');
  });

  it('fullscreen is requested on documentElement and follows fullscreenchange', async () => {
    const { request, exit } = fakeFullscreen();
    mount(<Probe screen="projects" />);
    expect(latest.fullscreenAvailable).toBe(true);
    fullscreenChord();
    await act(async () => undefined);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.contexts[0]).toBe(document.documentElement);
    expect(mode()).toBe('fullscreen');
    expect(latest.chromeHidden).toBe(true);
    expect(latest.announcement).toMatch(/toàn màn hình|fullscreen/i);

    fullscreenChord();
    await act(async () => undefined);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(mode()).toBe('normal');
  });

  it('the browser leaving fullscreen on its own (Esc) returns to the previous mode', async () => {
    fakeFullscreen();
    mount(<Probe screen="projects" />);
    focusChord();
    fullscreenChord();
    await act(async () => undefined);
    expect(mode()).toBe('fullscreen');
    await act(async () => {
      await document.exitFullscreen();
    });
    expect(mode()).toBe('focus');
  });

  it('fullscreen is never remembered', async () => {
    fakeFullscreen();
    mount(<Probe screen="terminals" />);
    fullscreenChord();
    await act(async () => undefined);
    expect(window.localStorage.getItem(VIEW_PREFS_KEY)).toBeNull();
  });

  it('a refused request falls back to Focus and says so', async () => {
    fakeFullscreen({ reject: true });
    mount(<Probe screen="projects" />);
    fullscreenChord();
    await act(async () => undefined);
    expect(mode()).toBe('focus');
    expect(latest.announcement).toMatch(/Focus/);
  });

  it('without a Fullscreen API the chord still gives Focus and the buttons are hidden', () => {
    mount(<Probe screen="projects" />);
    expect(latest.fullscreenAvailable).toBe(false);
    fullscreenChord();
    expect(mode()).toBe('focus');
  });

  it('announces entering and leaving Focus', () => {
    mount(<Probe screen="projects" />);
    expect(latest.announcement).toBe('');
    focusChord();
    expect(latest.announcement).toMatch(/Ctrl\+Shift\+F/);
    focusChord();
    expect(latest.announcement).toMatch(/Focus/);
  });
});
