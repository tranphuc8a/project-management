import { describe, expect, it } from 'vitest';
import {
  InvalidCommandError,
  buildCommand,
  commandPreview,
  snapshotEnvironment,
} from '../../src/executions/command';

const base = {
  executable: 'node',
  args: ['server.js'],
  workingDirectory: '/work/app',
  env: { PORT: '3000' },
};

describe('buildCommand', () => {
  it('builds executable + args without a shell by default', () => {
    const cmd = buildCommand(base);
    expect(cmd).toEqual({
      executable: 'node',
      args: ['server.js'],
      cwd: '/work/app',
      env: { PORT: '3000' },
      useShell: false,
    });
  });

  it('keeps injection-looking args as single literal elements', () => {
    const args = ['a b', '; rm -rf /', '$(whoami)', '`id`', '&& echo x', '| cat', "it's"];
    const cmd = buildCommand({ ...base, args });
    expect(cmd.useShell).toBe(false);
    expect(cmd.args).toEqual(args);
    expect(cmd.executable).toBe('node');
  });

  it('uses a shell only when explicitly true', () => {
    expect(buildCommand({ ...base, useShell: true }).useShell).toBe(true);
    expect(buildCommand({ ...base, useShell: false }).useShell).toBe(false);
    expect(buildCommand({ ...base, useShell: 'true' as unknown as boolean }).useShell).toBe(false);
    expect(buildCommand({ ...base, useShell: 1 as unknown as boolean }).useShell).toBe(false);
  });

  it('does not alias or allow mutation of the inputs', () => {
    const args = ['x'];
    const env = { A: '1' };
    const cmd = buildCommand({ ...base, args, env });
    args.push('y');
    env.A = '2';
    expect(cmd.args).toEqual(['x']);
    expect(cmd.env).toEqual({ A: '1' });
    expect(Object.isFrozen(cmd)).toBe(true);
    expect(Object.isFrozen(cmd.args)).toBe(true);
    expect(Object.isFrozen(cmd.env)).toBe(true);
  });

  it('rejects empty or NUL-containing executable and cwd', () => {
    expect(() => buildCommand({ ...base, executable: '' })).toThrow(InvalidCommandError);
    expect(() => buildCommand({ ...base, executable: '   ' })).toThrow(InvalidCommandError);
    expect(() => buildCommand({ ...base, executable: 'no\0de' })).toThrow(InvalidCommandError);
    expect(() => buildCommand({ ...base, workingDirectory: '' })).toThrow(InvalidCommandError);
    expect(() => buildCommand({ ...base, workingDirectory: '/a\0b' })).toThrow(InvalidCommandError);
  });

  it('rejects invalid args', () => {
    expect(() => buildCommand({ ...base, args: 'a b' as unknown as string[] })).toThrow(
      InvalidCommandError,
    );
    expect(() => buildCommand({ ...base, args: [1 as unknown as string] })).toThrow(
      InvalidCommandError,
    );
    expect(() => buildCommand({ ...base, args: ['a\0b'] })).toThrow(InvalidCommandError);
    expect(buildCommand({ ...base, args: [''] }).args).toEqual(['']);
  });

  it('rejects invalid env keys and values', () => {
    expect(() => buildCommand({ ...base, env: { '': 'x' } })).toThrow(InvalidCommandError);
    expect(() => buildCommand({ ...base, env: { 'A=B': 'x' } })).toThrow(InvalidCommandError);
    expect(() => buildCommand({ ...base, env: { 'A\0': 'x' } })).toThrow(InvalidCommandError);
    expect(() => buildCommand({ ...base, env: { A: 1 as unknown as string } })).toThrow(
      InvalidCommandError,
    );
    expect(() => buildCommand({ ...base, env: { A: 'x\0' } })).toThrow(InvalidCommandError);
  });

  it('error messages do not leak env values', () => {
    try {
      buildCommand({ ...base, env: { SECRET: 'hunter2\0' } });
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain('hunter2');
    }
  });
});

describe('snapshotEnvironment', () => {
  it('masks secret values and lists masked keys', () => {
    const snap = snapshotEnvironment({ TOKEN: 'abc', PORT: '80', DB_PASS: 'p' }, [
      'TOKEN',
      'DB_PASS',
      'MISSING',
    ]);
    expect(snap.values).toEqual({ TOKEN: '***', PORT: '80', DB_PASS: '***' });
    expect([...snap.maskedKeys].sort()).toEqual(['DB_PASS', 'TOKEN']);
    expect(JSON.stringify(snap)).not.toContain('abc');
  });

  it('matches secret keys exactly (case-sensitive, no substrings)', () => {
    const snap = snapshotEnvironment({ token: 'a', TOKEN2: 'b', TOKEN: 'c' }, ['TOKEN']);
    expect(snap.values).toEqual({ token: 'a', TOKEN2: 'b', TOKEN: '***' });
    expect(snap.maskedKeys).toEqual(['TOKEN']);
  });

  it('is deeply immutable and does not alias input', () => {
    const env = { A: '1' };
    const snap = snapshotEnvironment(env, []);
    env.A = '2';
    expect(snap.values.A).toBe('1');
    expect(Object.isFrozen(snap)).toBe(true);
    expect(Object.isFrozen(snap.values)).toBe(true);
    expect(Object.isFrozen(snap.maskedKeys)).toBe(true);
    expect(() => {
      (snap.values as Record<string, string>).A = 'x';
    }).toThrow(TypeError);
  });

  it('validates keys and values', () => {
    expect(() => snapshotEnvironment({ 'A=B': 'x' }, [])).toThrow(InvalidCommandError);
  });
});

describe('commandPreview', () => {
  it('quotes args with whitespace or shell metacharacters', () => {
    const cmd = buildCommand({
      ...base,
      args: ['plain', 'has space', '; rm', '', 'say "hi"'],
    });
    expect(commandPreview(cmd)).toBe('node plain "has space" "; rm" "" "say \\"hi\\""');
  });

  it('renders a bare command', () => {
    expect(commandPreview(buildCommand({ ...base, args: [] }))).toBe('node');
  });

  it('never includes environment values', () => {
    const cmd = buildCommand({ ...base, env: { TOKEN: 'secret-value' } });
    expect(commandPreview(cmd)).not.toContain('secret-value');
  });
});
