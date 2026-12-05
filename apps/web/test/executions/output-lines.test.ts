import { describe, expect, it } from 'vitest';
import type { OutputEntryDto } from '@dwp/contracts';
import {
  emptyOutput,
  mergeOutput,
  type OutputState,
} from '../../src/screens/executions/output-model';
import {
  detectLevel,
  LineStore,
  linesToText,
  plainText,
  stripAnsi,
} from '../../src/screens/executions/output-lines';

function entry(seq: number, stream: 'stdout' | 'stderr', text: string): OutputEntryDto {
  return { seq, at: '2026-12-05T00:00:00.000Z', stream, text };
}

function state(entries: OutputEntryDto[], bufferLimit?: number): OutputState {
  return mergeOutput(emptyOutput, entries, {
    source: 'rest',
    ...(bufferLimit ? { bufferLimit } : {}),
  }).state;
}

describe('plainText / stripAnsi', () => {
  it('removes colours, cursor moves, titles and hyperlinks', () => {
    expect(stripAnsi('\u001b[31mred\u001b[0m ok')).toBe('red ok');
    expect(plainText('\u001b[1;32mOK\u001b[39m \u001b[2K\u001b[1Gdone')).toBe('OK done');
    expect(plainText('\u001b]0;title\u0007text')).toBe('text');
    expect(plainText('\u001b]8;;http://x.test\u001b\\link\u001b]8;;\u001b\\')).toBe('link');
  });

  it('reads CRLF as a line break and a progress bar as its last state', () => {
    expect(plainText('done\r')).toBe('done');
    expect(plainText('10%\r50%\r100%')).toBe('100%');
    expect(plainText('a\u0007b\u0000c')).toBe('abc');
  });

  it('leaves ordinary text, tabs and unicode alone', () => {
    const text = 'xin chào\t✓ 日本語';
    expect(plainText(text)).toBe(text);
  });
});

describe('detectLevel', () => {
  it('recognises the level named in a line', () => {
    expect(detectLevel('2026 ERROR db down', 'none')).toBe('error');
    expect(detectLevel('error: boom', 'none')).toBe('error');
    expect(detectLevel('src/a.ts(1,1): error TS2322: bad', 'none')).toBe('error');
    expect(detectLevel('npm ERR! code 1', 'none')).toBe('error');
    expect(detectLevel('Traceback (most recent call last):', 'none')).toBe('error');
    expect(detectLevel('WARN deprecated', 'none')).toBe('warn');
    expect(detectLevel('[warning] slow', 'none')).toBe('warn');
    expect(detectLevel('INFO started', 'none')).toBe('info');
    expect(detectLevel('DEBUG cache miss', 'none')).toBe('debug');
  });

  it('does not take every mention of "error" for an error line', () => {
    expect(detectLevel('0 errors, handling errors gracefully', 'none')).toBe('none');
    expect(detectLevel('compiled successfully', 'none')).toBe('none');
  });

  it('lets an indented line (a stack frame) inherit the previous level', () => {
    expect(detectLevel('    at Object.<anonymous> (a.js:1:1)', 'error')).toBe('error');
    expect(detectLevel('...', 'warn')).toBe('warn');
    expect(detectLevel('plain line', 'error')).toBe('none');
  });
});

describe('LineStore', () => {
  it('turns chunks into lines, joining a line split across chunks of one stream', () => {
    const store = new LineStore();
    store.sync(
      state([
        entry(1, 'stdout', 'one\ntw'),
        entry(2, 'stdout', 'o\nthree'),
        entry(3, 'stdout', '\n'),
      ]),
    );
    expect(store.lines.map((line) => line.plain)).toEqual(['one', 'two', 'three']);
    expect(store.lines.map((line) => line.partial)).toEqual([false, false, false]);
    expect(store.lines[1]).toMatchObject({ seq: 1, endSeq: 2 });
  });

  it('keeps an unfinished line visible and extends it in place', () => {
    const store = new LineStore();
    let current = state([entry(1, 'stdout', 'prompt> ')]);
    store.sync(current);
    expect(store.lines).toHaveLength(1);
    expect(store.lines[0]).toMatchObject({ plain: 'prompt> ', partial: true });
    const id = store.lines[0]!.id;
    current = mergeOutput(current, [entry(2, 'stdout', 'yes\n')], { source: 'ws' }).state;
    expect(store.sync(current)).toBe(true);
    expect(store.lines).toHaveLength(1);
    expect(store.lines[0]).toMatchObject({ id, plain: 'prompt> yes', partial: false });
  });

  it('never mixes stdout and stderr in one line', () => {
    const store = new LineStore();
    store.sync(
      state([
        entry(1, 'stdout', 'out-a'),
        entry(2, 'stderr', 'err-a\n'),
        entry(3, 'stdout', '-b\n'),
      ]),
    );
    expect(store.lines.map((line) => [line.stream, line.plain])).toEqual([
      ['stdout', 'out-a-b'],
      ['stderr', 'err-a'],
    ]);
  });

  it('processes only chunks newer than the last one and is idempotent', () => {
    const store = new LineStore();
    const first = state([entry(1, 'stdout', 'a\n'), entry(2, 'stdout', 'b\n')]);
    expect(store.sync(first)).toBe(true);
    const version = store.version;
    expect(store.sync(first)).toBe(false);
    expect(store.version).toBe(version);
    const next = mergeOutput(first, [entry(3, 'stdout', 'c\n')], { source: 'ws' }).state;
    expect(store.sync(next)).toBe(true);
    expect(store.lines.map((line) => line.plain)).toEqual(['a', 'b', 'c']);
  });

  it('forgets lines whose chunks were evicted from the buffer', () => {
    const store = new LineStore();
    const entries = Array.from({ length: 6 }, (_, index) =>
      entry(index + 1, 'stdout', `l${index + 1}\n`),
    );
    store.sync(state(entries, 4));
    expect(store.lines.map((line) => line.plain)).toEqual(['l3', 'l4', 'l5', 'l6']);
  });

  it('starts over when the buffer is replaced or emptied', () => {
    const store = new LineStore();
    store.sync(state([entry(1, 'stdout', 'old\n'), entry(2, 'stdout', 'older\n')]));
    store.sync(state([entry(1, 'stdout', 'new\n')]));
    expect(store.lines.map((line) => line.plain)).toEqual(['new']);
    expect(store.sync(emptyOutput)).toBe(true);
    expect(store.lines).toEqual([]);
    expect(store.sync(emptyOutput)).toBe(false);
  });

  it('strips escapes from `plain` and keeps them in `raw`', () => {
    const store = new LineStore();
    store.sync(state([entry(1, 'stdout', '\u001b[32mok\u001b[0m\r\n')]));
    expect(store.lines[0]).toMatchObject({ plain: 'ok', raw: '\u001b[32mok\u001b[0m\r' });
  });

  it('gives indented stack frames the level of the line before them', () => {
    const store = new LineStore();
    store.sync(
      state([entry(1, 'stderr', 'Error: boom\n    at a (x.js:1:1)\n    at b (x.js:2:2)\nplain\n')]),
    );
    expect(store.lines.map((line) => line.level)).toEqual(['error', 'error', 'error', 'none']);
  });

  it('writes the plain text of lines', () => {
    const store = new LineStore();
    store.sync(state([entry(1, 'stdout', 'a\nb\n')]));
    expect(linesToText(store.lines)).toBe('a\nb\n');
  });

  it('stays fast and bounded for 50 000 lines', () => {
    const store = new LineStore();
    const chunk = Array.from(
      { length: 10 },
      (_, index) => `line ${index} \u001b[32mok\u001b[0m\n`,
    ).join('');
    const entries = Array.from({ length: 5000 }, (_, index) => entry(index + 1, 'stdout', chunk));
    const started = performance.now();
    store.sync(state(entries));
    const elapsed = performance.now() - started;
    expect(store.lines).toHaveLength(50_000);
    expect(elapsed).toBeLessThan(2500);
  });
});
