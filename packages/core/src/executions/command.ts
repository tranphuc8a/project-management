/** Safe command construction and environment snapshots (pure, no I/O). */

export class InvalidCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCommandError';
  }
}

export interface CommandSpec {
  executable: string;
  args: readonly string[];
  workingDirectory: string;
  env: Readonly<Record<string, string>>;
  /** Shell is used only when this is exactly `true`. */
  useShell?: boolean;
}

/** Structurally equivalent to the host's ProcessCommand. */
export interface BuiltCommand {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly useShell: boolean;
}

export interface EnvironmentSnapshot {
  readonly values: Readonly<Record<string, string>>;
  readonly maskedKeys: readonly string[];
}

export const SECRET_MASK = '***';

const hasNul = (value: string): boolean => value.includes('\0');

function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new InvalidCommandError(`${label} must be a non-empty string`);
  }
  if (hasNul(value)) throw new InvalidCommandError(`${label} must not contain NUL`);
  return value;
}

function copyArgs(args: unknown): readonly string[] {
  if (!Array.isArray(args)) throw new InvalidCommandError('args must be an array of strings');
  const copy = args.map((arg: unknown, index) => {
    if (typeof arg !== 'string') throw new InvalidCommandError(`args[${index}] must be a string`);
    if (hasNul(arg)) throw new InvalidCommandError(`args[${index}] must not contain NUL`);
    return arg;
  });
  return Object.freeze(copy);
}

// Error messages name keys only, never values, so secrets cannot leak.
function copyEnv(env: unknown): Readonly<Record<string, string>> {
  if (typeof env !== 'object' || env === null || Array.isArray(env)) {
    throw new InvalidCommandError('env must be an object of string values');
  }
  const entries = Object.entries(env).map(([key, value]): [string, string] => {
    if (key === '' || key.includes('=') || hasNul(key)) {
      throw new InvalidCommandError('env keys must be non-empty and contain no "=" or NUL');
    }
    if (typeof value !== 'string') {
      throw new InvalidCommandError(`env value for "${key}" must be a string`);
    }
    if (hasNul(value)) throw new InvalidCommandError(`env value for "${key}" must not contain NUL`);
    return [key, value];
  });
  return Object.freeze(Object.fromEntries(entries));
}

/** Builds a command as executable + args. Shell is opt-in via `useShell === true`. */
export function buildCommand(spec: CommandSpec): BuiltCommand {
  return Object.freeze({
    executable: requireText(spec.executable, 'executable'),
    args: copyArgs(spec.args),
    cwd: requireText(spec.workingDirectory, 'workingDirectory'),
    env: copyEnv(spec.env),
    useShell: spec.useShell === true,
  });
}

/** Immutable environment copy with exact-match secret keys replaced by a mask. */
export function snapshotEnvironment(
  env: Readonly<Record<string, string>>,
  secretKeys: Iterable<string>,
): EnvironmentSnapshot {
  const source = copyEnv(env);
  const secrets = new Set(secretKeys);
  const maskedKeys = Object.keys(source)
    .filter((key) => secrets.has(key))
    .sort();
  const values = Object.fromEntries(
    Object.entries(source).map(([key, value]) => [key, secrets.has(key) ? SECRET_MASK : value]),
  );
  return Object.freeze({
    values: Object.freeze(values),
    maskedKeys: Object.freeze(maskedKeys),
  });
}

const NEEDS_QUOTES = /^$|[\s"'\\;&|$`<>()*?!#~]/;

function quote(token: string): string {
  if (!NEEDS_QUOTES.test(token)) return token;
  return `"${token.replace(/(["\\])/g, '\\$1')}"`;
}

/** Display-only string; never includes environment values. Not meant to be executed. */
export function commandPreview(cmd: Pick<BuiltCommand, 'executable' | 'args'>): string {
  return [cmd.executable, ...cmd.args].map(quote).join(' ');
}
