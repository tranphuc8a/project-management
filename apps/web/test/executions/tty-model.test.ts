import { describe, expect, it } from 'vitest';
import {
  canType,
  isWindowsClient,
  lineCount,
  needsPasteConfirm,
  pastePreview,
  TTY_KEYS,
  ttyBanners,
} from '../../src/screens/executions/tty-model';

describe('TTY_KEYS', () => {
  const byId = (id: string) => TTY_KEYS.find((key) => key.id === id)?.data;
  it('sends the bytes a terminal sends', () => {
    expect(byId('ctrlC')).toBe('\x03');
    expect(byId('ctrlD')).toBe('\x04');
    expect(byId('ctrlL')).toBe('\x0c');
    expect(byId('ctrlZ')).toBe('\x1a');
    expect(byId('enter')).toBe('\r');
    expect(byId('tab')).toBe('\t');
    expect(byId('esc')).toBe('\x1b');
    expect(byId('up')).toBe('\x1b[A');
    expect(byId('down')).toBe('\x1b[B');
    expect(byId('right')).toBe('\x1b[C');
    expect(byId('left')).toBe('\x1b[D');
  });
  it('has unique ids', () => {
    expect(new Set(TTY_KEYS.map((key) => key.id)).size).toBe(TTY_KEYS.length);
  });
});

describe('needsPasteConfirm', () => {
  it('lets a short single line through', () => {
    expect(needsPasteConfirm('ls -la')).toBe(false);
    expect(needsPasteConfirm('x'.repeat(1024))).toBe(false);
  });
  it('asks for line breaks of any kind, also a trailing one (it would run the command)', () => {
    expect(needsPasteConfirm('a\nb')).toBe(true);
    expect(needsPasteConfirm('a\r\nb')).toBe(true);
    expect(needsPasteConfirm('a\rb')).toBe(true);
    expect(needsPasteConfirm('rm -rf x\n')).toBe(true);
  });
  it('asks for more than 1 KiB', () => {
    expect(needsPasteConfirm('x'.repeat(1025))).toBe(true);
  });
  it('counts lines and shortens the preview', () => {
    expect(lineCount('')).toBe(0);
    expect(lineCount('a')).toBe(1);
    expect(lineCount('a\r\nb\nc')).toBe(3);
    expect(pastePreview('x'.repeat(10), 4)).toBe('xxxx…');
    expect(pastePreview('abc', 4)).toBe('abc');
  });
});

describe('canType / ttyBanners', () => {
  it('types only into a running tty execution', () => {
    expect(canType({ tty: true, state: 'running' })).toBe(true);
    expect(canType({ tty: true, state: 'queued' })).toBe(false);
    expect(canType({ tty: true, state: 'succeeded' })).toBe(false);
    expect(canType({ tty: false, state: 'running' })).toBe(false);
    expect(canType({ state: 'running' })).toBe(false);
    expect(canType(undefined)).toBe(false);
  });
  it('explains a pipe execution only while it can still be rerun in a terminal context', () => {
    expect(ttyBanners({ info: { state: 'running' } })).toEqual(['pipe']);
    expect(ttyBanners({ info: { tty: false, state: 'succeeded' } })).toEqual([]);
    expect(ttyBanners({ info: undefined })).toEqual([]);
  });
  it('tty: running has no notice, ended says so, INTERRUPTED says it was lost', () => {
    expect(ttyBanners({ info: { tty: true, state: 'running' } })).toEqual([]);
    expect(ttyBanners({ info: { tty: true, state: 'succeeded' } })).toEqual(['ended']);
    expect(ttyBanners({ info: { tty: true, state: 'failed', signal: 'SIGTERM' } })).toEqual([
      'ended',
    ]);
    expect(ttyBanners({ info: { tty: true, state: 'failed', signal: 'INTERRUPTED' } })).toEqual([
      'lost',
    ]);
  });
  it('adds the experimental Windows notice to tty runs only', () => {
    expect(ttyBanners({ info: { tty: true, state: 'running' }, windows: true })).toEqual([
      'windows',
    ]);
    expect(ttyBanners({ info: { tty: false, state: 'succeeded' }, windows: true })).toEqual([]);
    expect(isWindowsClient('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(true);
    expect(isWindowsClient('Mozilla/5.0 (X11; Linux x86_64)')).toBe(false);
    expect(isWindowsClient(undefined)).toBe(false);
  });
});
