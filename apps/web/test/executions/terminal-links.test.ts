import { describe, expect, it } from 'vitest';
import { terminalLinks, type BufferLike } from '../../src/screens/executions/terminal-links';

/** A buffer of rows `cols` wide; a row flagged `wrapped` continues the previous one. */
function buffer(rows: Array<{ text: string; wrapped?: boolean }>, cols = 20): BufferLike {
  return {
    getLine: (y) => {
      const row = rows[y];
      if (!row) return undefined;
      const chars = [...row.text];
      return {
        isWrapped: row.wrapped === true,
        length: cols,
        getCell: (x) => ({
          getChars: () => chars[x] ?? '',
          getWidth: () => 1,
        }),
      };
    },
  };
}

describe('terminalLinks', () => {
  it('finds a link on one row with 1-based inclusive coordinates', () => {
    const links = terminalLinks(buffer([{ text: 'at http://localhost:3000/' }], 40), 1);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      href: 'http://localhost:3000/',
      text: 'http://localhost:3000/',
      start: { x: 4, y: 1 },
      end: { x: 25, y: 1 },
    });
  });

  it('joins wrapped rows and reports the link on each row it covers', () => {
    const rows = [{ text: 'go http://localhost:' }, { text: '5173/app', wrapped: true }];
    const first = terminalLinks(buffer(rows), 1);
    const second = terminalLinks(buffer(rows), 2);
    expect(first).toHaveLength(1);
    expect(second).toEqual(first);
    expect(first[0]).toMatchObject({
      href: 'http://localhost:5173/app',
      start: { x: 4, y: 1 },
      end: { x: 8, y: 2 },
    });
  });

  it('does not offer a link on a row that the URL does not reach', () => {
    const rows = [{ text: 'http://localhost:3000/ done' }, { text: 'plain row' }];
    expect(terminalLinks(buffer(rows, 40), 2)).toEqual([]);
  });

  it('never links unsafe text', () => {
    const rows = [{ text: 'javascript:alert(1) http://user:pw@localhost/' }];
    expect(terminalLinks(buffer(rows, 60), 1)).toEqual([]);
  });

  it('skips the continuation cell of a wide character', () => {
    const wide: BufferLike = {
      getLine: (y) =>
        y === 0
          ? {
              isWrapped: false,
              length: 6,
              getCell: (x) => ({
                getChars: () => ['日', '', 'h', 't', 't', 'p'][x] ?? '',
                getWidth: () => (x === 1 ? 0 : 1),
              }),
            }
          : undefined,
    };
    expect(terminalLinks(wide, 1)).toEqual([]);
  });
});
