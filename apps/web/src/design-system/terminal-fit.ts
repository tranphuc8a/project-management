/**
 * When a terminal may be refitted to its host. A host that is hidden (`display:none` through the
 * maximised bottom panel, Focus, a collapsed tab) measures 0x0, and xterm's FitAddon would then
 * size the terminal to its minimum (2 columns, 1 row) and tell the PTY: wrapped lines reflow into
 * rubble and the shell redraws for a 2-column screen. Such a measurement is skipped; the
 * ResizeObserver fires again with the real size when the host comes back.
 */
export const MIN_FIT_WIDTH = 24;
export const MIN_FIT_HEIGHT = 24;

export function isFittable(width: number, height: number): boolean {
  return (
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width >= MIN_FIT_WIDTH &&
    height >= MIN_FIT_HEIGHT
  );
}
