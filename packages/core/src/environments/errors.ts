/** Errors of environment resolution. Messages name keys and profile ids, never values. */

export class EnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvironmentError';
  }
}

export class InvalidEnvKeyError extends EnvironmentError {
  readonly key: string;

  constructor(key: string, reason: string) {
    super(`Invalid environment variable key ${JSON.stringify(key)}: ${reason}`);
    this.name = 'InvalidEnvKeyError';
    this.key = key;
  }
}

export class InvalidEnvValueError extends EnvironmentError {
  readonly key: string;

  constructor(key: string, reason: string) {
    super(`Invalid value for environment variable "${key}": ${reason}`);
    this.name = 'InvalidEnvValueError';
    this.key = key;
  }
}

export class DuplicateEnvKeyError extends EnvironmentError {
  readonly key: string;
  readonly layer: string;

  constructor(key: string, layer: string) {
    super(`Environment variable "${key}" is defined more than once in ${layer}.`);
    this.name = 'DuplicateEnvKeyError';
    this.key = key;
    this.layer = layer;
  }
}

export class EnvInheritanceCycleError extends EnvironmentError {
  /** Profile ids along the cycle; the first id is repeated at the end (a -> b -> a). */
  readonly cycle: readonly string[];

  constructor(cycle: readonly string[]) {
    super(`Environment profile inheritance cycle: ${cycle.join(' -> ')}`);
    this.name = 'EnvInheritanceCycleError';
    this.cycle = Object.freeze([...cycle]);
  }
}

export class EnvRequiredMissingError extends EnvironmentError {
  readonly keys: readonly string[];

  constructor(keys: readonly string[]) {
    super(`Missing required environment variables: ${keys.join(', ')}`);
    this.name = 'EnvRequiredMissingError';
    this.keys = Object.freeze([...keys]);
  }
}

export class EnvParseError extends EnvironmentError {
  readonly line: number;

  constructor(line: number, reason: string) {
    super(`Cannot parse env file at line ${line}: ${reason}`);
    this.name = 'EnvParseError';
    this.line = line;
  }
}
