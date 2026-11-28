import { useEffect, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/**
 * A scroll area must be reachable with the keyboard (WCAG 2.1.1, axe `scrollable-region-focusable`).
 * When it holds something focusable the arrow keys already work from there; when it holds only
 * text (an empty state, a long description) the area itself becomes a tab stop. The rest of the
 * time it stays `tabindex=-1` so Tab order is the same as before the area was a scroller.
 */
export function useScrollFocusable(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      const needsStop = !element.querySelector(FOCUSABLE);
      const wanted = needsStop ? '0' : '-1';
      if (element.getAttribute('tabindex') !== wanted) element.setAttribute('tabindex', wanted);
    };
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };
    update();
    if (typeof MutationObserver === 'undefined') return undefined;
    const observer = new MutationObserver(schedule);
    observer.observe(element, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'tabindex', 'href'],
    });
    return () => {
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [ref]);
}
