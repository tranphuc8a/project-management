import { describe, expect, it } from 'vitest';
import { findFirstError, type OutputLine } from '../../src/notifications/first-error';

const line = (seq: number, stream: OutputLine['stream'], text: string): OutputLine => ({
  seq,
  stream,
  text,
});

describe('findFirstError', () => {
  it('returns null when there is no output or nothing looks like an error', () => {
    expect(findFirstError('e1', [])).toBeNull();
    expect(
      findFirstError('e1', [line(1, 'stdout', 'all good'), line(2, 'stdout', '0 errors')]),
    ).toBeNull();
    expect(findFirstError('e1', [line(1, 'stderr', '   \n')])).toBeNull();
  });

  it('prefers the first stderr line that names an error over earlier warnings', () => {
    const found = findFirstError('e1', [
      line(1, 'stdout', 'compiling...'),
      line(2, 'stderr', 'warning: unused variable'),
      line(3, 'stderr', 'Error: cannot find module x'),
      line(4, 'stderr', 'Error: later one'),
    ]);
    expect(found).toEqual({
      executionId: 'e1',
      seq: 3,
      stream: 'stderr',
      text: 'Error: cannot find module x',
    });
  });

  it('falls back to the first plain stderr line', () => {
    expect(
      findFirstError('e1', [
        line(1, 'stdout', 'start'),
        line(2, 'stderr', 'something odd happened'),
        line(3, 'stderr', 'more'),
      ]),
    ).toMatchObject({ seq: 2, stream: 'stderr' });
  });

  it('takes an error report printed on stdout when it comes first', () => {
    expect(
      findFirstError('e1', [
        line(1, 'stdout', 'step 1'),
        line(2, 'stdout', 'ERROR in ./src/index.ts'),
        line(3, 'stderr', 'npm failed'),
      ]),
    ).toMatchObject({ seq: 2, stream: 'stdout' });
  });

  it('ignores ANSI colour codes when matching and returns the original text', () => {
    const colored = '\u001b[31mError:\u001b[0m boom';
    expect(findFirstError('e1', [line(5, 'stderr', colored)])).toMatchObject({
      seq: 5,
      text: colored,
    });
  });

  it('reports the single error line of a chunk that merged several writes', () => {
    const found = findFirstError('e1', [
      line(
        4,
        'stderr',
        'warning: deprecated option\nError: database refused\nat connect (db.js:1)\n',
      ),
    ]);
    expect(found).toEqual({
      executionId: 'e1',
      seq: 4,
      stream: 'stderr',
      text: 'Error: database refused',
    });
  });
});
