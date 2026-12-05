import type { WorkspaceReadinessIssue } from './types';

export class WorkspaceRunNotFoundError extends Error {
  constructor(runId: string) {
    super(`Workspace run not found: ${runId}`);
    this.name = 'WorkspaceRunNotFoundError';
  }
}

/** A start/stop is already in progress for the workspace; wait for it or stop the workspace. */
export class WorkspaceBusyError extends Error {
  readonly workspaceId: string;
  readonly runId: string;
  readonly operation: 'start' | 'stop';

  constructor(workspaceId: string, runId: string, operation: 'start' | 'stop') {
    super(`Workspace ${workspaceId} is busy: a ${operation} run (${runId}) is still in progress.`);
    this.name = 'WorkspaceBusyError';
    this.workspaceId = workspaceId;
    this.runId = runId;
    this.operation = operation;
  }
}

/** Some members cannot be started yet (no action chosen, ...). Nothing was started. */
export class WorkspaceNotReadyError extends Error {
  readonly workspaceId: string;
  readonly issues: readonly WorkspaceReadinessIssue[];

  constructor(workspaceId: string, issues: readonly WorkspaceReadinessIssue[]) {
    super(
      `Workspace ${workspaceId} is not ready to start: ${issues
        .map((issue) => `${issue.memberId} (${issue.code})`)
        .join(', ')}.`,
    );
    this.name = 'WorkspaceNotReadyError';
    this.workspaceId = workspaceId;
    this.issues = issues;
  }
}

export class WorkspaceClosedError extends Error {
  constructor() {
    super('The workspaces service is shutting down.');
    this.name = 'WorkspaceClosedError';
  }
}
