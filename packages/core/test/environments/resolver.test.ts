import { describe, expect, it } from 'vitest';
import {
  assertParentAllowed,
  DuplicateEnvKeyError,
  EnvInheritanceCycleError,
  EnvRequiredMissingError,
  inheritanceChain,
  InvalidEnvKeyError,
  parseDotenv,
  resolveEnvironment,
  SECRET_MASK,
  type EnvLayer,
} from '../../src';

const layer = (
  kind: EnvLayer['kind'],
  vars: Record<string, string | null>,
  label?: string,
): EnvLayer => ({
  kind,
  ...(label === undefined ? {} : { label }),
  variables: Object.entries(vars).map(([key, value]) => ({ key, value })),
});

describe('resolveEnvironment precedence', () => {
  it('applies host < project < profile < workspace < envFile < action < run regardless of input order', () => {
    const layers = [
      layer('run', { K: 'run' }),
      layer('action', { K: 'action', A: 'action' }),
      layer('envFile', { K: 'file', F: 'file' }),
      layer('workspace', { K: 'workspace', W: 'workspace' }),
      layer('profile', { K: 'profile', P: 'profile' }),
      layer('project', { K: 'project', J: 'project' }),
      layer('host', { K: 'host', H: 'host' }),
    ];
    const resolved = resolveEnvironment(layers);
    expect(resolved.env.K).toBe('run');
    expect(resolved.env).toMatchObject({
      H: 'host',
      J: 'project',
      P: 'profile',
      W: 'workspace',
      F: 'file',
      A: 'action',
    });
    expect(resolved.sources.K?.layer).toBe('run');
    expect(resolved.sources.H?.layer).toBe('host');
    expect(resolved.sources.F?.layer).toBe('envFile');
  });

  it('each layer beats exactly the ones below it', () => {
    const order = ['host', 'project', 'profile', 'workspace', 'envFile', 'action', 'run'] as const;
    for (let top = 1; top < order.length; top += 1) {
      const layers = order.slice(0, top + 1).map((kind) => layer(kind, { K: kind }));
      expect(resolveEnvironment(layers).env.K).toBe(order[top]);
    }
  });

  it('keeps the given order for several layers of one kind (parent profile first, child wins)', () => {
    const resolved = resolveEnvironment([
      layer('profile', { A: 'grandparent', B: 'grandparent', C: 'grandparent' }, 'grand'),
      layer('profile', { A: 'parent', B: 'parent' }, 'parent'),
      layer('profile', { A: 'child' }, 'child'),
    ]);
    expect(resolved.env).toEqual({ A: 'child', B: 'parent', C: 'grandparent' });
    expect(resolved.sources.A).toEqual({ layer: 'profile', label: 'child' });
    expect(resolved.sources.B).toEqual({ layer: 'profile', label: 'parent' });
    expect(resolved.sources.C).toEqual({ layer: 'profile', label: 'grand' });
  });

  it('a placeholder (null) never overrides a lower value', () => {
    const resolved = resolveEnvironment([layer('host', { A: 'x' }), layer('action', { A: null })]);
    expect(resolved.env.A).toBe('x');
  });

  it('an explicit empty string overrides', () => {
    const resolved = resolveEnvironment([layer('host', { A: 'x' }), layer('action', { A: '' })]);
    expect(resolved.env.A).toBe('');
  });
});

describe('validation', () => {
  it.each(['', '  ', 'A=B', 'A\0B'])('rejects invalid key %j', (key) => {
    expect(() => resolveEnvironment([layer('host', { [key]: 'v' })])).toThrow(InvalidEnvKeyError);
  });

  it('rejects a duplicate key inside one layer', () => {
    expect(() =>
      resolveEnvironment([
        {
          kind: 'profile',
          label: 'dev',
          variables: [
            { key: 'A', value: '1' },
            { key: 'A', value: '2' },
          ],
        },
      ]),
    ).toThrow(DuplicateEnvKeyError);
  });

  it('allows the same key in different layers', () => {
    expect(() =>
      resolveEnvironment([layer('host', { A: '1' }), layer('profile', { A: '2' })]),
    ).not.toThrow();
  });

  it('rejects NUL in a value without echoing it', () => {
    try {
      resolveEnvironment([layer('host', { A: 'sec\0ret' })]);
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain('sec');
    }
  });
});

describe('required variables', () => {
  it('lists missing required keys (sorted) without values', () => {
    try {
      resolveEnvironment([
        {
          kind: 'profile',
          variables: [
            { key: 'DB_URL', value: null, required: true },
            { key: 'API_KEY', value: '', required: true, secret: true },
            { key: 'OK', value: 'present', required: true },
          ],
        },
      ]);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvRequiredMissingError);
      expect((error as EnvRequiredMissingError).keys).toEqual(['API_KEY', 'DB_URL']);
      expect((error as Error).message).toContain('API_KEY, DB_URL');
      expect((error as Error).message).not.toContain('present');
    }
  });

  it('is satisfied by a value from a higher layer', () => {
    const resolved = resolveEnvironment([
      { kind: 'profile', variables: [{ key: 'DB_URL', value: null, required: true }] },
      layer('action', { DB_URL: 'postgres://x' }),
    ]);
    expect(resolved.env.DB_URL).toBe('postgres://x');
    expect(resolved.requiredKeys).toEqual(['DB_URL']);
  });

  it('is satisfied by a value from a lower layer', () => {
    const resolved = resolveEnvironment([
      layer('host', { DB_URL: 'x' }),
      { kind: 'profile', variables: [{ key: 'DB_URL', value: null, required: true }] },
    ]);
    expect(resolved.env.DB_URL).toBe('x');
  });
});

describe('secrets and immutability', () => {
  const layers: EnvLayer[] = [
    layer('host', { PATH: '/bin', TOKEN: 'low' }),
    {
      kind: 'profile',
      variables: [
        { key: 'TOKEN', value: 'hunter2', secret: true },
        { key: 'PLAIN', value: 'visible' },
      ],
    },
  ];

  it('masks secret keys in the snapshot but keeps real values for spawning', () => {
    const resolved = resolveEnvironment(layers);
    expect(resolved.env.TOKEN).toBe('hunter2');
    expect(resolved.snapshot.values).toEqual({
      PATH: '/bin',
      TOKEN: SECRET_MASK,
      PLAIN: 'visible',
    });
    expect(resolved.snapshot.maskedKeys).toEqual(['TOKEN']);
    expect(resolved.secretKeys).toEqual(['TOKEN']);
  });

  it('a key secret in any layer stays secret even when a higher layer is not flagged', () => {
    const resolved = resolveEnvironment([
      { kind: 'profile', variables: [{ key: 'K', value: 'a', secret: true }] },
      layer('action', { K: 'b' }),
    ]);
    expect(resolved.env.K).toBe('b');
    expect(resolved.snapshot.values.K).toBe(SECRET_MASK);
  });

  it('never exposes real values through JSON, inspection or enumeration', () => {
    const resolved = resolveEnvironment(layers);
    expect(JSON.stringify(resolved)).not.toContain('hunter2');
    expect(Object.keys(resolved)).not.toContain('env');
    expect(JSON.stringify(resolved)).toContain('visible');
  });

  it('freezes the result, env, snapshot and sources', () => {
    const resolved = resolveEnvironment(layers);
    expect(Object.isFrozen(resolved)).toBe(true);
    expect(Object.isFrozen(resolved.env)).toBe(true);
    expect(Object.isFrozen(resolved.snapshot)).toBe(true);
    expect(Object.isFrozen(resolved.snapshot.values)).toBe(true);
    expect(Object.isFrozen(resolved.sources)).toBe(true);
    expect(() => {
      (resolved.snapshot.values as Record<string, string>).PLAIN = 'changed';
    }).toThrow(TypeError);
    expect(() => {
      (resolved.env as Record<string, string>).PLAIN = 'changed';
    }).toThrow(TypeError);
  });

  it('does not alias the caller layers', () => {
    const variables = [{ key: 'A', value: '1' }];
    const resolved = resolveEnvironment([{ kind: 'profile', variables }]);
    variables[0] = { key: 'A', value: '2' };
    expect(resolved.env.A).toBe('1');
  });
});

describe('inheritance', () => {
  const nodes = new Map([
    ['root', { id: 'root', parentId: null }],
    ['mid', { id: 'mid', parentId: 'root' }],
    ['leaf', { id: 'leaf', parentId: 'mid' }],
    ['x', { id: 'x', parentId: 'y' }],
    ['y', { id: 'y', parentId: 'z' }],
    ['z', { id: 'z', parentId: 'x' }],
  ]);
  const lookup = (id: string) => nodes.get(id);

  it('returns the chain parent first across several levels', () => {
    expect(inheritanceChain('leaf', lookup)).toEqual(['root', 'mid', 'leaf']);
    expect(inheritanceChain('root', lookup)).toEqual(['root']);
  });

  it('reports the looping chain', () => {
    try {
      inheritanceChain('x', lookup);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvInheritanceCycleError);
      expect((error as EnvInheritanceCycleError).cycle).toEqual(['x', 'y', 'z', 'x']);
      expect((error as Error).message).toContain('x -> y -> z -> x');
    }
  });

  it('a cycle reached from a tail is reported without the tail', () => {
    const withTail = new Map(nodes).set('t', { id: 't', parentId: 'x' });
    expect(() => inheritanceChain('t', (id) => withTail.get(id))).toThrow(/x -> y -> z -> x/);
  });

  it('rejects a parent change that would close a loop, including self-parent', () => {
    expect(() => assertParentAllowed('root', 'leaf', lookup)).toThrow(EnvInheritanceCycleError);
    expect(() => assertParentAllowed('mid', 'mid', lookup)).toThrow(EnvInheritanceCycleError);
    expect(() => assertParentAllowed('leaf', 'root', lookup)).not.toThrow();
    expect(() => assertParentAllowed('leaf', null, lookup)).not.toThrow();
  });
});

describe('parseDotenv', () => {
  it('parses plain, export, quoted values and comments', () => {
    const vars = parseDotenv(
      '# header\nA=1\nexport B = two words # tail\nC="x # y\\n"\nD=\'raw $x\'\n\nA=3\n',
    );
    expect(Object.fromEntries(vars.map((v) => [v.key, v.value]))).toEqual({
      A: '3',
      B: 'two words',
      C: 'x # y\n',
      D: 'raw $x',
    });
  });

  it('reports the line number but not the content for a bad line', () => {
    try {
      parseDotenv('A=1\nnot valid secret-text');
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toContain('line 2');
      expect((error as Error).message).not.toContain('secret-text');
    }
  });
});
