/** Errors of workspace dependency graphs. Messages name member ids only. */

export class WorkspaceGraphError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceGraphError';
  }
}

export class DuplicateMemberError extends WorkspaceGraphError {
  readonly memberId: string;

  constructor(memberId: string) {
    super(`Member listed twice in the workspace: ${memberId}`);
    this.name = 'DuplicateMemberError';
    this.memberId = memberId;
  }
}

/** A dependency endpoint that is not a member of this workspace. */
export class UnknownMemberError extends WorkspaceGraphError {
  readonly memberId: string;

  constructor(memberId: string) {
    super(`Dependency references a member outside this workspace: ${memberId}`);
    this.name = 'UnknownMemberError';
    this.memberId = memberId;
  }
}

export class SelfDependencyError extends WorkspaceGraphError {
  readonly memberId: string;

  constructor(memberId: string) {
    super(`A member cannot depend on itself: ${memberId}`);
    this.name = 'SelfDependencyError';
    this.memberId = memberId;
  }
}

export class DuplicateDependencyError extends WorkspaceGraphError {
  readonly memberId: string;
  readonly dependsOnMemberId: string;

  constructor(memberId: string, dependsOnMemberId: string) {
    super(`Dependency declared twice: ${memberId} -> ${dependsOnMemberId}`);
    this.name = 'DuplicateDependencyError';
    this.memberId = memberId;
    this.dependsOnMemberId = dependsOnMemberId;
  }
}

export class DependencyCycleError extends WorkspaceGraphError {
  /** Member ids along the cycle following "depends on"; the first id is repeated at the end. */
  readonly cycle: readonly string[];

  constructor(cycle: readonly string[]) {
    super(`Dependency cycle: ${cycle.join(' -> ')}`);
    this.name = 'DependencyCycleError';
    this.cycle = cycle;
  }
}

/** An edge condition that is not one of the known values. */
export class InvalidConditionError extends WorkspaceGraphError {
  readonly memberId: string;
  readonly dependsOnMemberId: string;
  readonly condition: string;

  constructor(memberId: string, dependsOnMemberId: string, condition: string) {
    super(`Member ${memberId} -> ${dependsOnMemberId} has an unknown condition: ${condition}`);
    this.name = 'InvalidConditionError';
    this.memberId = memberId;
    this.dependsOnMemberId = dependsOnMemberId;
    this.condition = condition;
  }
}
