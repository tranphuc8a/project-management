import { describe, expect, it } from 'vitest';
import type { ProcessDto, StopProcessResultDto } from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import {
  arrangeProcesses,
  canStop,
  canSubmitStop,
  commandLine,
  countByStatus,
  describeStopFailure,
  filterByStatus,
  formatBytes,
  matchesProcessQuery,
  needsAcknowledgement,
  processStatusDescription,
  processStatusLabel,
  PROCESS_STATUSES,
  stopBlockReason,
  stopConsequence,
  stopRequestFor,
  stopSuccessMessage,
} from '../../src/screens/processes/process-model';
import { pidFromSearch } from '../../src/screens/processes/processes-page';

function proc(overrides: Partial<ProcessDto> & { pid: number }): ProcessDto {
  return {
    ppid: 1,
    startTicks: 1000 + overrides.pid,
    startedAt: 1_700_000_000_000,
    name: `proc-${overrides.pid}`,
    command: 'node',
    args: ['server.js'],
    user: 'dev',
    status: 'unmanaged',
    managed: false,
    executionId: null,
    projectId: null,
    actionId: null,
    rootPid: null,
    depth: 0,
    kernelState: 'S',
    cpuTimeMs: 100,
    rssBytes: 2048,
    threads: 1,
    lostReason: null,
    protected: false,
    ...overrides,
  };
}

describe('process status presentation', () => {
  it('labels and explains every status in words', () => {
    for (const status of PROCESS_STATUSES) {
      expect(processStatusLabel(status).length).toBeGreaterThan(0);
      expect(processStatusDescription(status).length).toBeGreaterThan(10);
    }
    expect(processStatusLabel('unmanaged')).toBe('Ngoài portal');
    expect(processStatusDescription('unmanaged')).toContain('Không do portal quản lý');
  });
});

describe('stop decisions', () => {
  it('blocks protected and lost processes with an explanation', () => {
    expect(canStop(proc({ pid: 5 }))).toBe(true);
    expect(canStop(proc({ pid: 1, protected: true }))).toBe(false);
    expect(stopBlockReason(proc({ pid: 1, protected: true }))).toContain('được bảo vệ');
    const lost = proc({ pid: 9, status: 'lost', startTicks: null, ppid: null });
    expect(canStop(lost)).toBe(false);
    expect(stopBlockReason(lost)).toContain('không còn tồn tại');
  });

  it('requires acknowledgement only for processes the portal does not manage', () => {
    expect(needsAcknowledgement(proc({ pid: 2, managed: true, status: 'managed' }))).toBe(false);
    expect(needsAcknowledgement(proc({ pid: 3, managed: true, status: 'orphan' }))).toBe(false);
    expect(needsAcknowledgement(proc({ pid: 4 }))).toBe(true);
    expect(canSubmitStop(proc({ pid: 4 }), false)).toBe(false);
    expect(canSubmitStop(proc({ pid: 4 }), true)).toBe(true);
    expect(canSubmitStop(proc({ pid: 2, managed: true, status: 'managed' }), false)).toBe(true);
  });

  it('always sends the seen startTicks and acknowledged only for unmanaged processes', () => {
    const unmanaged = proc({ pid: 4, startTicks: 777 });
    expect(stopRequestFor(unmanaged, true)).toEqual({
      expectedStartTicks: 777,
      acknowledged: true,
    });
    // Without the acknowledgement the flag is never sent (the server would answer 412).
    expect(stopRequestFor(unmanaged, false)).toEqual({ expectedStartTicks: 777 });
    const managed = proc({ pid: 2, managed: true, status: 'managed', startTicks: 55 });
    expect(stopRequestFor(managed, true)).toEqual({ expectedStartTicks: 55 });
    expect(stopRequestFor(proc({ pid: 6, startTicks: null }), true)).toEqual({
      acknowledged: true,
    });
  });

  it('names the consequence for unmanaged processes', () => {
    expect(stopConsequence(proc({ pid: 4 }))).toContain('không do portal quản lý');
    expect(stopConsequence(proc({ pid: 4 }))).toContain('mất dữ liệu');
    expect(stopConsequence(proc({ pid: 2, managed: true, status: 'managed' }))).toContain(
      'Execution',
    );
  });

  it('describes the stop result', () => {
    const base: StopProcessResultDto = {
      pid: 4,
      status: 'unmanaged',
      outcome: 'stopped',
      method: 'terminate',
      executionId: null,
      signalled: [4],
      killed: [],
      survivors: [],
    };
    expect(stopSuccessMessage(4, base)).toContain('Đã dừng process 4');
    expect(stopSuccessMessage(4, { ...base, outcome: 'already_exited' })).toContain('đã thoát');
    expect(stopSuccessMessage(4, { ...base, survivors: [8] })).toContain('chưa thoát');
    expect(stopSuccessMessage(4, { ...base, method: 'execution_cancel' })).toContain(
      'hủy execution',
    );
  });

  it('maps 409, 403, 404 and 412 onto explicit failures', () => {
    const error = (status: number, code: ApiClientError['code']) =>
      new ApiClientError(status, code, 'server says no');
    expect(describeStopFailure(error(409, 'CONFLICT'), 42).kind).toBe('identity_mismatch');
    expect(describeStopFailure(error(409, 'CONFLICT'), 42).title).toContain('42');
    expect(describeStopFailure(error(403, 'FORBIDDEN'), 42).kind).toBe('protected');
    expect(describeStopFailure(error(404, 'NOT_FOUND'), 42).kind).toBe('not_found');
    expect(describeStopFailure(error(412, 'CONFIRMATION_REQUIRED'), 42).kind).toBe(
      'acknowledgement',
    );
    const other = describeStopFailure(error(500, 'INTERNAL_ERROR'), 42);
    expect(other).toMatchObject({ kind: 'other' });
    expect(other.description).toContain('server says no');
    expect(describeStopFailure(new Error('offline'), 42).description).toContain('offline');
    // A stable errorCode wins over the status.
    expect(
      describeStopFailure(
        new ApiClientError(500, 'INTERNAL_ERROR', 'x', { errorCode: 'PROTECTED_PROCESS' }),
        42,
      ).kind,
    ).toBe('protected');
  });
});

describe('filtering and grouping', () => {
  const rows = [
    proc({ pid: 10, name: 'vite', command: 'node', args: ['vite', '--port', '5173'], user: 'dev' }),
    proc({ pid: 11, name: 'postgres', command: '/usr/bin/postgres', user: 'postgres' }),
    proc({ pid: 12, status: 'managed', managed: true, projectId: 'p-alpha', name: 'npm' }),
    proc({ pid: 13, status: 'orphan', managed: true }),
    proc({ pid: 14, status: 'lost', startTicks: null, ppid: null }),
  ];

  it('matches pid, name, command line, user and project name', () => {
    const names = (id: string) => (id === 'p-alpha' ? 'Alpha Web' : id);
    expect(matchesProcessQuery(rows[0] as ProcessDto, '')).toBe(true);
    expect(matchesProcessQuery(rows[0] as ProcessDto, '5173')).toBe(true);
    expect(matchesProcessQuery(rows[0] as ProcessDto, ' VITE ')).toBe(true);
    expect(matchesProcessQuery(rows[1] as ProcessDto, 'postgres')).toBe(true);
    expect(matchesProcessQuery(rows[1] as ProcessDto, 'vite')).toBe(false);
    expect(matchesProcessQuery(rows[2] as ProcessDto, 'alpha web', names)).toBe(true);
    expect(matchesProcessQuery(rows[2] as ProcessDto, 'alpha web')).toBe(false);
  });

  it('filters and counts by status', () => {
    expect(filterByStatus(rows, 'all')).toHaveLength(5);
    expect(filterByStatus(rows, 'unmanaged').map((item) => item.pid)).toEqual([10, 11]);
    expect(countByStatus(rows)).toEqual({ all: 5, managed: 1, orphan: 1, lost: 1, unmanaged: 2 });
  });

  it('arranges a process followed by its descendants and keeps rows whose parent is hidden', () => {
    const tree = [
      proc({ pid: 30, ppid: 20, depth: 1, rootPid: 20 }),
      proc({ pid: 20, ppid: 1, status: 'managed', managed: true }),
      proc({ pid: 31, ppid: 30, depth: 2, rootPid: 20 }),
      proc({ pid: 40, ppid: 999 }),
      proc({ pid: 21, ppid: 20, depth: 1, rootPid: 20 }),
    ];
    expect(arrangeProcesses(tree).map((item) => item.pid)).toEqual([20, 21, 30, 31, 40]);
    expect(arrangeProcesses(tree.slice(0, 1)).map((item) => item.pid)).toEqual([30]);
    // Malformed self/cyclic parents never drop a row.
    const cyclic = [
      proc({ pid: 1, ppid: 2 }),
      proc({ pid: 2, ppid: 1 }),
      proc({ pid: 3, ppid: 3 }),
    ];
    expect(
      arrangeProcesses(cyclic)
        .map((item) => item.pid)
        .sort(),
    ).toEqual([1, 2, 3]);
  });

  it('formats command lines and sizes', () => {
    expect(commandLine({ command: 'node', args: ['a b', 'c'] })).toBe('node "a b" c');
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(150 * 1024 * 1024)).toBe('150 MB');
  });
});

describe('deep link', () => {
  it('reads a valid pid from the query string only', () => {
    expect(pidFromSearch('?pid=4242')).toBe(4242);
    expect(pidFromSearch('')).toBeUndefined();
    expect(pidFromSearch('?pid=abc')).toBeUndefined();
    expect(pidFromSearch('?pid=0')).toBeUndefined();
    expect(pidFromSearch('?pid=99999999')).toBeUndefined();
  });
});
