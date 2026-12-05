import { describe, expect, it } from 'vitest';
import type { PortOwnerDto, PortPreflightDto } from '@dwp/contracts';
import { ApiClientError } from '../../src/api/client';
import {
  bindingTargetLabel,
  chooseSuggestion,
  describeBindingError,
  describeOwner,
  needsPreflight,
  ownerKind,
  ownerName,
  parsePortInput,
  preflightOutcome,
  usableSuggestions,
} from '../../src/screens/ports/port-model';

const owner: PortOwnerDto = {
  pid: 4242,
  command: 'node',
  args: ['server.js'],
  startTicks: 99,
  user: 'dev',
  status: 'unmanaged',
  managed: false,
  executionId: null,
  projectId: null,
  actionId: null,
};

describe('port owners', () => {
  it('distinguishes managed, unmanaged and unknown owners', () => {
    expect(ownerKind({ ...owner, managed: true, status: 'managed' })).toBe('managed');
    expect(ownerKind(owner)).toBe('unmanaged');
    expect(ownerKind(null)).toBe('unknown');
    expect(describeOwner(owner)).toBe('pid 4242 · node server.js');
    expect(describeOwner(null)).toContain('Không rõ');
  });
});

describe('port input and suggestions', () => {
  it('parses a typed port', () => {
    expect(parsePortInput(' 3000 ')).toEqual({ ok: true, port: 3000 });
    expect(parsePortInput('')).toMatchObject({ ok: false });
    expect(parsePortInput('30a')).toMatchObject({ ok: false });
    expect(parsePortInput('0')).toMatchObject({ ok: false });
    expect(parsePortInput('65536')).toMatchObject({ ok: false });
    expect(parsePortInput('65535')).toEqual({ ok: true, port: 65535 });
  });

  it('chooses the first valid suggestion that differs from the conflicting port', () => {
    expect(chooseSuggestion([3000, 3001, 3002], 3000)).toBe(3001);
    expect(chooseSuggestion([], 3000)).toBeNull();
    expect(chooseSuggestion([0, 70000], 3000)).toBeNull();
    expect(usableSuggestions([3000, 3001, 3001, 3002, 3003, 3004], 3000)).toEqual([
      3001, 3002, 3003,
    ]);
  });
});

describe('preflight outcome', () => {
  const base: PortPreflightDto = {
    actionId: 'a1',
    port: 3000,
    source: 'action',
    conflict: false,
    owner: null,
    ownerUnknown: false,
    suggestions: [],
  };

  it('lets a free port or an action without port run silently', () => {
    expect(preflightOutcome(base)).toEqual({ kind: 'clear' });
    expect(preflightOutcome({ ...base, port: null, source: 'none' })).toEqual({ kind: 'clear' });
  });

  it('reports a conflict with the owner and usable suggestions', () => {
    expect(
      preflightOutcome({ ...base, conflict: true, owner, suggestions: [3000, 3001, 3002] }),
    ).toEqual({
      kind: 'conflict',
      port: 3000,
      owner,
      ownerUnknown: false,
      suggestions: [3001, 3002],
    });
    expect(preflightOutcome({ ...base, conflict: true, ownerUnknown: true })).toMatchObject({
      kind: 'conflict',
      owner: null,
      ownerUnknown: true,
    });
  });

  it('runs a preflight only for actions that have a valid port', () => {
    expect(needsPreflight({ port: 3000 })).toBe(true);
    expect(needsPreflight({ port: null })).toBe(false);
    expect(needsPreflight({})).toBe(false);
    expect(needsPreflight({ port: 0 })).toBe(false);
  });
});

describe('bindings', () => {
  it('shows BINDING_CONFLICT (409) explicitly', () => {
    const conflict = describeBindingError(new ApiClientError(409, 'CONFLICT', 'dup'));
    expect(conflict.conflict).toBe(true);
    expect(conflict.message).toContain('đã được gán');
    expect(describeBindingError(new ApiClientError(404, 'NOT_FOUND', 'x')).conflict).toBe(false);
    expect(describeBindingError(new Error('boom'))).toEqual({
      conflict: false,
      message: 'Nội dung từ máy chủ: boom',
    });
  });

  it('labels the target of a binding', () => {
    const project = (id: string) => (id === 'p1' ? 'alpha' : id);
    const action = (id: string) => (id === 'a1' ? 'Run' : id);
    expect(bindingTargetLabel({ projectId: 'p1', actionId: 'a1' }, project, action)).toBe(
      'alpha · Run',
    );
    expect(bindingTargetLabel({ projectId: 'p1', actionId: null }, project, action)).toBe(
      'alpha (toàn project)',
    );
  });
});

describe('ownerName', () => {
  it('shows the program and the script it runs, never the directory', () => {
    expect(ownerName({ command: '/usr/bin/node', args: ['server.js'] })).toBe('node server.js');
    expect(
      ownerName({ command: 'node', args: ['/app/node_modules/.bin/vite', '--port', '3000'] }),
    ).toBe('node vite');
  });
  it('ignores options and a missing argument list', () => {
    expect(
      ownerName({ command: '/usr/lib/postgresql/16/bin/postgres', args: ['-D', '/data'] }),
    ).toBe('postgres');
    expect(ownerName({ command: 'sshd', args: [] })).toBe('sshd');
  });
});
