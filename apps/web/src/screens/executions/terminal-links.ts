import { findLinks } from './output-links';

// Links inside the xterm buffer. The buffer is read through a tiny interface so this stays testable
// without a browser; every URL still goes through `parseSafeUrl` (via `findLinks`).

export type CellLike = { getChars(): string; getWidth(): number };
export type BufferLineLike = {
  isWrapped: boolean;
  length: number;
  getCell(x: number): CellLike | undefined;
};
export type BufferLike = { getLine(y: number): BufferLineLike | undefined };

export type TerminalLink = {
  href: string;
  text: string;
  /** 1-based buffer coordinates, `end` inclusive (the shape xterm's `ILink.range` uses). */
  start: { x: number; y: number };
  end: { x: number; y: number };
};

/** Longest logical line (wrapped rows joined) that is searched for links. */
const MAX_LOGICAL_CHARS = 4000;

/** Links of the logical line (rows joined by wrapping) that contains buffer row `y` (1-based). */
export function terminalLinks(buffer: BufferLike, y: number): TerminalLink[] {
  let first = y - 1;
  while (first > 0 && buffer.getLine(first)?.isWrapped) first -= 1;
  let text = '';
  const cells: Array<{ x: number; y: number }> = [];
  let row = first;
  for (;;) {
    const line = buffer.getLine(row);
    if (!line) break;
    for (let x = 0; x < line.length && text.length < MAX_LOGICAL_CHARS; x += 1) {
      const cell = line.getCell(x);
      // The second half of a wide character has no text of its own.
      if (!cell || cell.getWidth() === 0) continue;
      const chars = cell.getChars() || ' ';
      for (const char of chars) {
        text += char;
        cells.push({ x: x + 1, y: row + 1 });
      }
    }
    if (text.length >= MAX_LOGICAL_CHARS || !buffer.getLine(row + 1)?.isWrapped) break;
    row += 1;
  }
  const links: TerminalLink[] = [];
  for (const span of findLinks(text)) {
    const start = cells[span.start];
    const end = cells[span.end - 1];
    if (!start || !end || start.y > y || end.y < y) continue;
    links.push({ href: span.url.href, text: text.slice(span.start, span.end), start, end });
  }
  return links;
}
