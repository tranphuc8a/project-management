import { describe, expect, it } from 'vitest';
import type { TerminalSessionDto } from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import { translateIn } from '../../src/i18n';
import {
  DEFAULT_SETTINGS,
  argsFromText,
  argsToText,
  describeTerminalError,
  emptyLayout,
  envFromRows,
  envToRows,
  focusPane,
  isTerminalUnavailable,
  moveFocus,
  closeKind,
  needsCloseConfirmation,
  orderSessions,
  paneCount,
  parseLayout,
  parseSettings,
  reconcileLayout,
  removeSession,
  selectSession,
  serializeLayout,
  sessionDot,
  sessionStateLabel,
  setSplit,
  shellReasonText,
  SPLIT_KINDS,
  splitDirectoryInput,
  splitLabel,
  splitShortLabel,
  terminalIdFromPath,
  visiblePanes,
} from '../../src/screens/terminals/terminal-model';

const sess = (id: string, createdAt: number, state: TerminalSessionDto['state'] = 'running') =>
  ({ id, createdAt, state }) as TerminalSessionDto;

describe('layout', () => {
  it('shows the first session on an empty layout after loading', () => {
    const layout = reconcileLayout(emptyLayout(), ['a', 'b']);
    expect(layout.panes).toEqual(['a']);
    expect(layout.order).toEqual(['a', 'b']);
  });

  it('drops sessions the server no longer has and appends new ones to the tabs', () => {
    const saved = {
      order: ['a', 'gone', 'b'],
      split: 'cols' as const,
      panes: ['gone', 'b'],
      focused: 0,
    };
    const layout = reconcileLayout(saved, ['b', 'a', 'c']);
    expect(layout.order).toEqual(['a', 'b', 'c']);
    expect(layout.panes).toEqual([null, 'b']);
  });

  it('selecting a session focuses the pane that shows it, or shows it in the focused pane', () => {
    const base = setSplit(reconcileLayout(emptyLayout(), ['a', 'b']), 'cols');
    expect(base.panes).toEqual(['a', 'b']);
    expect(selectSession(base, 'b').focused).toBe(1);
    const three = reconcileLayout(base, ['a', 'b', 'c']);
    const swapped = selectSession(three, 'c');
    expect(swapped.panes).toEqual(['c', 'b']);
    expect(swapped.order).toContain('c');
  });

  it('splits into 1, 2 or 4 panes, filling new panes with sessions not shown yet', () => {
    expect(paneCount('single')).toBe(1);
    expect(paneCount('cols')).toBe(2);
    expect(paneCount('rows')).toBe(2);
    expect(paneCount('grid')).toBe(4);
    const one = reconcileLayout(emptyLayout(), ['a', 'b', 'c']);
    expect(setSplit(one, 'grid').panes).toEqual(['a', 'b', 'c', null]);
    const grid = { ...setSplit(one, 'grid'), focused: 3 };
    const back = setSplit(grid, 'single');
    expect(back.panes).toEqual(['a']);
    expect(back.focused).toBe(0);
  });

  it('moves pane focus around the panes', () => {
    const grid = setSplit(reconcileLayout(emptyLayout(), ['a', 'b', 'c', 'd']), 'grid');
    expect(moveFocus(grid, 1).focused).toBe(1);
    expect(moveFocus(grid, -1).focused).toBe(3);
    expect(focusPane(grid, 2).focused).toBe(2);
    expect(focusPane(grid, 9)).toBe(grid);
  });

  it('removes a closed session from tabs and panes', () => {
    const layout = removeSession(setSplit(reconcileLayout(emptyLayout(), ['a', 'b']), 'cols'), 'a');
    expect(layout.order).toEqual(['b']);
    expect(layout.panes).toEqual([null, 'b']);
  });

  it('a narrow screen shows only the focused pane', () => {
    const grid = { ...setSplit(reconcileLayout(emptyLayout(), ['a', 'b']), 'cols'), focused: 1 };
    expect(visiblePanes(grid, true)).toEqual([{ index: 1, id: 'b' }]);
    expect(visiblePanes(grid, false)).toHaveLength(2);
  });

  it('serialises and restores the layout', () => {
    const layout = { ...setSplit(reconcileLayout(emptyLayout(), ['a', 'b']), 'rows'), focused: 1 };
    expect(parseLayout(serializeLayout(layout))).toEqual(layout);
  });

  it('treats malformed saved data as an empty layout', () => {
    expect(parseLayout(null)).toEqual(emptyLayout());
    expect(parseLayout('not json')).toEqual(emptyLayout());
    expect(parseLayout('{"v":2}')).toEqual(emptyLayout());
    const fixed = parseLayout(
      '{"v":1,"order":["a",5],"split":"weird","panes":[7,"b","c"],"focused":99}',
    );
    expect(fixed).toEqual({ order: ['a'], split: 'single', panes: [null], focused: 0 });
  });

  it('keeps tab order stable and puts unknown sessions last by creation time', () => {
    const sessions = [sess('c', 3), sess('a', 1), sess('b', 2), sess('d', 4)];
    expect(orderSessions(sessions, ['b', 'a']).map((s) => s.id)).toEqual(['b', 'a', 'c', 'd']);
  });
});

describe('paths and settings', () => {
  it('reads the session id from the path', () => {
    expect(terminalIdFromPath('/terminals')).toBeNull();
    expect(terminalIdFromPath('/terminals/abc')).toBe('abc');
    expect(terminalIdFromPath('/terminals/a%20b/')).toBe('a b');
    expect(terminalIdFromPath('/terminals/a/b')).toBeNull();
  });

  it('clamps and validates stored settings', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{{')).toEqual(DEFAULT_SETTINGS);
    expect(
      parseSettings(
        '{"scrollback":99999,"fontSize":2,"copyOnSelect":true,"screenReaderMode":"yes"}',
      ),
    ).toEqual({ scrollback: 10_000, fontSize: 10, copyOnSelect: true, screenReaderMode: false });
  });

  it('splits a half-typed directory into parent and prefix', () => {
    expect(splitDirectoryInput('')).toEqual({ dir: '', prefix: '' });
    expect(splitDirectoryInput('ap')).toEqual({ dir: '', prefix: 'ap' });
    expect(splitDirectoryInput('apps/we')).toEqual({ dir: 'apps', prefix: 'we' });
    expect(splitDirectoryInput('/apps/web/')).toEqual({ dir: 'apps/web', prefix: '' });
  });

  it('asks for confirmation when closing stops processes or deletes saved output', () => {
    expect(needsCloseConfirmation({ state: 'running' })).toBe(true);
    expect(closeKind({ state: 'running', lastSeq: 0, exitCode: null })).toBe('stop');
    expect(closeKind({ state: 'exited', lastSeq: 5, exitCode: 0 })).toBe('delete-output');
    expect(closeKind({ state: 'exited', lastSeq: 0, exitCode: 1 })).toBe('delete-output');
    expect(closeKind({ state: 'exited', lastSeq: 0, exitCode: null })).toBe('remove');
    // A lost session keeps no output: dismissing it deletes nothing the user could read.
    expect(closeKind({ state: 'lost', lastSeq: 0, exitCode: null })).toBe('remove');
    expect(needsCloseConfirmation({ state: 'lost' })).toBe(false);
    expect(needsCloseConfirmation({ state: 'exited', lastSeq: 3, exitCode: 0 })).toBe(true);
  });
});

describe('profile form helpers', () => {
  it('turns one-argument-per-line text into args and back', () => {
    expect(argsFromText('-l\n\n  -i \r\n--norc')).toEqual(['-l', '-i', '--norc']);
    expect(argsToText(['-l', '-i'])).toBe('-l\n-i');
  });

  it('builds an env object from rows, dropping blank names', () => {
    expect(
      envFromRows([
        { name: 'A', value: '1' },
        { name: ' ', value: 'x' },
        { name: 'A', value: '2' },
      ]),
    ).toEqual({
      A: '2',
    });
    expect(envToRows({ A: '1' })).toEqual([{ name: 'A', value: '1' }]);
  });
});

describe('describeTerminalError', () => {
  const api = (
    status: number,
    code: string,
    errorCode: string,
    extra: Record<string, unknown> = {},
  ) => new ApiClientError(status, code as never, 'server text', { errorCode, ...extra });

  it('explains the session limit with the number', () => {
    const info = describeTerminalError(
      api(409, 'CONFLICT', 'TERMINAL_LIMIT_REACHED', { limit: 16 }),
    );
    expect(info.kind).toBe('limit');
    expect(info.message).toContain('16');
    expect(info.message).toContain('đóng một phiên');
  });

  it('says an unavailable shell is not replaced and gives the reason', () => {
    const info = describeTerminalError(
      api(409, 'CONFLICT', 'TERMINAL_SHELL_UNAVAILABLE', {
        executable: '/bin/zsh',
        reason: 'executable_not_found',
      }),
    );
    expect(info.kind).toBe('shell');
    expect(info.message).toContain('/bin/zsh');
    expect(info.message).toContain('không tìm thấy file thực thi');
    expect(info.message).toContain('không tự đổi sang shell khác');
  });

  it('lists the refused secret-looking variable names', () => {
    const info = describeTerminalError(
      api(422, 'VALIDATION_FAILED', 'TERMINAL_PROFILE_SECRET_ENV', {
        names: ['API_TOKEN', 'DB_PASSWORD'],
      }),
    );
    expect(info.kind).toBe('secret');
    expect(info.names).toEqual(['API_TOKEN', 'DB_PASSWORD']);
    expect(info.message).toContain('API_TOKEN, DB_PASSWORD');
  });

  it('marks a missing PTY library and unsupported platform as unavailable', () => {
    const pty = describeTerminalError(api(503, 'INTERNAL_ERROR', 'TERMINAL_PTY_UNAVAILABLE'));
    const platform = describeTerminalError(
      api(501, 'INTERNAL_ERROR', 'TERMINAL_UNSUPPORTED_PLATFORM'),
    );
    const shutting = describeTerminalError(api(503, 'INTERNAL_ERROR', 'SHUTTING_DOWN'));
    expect(isTerminalUnavailable(pty)).toBe(true);
    expect(isTerminalUnavailable(platform)).toBe(true);
    expect(isTerminalUnavailable(shutting)).toBe(false);
  });

  it('covers cwd, conflict, lost output and unknown errors', () => {
    expect(
      describeTerminalError(api(403, 'PATH_NOT_ALLOWED', 'TERMINAL_CWD_NOT_ALLOWED')).message,
    ).toContain('ngoài project');
    expect(describeTerminalError(api(409, 'CONFLICT', 'TERMINAL_PROFILE_NAME_CONFLICT')).kind).toBe(
      'conflict',
    );
    expect(
      describeTerminalError(api(409, 'CONFLICT', 'TERMINAL_OUTPUT_UNAVAILABLE')).message,
    ).toContain('log');
    const plain = new ApiClientError(500, 'INTERNAL_ERROR', 'Máy chủ lỗi.');
    expect(describeTerminalError(plain)).toMatchObject({
      kind: 'generic',
      message: 'Máy chủ lỗi.',
      code: null,
    });
    expect(describeTerminalError(new Error('boom')).message).toBe('boom');
  });
});

describe('v2 bar and footer model', () => {
  it('gives each session state its own tab dot', () => {
    expect(sessionDot('running')).toBe('live');
    expect(sessionDot('exited')).toBe('idle');
    expect(sessionDot('lost')).toBe('warn');
    expect(sessionDot('closed')).toBe('off');
  });

  it('names every split in full for the menu and short for the closed select', () => {
    expect(splitLabel('cols')).toBe('Chia đôi dọc (2 cột)');
    expect(splitLabel('grid')).toBe('Lưới 2×2 (4 pane)');
    for (const kind of SPLIT_KINDS) {
      expect(splitShortLabel(kind).length).toBeLessThan(splitLabel(kind).length + 1);
      expect(splitShortLabel(kind).length).toBeLessThanOrEqual(6);
    }
  });

  it('keeps the Vietnamese texts and has an English twin for the strings of every state', () => {
    expect(sessionStateLabel('lost')).toBe('Không khôi phục được');
    expect(shellReasonText('not_executable')).toBe('file không có quyền thực thi');
    expect(shellReasonText(null)).toBe('không dùng được');
    expect(shellReasonText('weird')).toBe('weird');
    expect(translateIn('en', 'terminals.sessionState.lost')).toBe('Could not be restored');
    expect(translateIn('en', 'terminals.reason.not_executable')).toBe('the file is not executable');
  });

  it('composes the limit and the shell errors with and without their detail', () => {
    const limit = describeTerminalError(
      new ApiClientError(409, 'CONFLICT', 'x', { errorCode: 'TERMINAL_LIMIT_REACHED', limit: 4 }),
    );
    expect(limit.message).toBe(
      'Đã đạt giới hạn 4 phiên đang chạy cùng lúc. Hãy đóng một phiên rồi thử lại.',
    );
    const anon = describeTerminalError(
      new ApiClientError(409, 'CONFLICT', 'x', { errorCode: 'TERMINAL_LIMIT_REACHED' }),
    );
    expect(anon.message).toBe(
      'Đã đạt giới hạn số phiên đang chạy cùng lúc. Hãy đóng một phiên rồi thử lại.',
    );
    const shell = describeTerminalError(
      new ApiClientError(422, 'VALIDATION_FAILED', 'x', {
        errorCode: 'TERMINAL_SHELL_UNAVAILABLE',
        executable: '/bin/zsh',
        reason: 'executable_not_found',
      }),
    );
    expect(shell.message).toBe(
      'Shell /bin/zsh không chạy được: không tìm thấy file thực thi. Cổng thông tin không tự đổi sang shell khác; hãy chọn profile khác hoặc sửa đường dẫn.',
    );
    const noExecutable = describeTerminalError(
      new ApiClientError(422, 'VALIDATION_FAILED', 'x', {
        errorCode: 'TERMINAL_SHELL_UNAVAILABLE',
        reason: 'not_a_file',
      }),
    );
    expect(noExecutable.message.startsWith('Shell không chạy được: ')).toBe(true);
  });
});
