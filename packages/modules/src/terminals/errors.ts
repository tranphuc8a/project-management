export class TerminalProjectNotFoundError extends Error {
  readonly projectId: string;

  constructor(projectId: string) {
    super(`Project not found: ${projectId}`);
    this.name = 'TerminalProjectNotFoundError';
    this.projectId = projectId;
  }
}

/** The session exists but its terminal is not running (exited, closed, or lost with a past backend). */
export class TerminalSessionNotRunningError extends Error {
  readonly sessionId: string;
  readonly state: string;

  constructor(sessionId: string, state: string) {
    super(`Terminal session ${sessionId} is not running (${state}).`);
    this.name = 'TerminalSessionNotRunningError';
    this.sessionId = sessionId;
    this.state = state;
  }
}

/** Too many terminals are running at once. Close one first. */
export class TerminalLimitError extends Error {
  readonly limit: number;

  constructor(limit: number) {
    super(`At most ${limit} terminal sessions can run at the same time. Close one first.`);
    this.name = 'TerminalLimitError';
    this.limit = limit;
  }
}

/** The requested working directory is outside the project. */
export class TerminalCwdNotAllowedError extends Error {
  readonly cwd: string;
  readonly projectId: string;

  constructor(cwd: string, projectId: string) {
    super('The working directory must be inside the project directory.');
    this.name = 'TerminalCwdNotAllowedError';
    this.cwd = cwd;
    this.projectId = projectId;
  }
}

/** No profile was chosen and no shell was detected on this machine. */
export class TerminalNoShellError extends Error {
  constructor() {
    super('No usable shell was found on this machine. Create a terminal profile for one.');
    this.name = 'TerminalNoShellError';
  }
}

/** Profile environments are exported with the configuration and must not carry secrets. */
export class TerminalSecretEnvError extends Error {
  readonly names: readonly string[];

  constructor(names: readonly string[]) {
    super(
      `Terminal profiles must not store secrets; these variable names look like credentials: ${names.join(', ')}.`,
    );
    this.name = 'TerminalSecretEnvError';
    this.names = names;
  }
}
