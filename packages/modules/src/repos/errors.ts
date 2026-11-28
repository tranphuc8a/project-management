import type { RepoErrorCode } from '@dwp/contracts';

export class RepoServiceError extends Error {
  readonly code: RepoErrorCode;

  constructor(code: RepoErrorCode, message: string) {
    super(message);
    this.name = 'RepoServiceError';
    this.code = code;
  }
}

/** The directory is on the deny list (filesystem root, system folders, portal data...). */
export class RepoPathNotAllowedError extends RepoServiceError {
  readonly path: string;

  constructor(path: string, reason: string) {
    super(
      'REPO_PATH_NOT_ALLOWED',
      `This folder cannot be used as a repository (${reason}): ${path}`,
    );
    this.name = 'RepoPathNotAllowedError';
    this.path = path;
  }
}

/** The path does not exist or is not a directory. */
export class RepoPathInvalidError extends RepoServiceError {
  readonly path: string;

  constructor(path: string, reason: string) {
    super('REPO_PATH_INVALID', `${reason}: ${path}`);
    this.name = 'RepoPathInvalidError';
    this.path = path;
  }
}

export class CloneJobNotFoundError extends RepoServiceError {
  readonly jobId: string;

  constructor(jobId: string) {
    super('CLONE_JOB_NOT_FOUND', `Clone job not found: ${jobId}`);
    this.name = 'CloneJobNotFoundError';
    this.jobId = jobId;
  }
}
