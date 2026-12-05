import type { WorkspaceMemberState, WorkspaceNodeAction, WorkspaceReadinessIssue } from './types';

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

/** The node's current state does not allow the action (409 `WORKSPACE_NODE_ACTION_INVALID`). */
export class WorkspaceNodeActionInvalidError extends Error {
  readonly runId: string;
  readonly memberId: string;
  readonly action: WorkspaceNodeAction;
  readonly state: WorkspaceMemberState;
  /** What the node's state does allow (the menu of `docs/design/15`, 3.3). */
  readonly allowed: readonly WorkspaceNodeAction[];

  constructor(
    runId: string,
    memberId: string,
    action: WorkspaceNodeAction,
    state: WorkspaceMemberState,
    allowed: readonly WorkspaceNodeAction[],
  ) {
    super(`Action "${action}" is not allowed on a member in state "${state}".`);
    this.name = 'WorkspaceNodeActionInvalidError';
    this.runId = runId;
    this.memberId = memberId;
    this.action = action;
    this.state = state;
    this.allowed = allowed;
  }
}

/** The member is not part of the workspace (or of the run). */
export class WorkspaceRunMemberNotFoundError extends Error {
  readonly memberId: string;

  constructor(memberId: string) {
    super(`Workspace run member not found: ${memberId}`);
    this.name = 'WorkspaceRunMemberNotFoundError';
    this.memberId = memberId;
  }
}

/** Only a start run can be retried. */
export class WorkspaceRunNotRetryableError extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super(`Workspace run ${runId} is not a start run: only start runs can be retried.`);
    this.name = 'WorkspaceRunNotRetryableError';
    this.runId = runId;
  }
}
