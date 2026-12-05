import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_OUTPUT_PREFS,
  OUTPUT_PREFS_KEY,
  parseOutputPrefs,
  readClearedAt,
  writeClearedAt,
} from '../../src/screens/executions/output-prefs';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('parseOutputPrefs', () => {
  it('defaults to the Text view with wrapping and tinting on', () => {
    expect(DEFAULT_OUTPUT_PREFS).toEqual({ mode: 'text', wrap: true, tintStderr: true });
    expect(parseOutputPrefs(null)).toEqual(DEFAULT_OUTPUT_PREFS);
    expect(OUTPUT_PREFS_KEY).toBe('dwp.exec.output.v1');
  });

  it('reads valid choices and ignores nonsense', () => {
    expect(parseOutputPrefs('{"mode":"terminal","wrap":false,"tintStderr":false}')).toEqual({
      mode: 'terminal',
      wrap: false,
      tintStderr: false,
    });
    expect(parseOutputPrefs('{"mode":"pty","wrap":"no"}')).toEqual(DEFAULT_OUTPUT_PREFS);
    expect(parseOutputPrefs('not json')).toEqual(DEFAULT_OUTPUT_PREFS);
    expect(parseOutputPrefs('null')).toEqual(DEFAULT_OUTPUT_PREFS);
    expect(parseOutputPrefs('7')).toEqual(DEFAULT_OUTPUT_PREFS);
  });
});

describe('clear cut-off', () => {
  it('is kept per execution for the tab session and can be removed', () => {
    expect(readClearedAt('e1')).toBe(0);
    writeClearedAt('e1', 42);
    expect(readClearedAt('e1')).toBe(42);
    expect(readClearedAt('e2')).toBe(0);
    writeClearedAt('e1', 0);
    expect(readClearedAt('e1')).toBe(0);
  });

  it('ignores a missing execution and a corrupted value', () => {
    writeClearedAt(undefined, 5);
    expect(readClearedAt(undefined)).toBe(0);
    sessionStorage.setItem('dwp.exec.cleared.v1:e3', 'abc');
    expect(readClearedAt('e3')).toBe(0);
    sessionStorage.setItem('dwp.exec.cleared.v1:e3', '-4');
    expect(readClearedAt('e3')).toBe(0);
  });
});
