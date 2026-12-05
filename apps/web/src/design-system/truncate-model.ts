// Pure logic of `TruncatedText` (no React, so it is unit tested without a DOM).

/** The text drawn inline is cut here: CSS shortens it to the cell, this bounds the DOM size. */
export const MAX_INLINE_CHARS = 1024;
/** The popup shows at most this much (a command line can be megabytes); copy always gets it all. */
export const MAX_TIP_CHARS = 20_000;

export type Clipped = { text: string; clipped: boolean; total: number };

/** Cuts `text` to `max` UTF-16 units without splitting a surrogate pair. */
export function clipText(text: string, max: number): Clipped {
  const total = text.length;
  if (total <= max) return { text, clipped: false, total };
  let end = max;
  const code = text.charCodeAt(end - 1);
  // A high surrogate at the cut would leave half of an emoji behind.
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), clipped: true, total };
}

type Measurable = Pick<
  HTMLElement,
  'scrollWidth' | 'clientWidth' | 'scrollHeight' | 'clientHeight'
>;

/** True when the content of a one-line (width) or clamped (height) element does not fit. */
export function isOverflowing(element: Measurable, lines: number): boolean {
  return lines > 1
    ? element.scrollHeight > element.clientHeight
    : element.scrollWidth > element.clientWidth;
}

type Listener = () => void;
const listeners = new WeakMap<Element, Listener>();
let shared: ResizeObserver | null = null;

/**
 * One `ResizeObserver` for every shortened cell of the page (hundreds of observers would each
 * schedule their own callbacks). Returns the function that stops watching.
 */
export function observeSize(element: Element, listener: Listener): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  shared ??= new ResizeObserver((entries) => {
    for (const entry of entries) listeners.get(entry.target)?.();
  });
  listeners.set(element, listener);
  shared.observe(element);
  return () => {
    shared?.unobserve(element);
    listeners.delete(element);
  };
}

/** Writes `text` to the clipboard; resolves false when the browser refuses. */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text);
  }
}

function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
