/**
 * Environment resolution (pure, no I/O). Precedence, lowest to highest, follows
 * docs/01-product-spec.md section 4:
 *   host < project < profile (parent -> selected) < workspace < envFile < action < run.
 */
import { snapshotEnvironment, type EnvironmentSnapshot } from '../executions/command';
import {
  DuplicateEnvKeyError,
  EnvInheritanceCycleError,
  EnvRequiredMissingError,
  InvalidEnvKeyError,
  InvalidEnvValueError,
} from './errors';

export type EnvLayerKind =
  'host' | 'project' | 'profile' | 'workspace' | 'envFile' | 'action' | 'run';

/** Lowest precedence first. */
export const ENV_LAYER_ORDER: readonly EnvLayerKind[] = Object.freeze([
  'host',
  'project',
  'profile',
  'workspace',
  'envFile',
  'action',
  'run',
]);

export interface EnvVariable {
  readonly key: string;
  /** `null` is a placeholder without value: it never overrides a lower layer. */
  readonly value: string | null;
  readonly secret?: boolean;
  readonly required?: boolean;
}

export interface EnvLayer {
  readonly kind: EnvLayerKind;
  /** Human-readable origin (profile name, file path, ...). Defaults to the kind. */
  readonly label?: string;
  readonly variables: readonly EnvVariable[];
}

export interface EnvKeySource {
  readonly layer: EnvLayerKind;
  readonly label: string;
}

export interface ResolvedEnvironment {
  /** Real values for spawning. Non-enumerable so it never leaks through JSON or logging. */
  readonly env: Readonly<Record<string, string>>;
  /** Immutable copy with secret values masked; the only form that may be stored or shown. */
  readonly snapshot: EnvironmentSnapshot;
  /** Which layer supplied the winning value of every key in `env`. */
  readonly sources: Readonly<Record<string, EnvKeySource>>;
  readonly secretKeys: readonly string[];
  readonly requiredKeys: readonly string[];
  /** Serializes the masked view only. */
  toJSON(): {
    snapshot: EnvironmentSnapshot;
    sources: Readonly<Record<string, EnvKeySource>>;
  };
}

const SECRET_KEY_PATTERN = /(token|secret|password|passwd|credential|api[_-]?key|private[_-]?key)/i;

/** Heuristic for variables nobody flagged (for example inherited host variables). */
export function isSecretKeyName(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key);
}

/** Throws `InvalidEnvKeyError` unless the key is non-empty and free of "=" and NUL. */
export function assertValidEnvKey(key: unknown): asserts key is string {
  if (typeof key !== 'string') throw new InvalidEnvKeyError(String(key), 'must be a string');
  if (key.trim() === '') throw new InvalidEnvKeyError(key, 'must not be empty');
  if (key.includes('=')) throw new InvalidEnvKeyError(key, 'must not contain "="');
  if (key.includes('\0')) throw new InvalidEnvKeyError(key, 'must not contain NUL');
}

function validateLayer(layer: EnvLayer, label: string): void {
  const seen = new Set<string>();
  for (const variable of layer.variables) {
    assertValidEnvKey(variable.key);
    if (seen.has(variable.key)) throw new DuplicateEnvKeyError(variable.key, label);
    seen.add(variable.key);
    if (variable.value !== null) {
      if (typeof variable.value !== 'string') {
        throw new InvalidEnvValueError(variable.key, 'must be a string');
      }
      if (variable.value.includes('\0')) {
        throw new InvalidEnvValueError(variable.key, 'must not contain NUL');
      }
    }
  }
}

/**
 * Merges layers by precedence (stable for several layers of one kind: the later one wins, so
 * pass an inherited chain parent first). A key flagged secret or required in any layer stays so.
 */
export function resolveEnvironment(layers: readonly EnvLayer[]): ResolvedEnvironment {
  const rank = new Map(ENV_LAYER_ORDER.map((kind, index) => [kind, index] as const));
  const ordered = [...layers].sort((left, right) => {
    const l = rank.get(left.kind);
    const r = rank.get(right.kind);
    if (l === undefined) throw new TypeError(`Unknown environment layer kind: ${left.kind}`);
    if (r === undefined) throw new TypeError(`Unknown environment layer kind: ${right.kind}`);
    return l - r;
  });

  const values = new Map<string, string>();
  const sources = new Map<string, EnvKeySource>();
  const secrets = new Set<string>();
  const required = new Set<string>();

  for (const layer of ordered) {
    const label = layer.label ?? layer.kind;
    validateLayer(layer, label);
    for (const variable of layer.variables) {
      if (variable.secret === true) secrets.add(variable.key);
      if (variable.required === true) required.add(variable.key);
      if (variable.value === null) continue;
      values.set(variable.key, variable.value);
      sources.set(variable.key, Object.freeze({ layer: layer.kind, label }));
    }
  }

  const missing = [...required].filter((key) => (values.get(key) ?? '') === '').sort();
  if (missing.length > 0) throw new EnvRequiredMissingError(missing);

  const env = Object.freeze(Object.fromEntries(values));
  const secretKeys = Object.freeze([...secrets].sort());
  const snapshot = snapshotEnvironment(env, secretKeys);
  const frozenSources = Object.freeze(Object.fromEntries(sources));

  const result = {
    snapshot,
    sources: frozenSources,
    secretKeys,
    requiredKeys: Object.freeze([...required].sort()),
    toJSON: () => ({ snapshot, sources: frozenSources }),
  } as ResolvedEnvironment;
  Object.defineProperty(result, 'env', { value: env, enumerable: false });
  return Object.freeze(result);
}

export interface InheritanceNode {
  readonly id: string;
  readonly parentId: string | null;
}

/**
 * Ids from the root ancestor down to `profileId` (parent first, so it fits `resolveEnvironment`).
 * Throws `EnvInheritanceCycleError` with the looping chain; an unknown parent ends the chain.
 */
export function inheritanceChain(
  profileId: string,
  lookup: (id: string) => InheritanceNode | undefined,
): string[] {
  const path: string[] = [];
  const position = new Map<string, number>();
  let current: string | null = profileId;
  while (current !== null) {
    const seenAt = position.get(current);
    if (seenAt !== undefined) throw new EnvInheritanceCycleError([...path.slice(seenAt), current]);
    const node = lookup(current);
    if (!node) break;
    position.set(current, path.length);
    path.push(current);
    current = node.parentId;
  }
  return path.reverse();
}

/** Throws `EnvInheritanceCycleError` when giving `profileId` the parent `newParentId` would loop. */
export function assertParentAllowed(
  profileId: string,
  newParentId: string | null,
  lookup: (id: string) => InheritanceNode | undefined,
): void {
  if (newParentId === null) return;
  inheritanceChain(profileId, (id) =>
    id === profileId ? { id, parentId: newParentId } : lookup(id),
  );
}
