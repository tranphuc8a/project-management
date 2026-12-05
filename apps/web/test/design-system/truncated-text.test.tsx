import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_INLINE_CHARS, MAX_TIP_CHARS, TruncatedText, clipText } from '../../src/design-system';
import { isOverflowing } from '../../src/design-system/truncate-model';
import { cleanup, keydown, mount } from './render-helpers';

describe('clipText', () => {
  it('keeps a short text and cuts a long one', () => {
    expect(clipText('abc', 10)).toEqual({ text: 'abc', clipped: false, total: 3 });
    expect(clipText('abcdef', 4)).toEqual({ text: 'abcd', clipped: true, total: 6 });
  });

  it('does not leave half of a surrogate pair at the cut', () => {
    const text = `ab${'😀'}cd`;
    const cut = clipText(text, 3);
    expect(cut.clipped).toBe(true);
    expect(cut.text).toBe('ab');
  });

  it('handles a command of a million characters without trouble', () => {
    const cut = clipText('x'.repeat(1_000_000), MAX_INLINE_CHARS);
    expect(cut.text).toHaveLength(MAX_INLINE_CHARS);
    expect(cut.total).toBe(1_000_000);
  });
});

describe('isOverflowing', () => {
  it('compares widths for one line and heights for clamped lines', () => {
    const box = { scrollWidth: 300, clientWidth: 100, scrollHeight: 40, clientHeight: 40 };
    expect(isOverflowing(box, 1)).toBe(true);
    expect(isOverflowing(box, 2)).toBe(false);
    expect(isOverflowing({ ...box, scrollHeight: 80 }, 2)).toBe(true);
    expect(isOverflowing({ ...box, scrollWidth: 100 }, 1)).toBe(false);
  });
});

/** jsdom lays nothing out: the "cell is 100px wide" measurement is faked on the prototype. */
function fakeLayout(sizes: { scrollWidth: number; clientWidth: number }) {
  const restore: Array<() => void> = [];
  for (const [name, value] of Object.entries({ ...sizes, scrollHeight: 20, clientHeight: 20 })) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
    restore.push(() => Reflect.deleteProperty(HTMLElement.prototype, name));
  }
  return () => restore.forEach((fn) => fn());
}

const FULL = '/usr/share/code/code --type=renderer '.repeat(80);
const tipText = () => document.body.querySelector('.dwp-trunc-tip-text');

/** antd's popup watches its size; jsdom has no ResizeObserver. */
class StubResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', StubResizeObserver);

describe('TruncatedText', () => {
  let restoreLayout = () => undefined as void;
  beforeEach(() => {
    restoreLayout = fakeLayout({ scrollWidth: 2000, clientWidth: 100 });
  });
  afterEach(() => {
    cleanup();
    restoreLayout();
    vi.restoreAllMocks();
  });

  it('draws a text that fits as plain text: not focusable, no popup', () => {
    restoreLayout();
    restoreLayout = fakeLayout({ scrollWidth: 100, clientWidth: 100 });
    const { container } = mount(<TruncatedText text="node server.js" />);
    const cell = container.querySelector<HTMLElement>('.dwp-trunc');
    expect(cell?.textContent).toBe('node server.js');
    expect(cell?.hasAttribute('tabindex')).toBe(false);
    expect(cell?.dataset.truncated).toBeUndefined();
  });

  it('makes a cut text focusable and shows all of it on focus', () => {
    const { container } = mount(<TruncatedText text={FULL} mono />);
    const cell = container.querySelector<HTMLElement>('.dwp-trunc');
    expect(cell?.dataset.truncated).toBe('true');
    expect(cell?.tabIndex).toBe(0);
    expect(tipText()).toBeNull();
    act(() => cell?.focus());
    expect(tipText()?.textContent).toBe(FULL);
    // The popup is bounded by CSS (max-height + scroll), not by cutting the text.
    expect(document.body.querySelector('.dwp-trunc-tip')).not.toBeNull();
  });

  it('Esc closes the popup and is consumed so Focus mode does not also exit', () => {
    const { container } = mount(<TruncatedText text={FULL} />);
    const cell = container.querySelector<HTMLElement>('.dwp-trunc') as HTMLElement;
    act(() => cell.focus());
    expect(tipText()).not.toBeNull();
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => {
      cell.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it('Ctrl+C on the focused cell copies the whole text', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { container } = mount(<TruncatedText text={FULL} />);
    const cell = container.querySelector<HTMLElement>('.dwp-trunc') as HTMLElement;
    await act(async () => {
      keydown(cell, 'c', { ctrlKey: true });
    });
    expect(writeText).toHaveBeenCalledWith(FULL);
  });

  it('bounds the inline DOM for a huge text and says so in the popup', () => {
    restoreLayout();
    restoreLayout = fakeLayout({ scrollWidth: 100, clientWidth: 100 });
    const huge = 'x'.repeat(MAX_TIP_CHARS + 5000);
    const { container } = mount(<TruncatedText text={huge} />);
    const cell = container.querySelector<HTMLElement>('.dwp-trunc') as HTMLElement;
    expect(cell.textContent).toHaveLength(MAX_INLINE_CHARS);
    // Cut by the cap even though the (faked) box says it fits.
    expect(cell.dataset.truncated).toBe('true');
    act(() => cell.focus());
    expect(tipText()?.textContent).toHaveLength(MAX_TIP_CHARS + 1);
    expect(document.body.querySelector('.dwp-trunc-tip-note')?.textContent).toContain(
      String(MAX_TIP_CHARS),
    );
  });

  it('clamps to several lines and measures the height', () => {
    restoreLayout();
    restoreLayout = fakeLayout({ scrollWidth: 100, clientWidth: 100 });
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => 90,
    });
    const { container } = mount(<TruncatedText text={FULL} lines={3} />);
    const cell = container.querySelector<HTMLElement>('.dwp-trunc') as HTMLElement;
    expect(cell.dataset.lines).toBe('3');
    expect(cell.getAttribute('style') ?? '').toContain('3');
    expect(cell.dataset.truncated).toBe('true');
  });

  it('draws children inline and keeps `text` for the popup', () => {
    const { container } = mount(
      <TruncatedText text={FULL}>
        <a href="#x">link</a>
      </TruncatedText>,
    );
    expect(container.querySelector('.dwp-trunc a')?.textContent).toBe('link');
    const cell = container.querySelector<HTMLElement>('.dwp-trunc') as HTMLElement;
    act(() => cell.focus());
    expect(tipText()?.textContent).toBe(FULL);
  });

  it('an empty text renders an empty cell without a popup', () => {
    const { container } = mount(<TruncatedText text="" />);
    expect(container.querySelector('.dwp-trunc')?.textContent).toBe('');
    expect(container.querySelector('[tabindex]')).toBeNull();
  });
});
