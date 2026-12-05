import type {
  GitConflictSummary,
  GitErrorCode,
  GitOperationDescription,
  GitRepoState,
} from '@dwp/contracts';

export class GitServiceError extends Error {
  readonly code: GitErrorCode;
  /**
   * What the repository is in the middle of when the error was raised. Filled in by `GitService`
   * for every failed operation while a merge, rebase, ... is in progress, so a client never has to
   * guess whether the repository was left half-way.
   */
  repoState?: GitRepoState;

  constructor(code: GitErrorCode, message: string) {
    super(message);
    this.name = 'GitServiceError';
    this.code = code;
  }
}

export type ConfirmationFailureReason = 'missing' | 'invalid' | 'expired' | 'used' | 'stale';

/**
 * A destructive or history-rewriting operation was requested without a valid confirmation.
 * `description` lists exactly what would be lost and carries a fresh single-use token; nothing
 * was changed in the repository.
 */
export class ConfirmationRequiredError extends GitServiceError {
  readonly reason: ConfirmationFailureReason;
  readonly description: GitOperationDescription;

  constructor(reason: ConfirmationFailureReason, description: GitOperationDescription) {
    const why: Record<ConfirmationFailureReason, string> = {
      missing: 'Confirmation is required',
      invalid: 'The confirmation token does not match this operation',
      expired: 'The confirmation token has expired',
      used: 'The confirmation token was already used',
      stale: 'The repository changed after the confirmation was issued',
    };
    super('CONFIRMATION_REQUIRED', `${why[reason]}: ${description.summary}`);
    this.name = 'ConfirmationRequiredError';
    this.reason = reason;
    this.description = description;
  }
}

/** The working tree has uncommitted tracked changes that the requested operation could overwrite. */
export class DirtyWorkingTreeError extends GitServiceError {
  readonly files: readonly string[];

  constructor(operation: string, files: readonly string[]) {
    super(
      'DIRTY_WORKING_TREE',
      `Cannot ${operation}: the working tree has uncommitted changes in ${files.length} file(s).`,
    );
    this.name = 'DirtyWorkingTreeError';
    this.files = files;
  }
}

export class GitPathNotAllowedError extends GitServiceError {
  readonly path: string;

  constructor(path: string, reason: string) {
    super('PATH_NOT_ALLOWED', `Path is not allowed (${reason}): ${JSON.stringify(path)}`);
    this.name = 'GitPathNotAllowedError';
    this.path = path;
  }
}

/** git ran and failed (or timed out). `stderr` is credential-masked. */
export class GitOperationFailedError extends GitServiceError {
  readonly stderr: string;
  readonly exitCode: number | null;

  constructor(
    message: string,
    details: {
      stderr: string;
      exitCode: number | null;
      timedOut?: boolean;
      /** A more precise code (for example `AUTH_FAILED`) than the generic `OPERATION_FAILED`. */
      code?: GitErrorCode;
    },
  ) {
    super(details.timedOut ? 'TIMEOUT' : (details.code ?? 'OPERATION_FAILED'), message);
    this.name = 'GitOperationFailedError';
    this.stderr = details.stderr;
    this.exitCode = details.exitCode;
  }
}

/** The operation stopped on conflicts. The repository stays in its in-progress state (nothing is aborted). */
export class GitConflictsError extends GitServiceError {
  readonly conflicts: readonly GitConflictSummary[];

  constructor(message: string, conflicts: readonly GitConflictSummary[], repoState?: GitRepoState) {
    super('CONFLICTS', message);
    this.name = 'GitConflictsError';
    this.conflicts = conflicts;
    if (repoState) this.repoState = repoState;
  }
}

/** A write operation was refused because a merge, rebase, cherry-pick or revert is in progress. */
export class OperationInProgressError extends GitServiceError {
  constructor(operation: string, repoState: GitRepoState) {
    const noun = {
      idle: 'operation',
      merging: 'merge',
      rebasing: 'rebase',
      'cherry-picking': 'cherry-pick',
      reverting: 'revert',
      bisecting: 'bisect',
    }[repoState.state];
    super(
      'OPERATION_IN_PROGRESS',
      `Cannot ${operation} while a ${noun} is in progress: continue, skip or abort it first.`,
    );
    this.name = 'OperationInProgressError';
    this.repoState = repoState;
  }
}

export class RebaseTodoInvalidError extends GitServiceError {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super('REBASE_TODO_INVALID', `The rebase todo list is not valid: ${problems[0] ?? ''}`);
    this.name = 'RebaseTodoInvalidError';
    this.problems = problems;
  }
}

export class ConflictMarkersRemainError extends GitServiceError {
  readonly lines: number;

  constructor(path: string, lines: number) {
    super(
      'CONFLICT_MARKERS_REMAIN',
      `${path} still contains ${lines} conflict marker line(s) (<<<<<<<, >>>>>>>). Remove them or save without marking it resolved.`,
    );
    this.name = 'ConflictMarkersRemainError';
    this.lines = lines;
  }
}
