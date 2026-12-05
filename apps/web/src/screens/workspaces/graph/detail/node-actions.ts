import type {
  CancelWorkspaceRunRequest,
  RetryWorkspaceRunRequest,
  RunWorkspaceMemberRequest,
  StopWorkspaceMemberRequest,
  WorkspaceNodeActionName,
  WorkspaceNodeActionRequest,
  WorkspaceRunStatusDto,
} from '@dwp/contracts';
import type { NodeVisualState } from '../node-state';

// Which actions a node offers in which state (docs/design/15 §3.3, as the scheduler enforces it in
// `ALLOWED`), the payloads they send and the nodes they touch. Pure: the menu, the detail panel and
// the table of the List tab share these rules and the unit tests pin them.

/** Everything a node can be asked to do from the UI. */
export type NodeCommand =
  | 'run'
  | 'run_with_dependencies'
  | 'run_with_dependents'
  | 'retry'
  | 'retry_now'
  | 'retry_branch'
  | 'cancel'
  | 'skip'
  | 'mark_success'
  | 'stop_member'
  | 'open_output'
  | 'open_terminal'
  | 'open_project'
  | 'copy_id';

/** Commands of the run bar (about the whole run, not one node). */
export type RunCommand = 'retry_failed' | 'retry_all' | 'cancel_run';

export const NODE_COMMANDS: readonly NodeCommand[] = [
  'run',
  'run_with_dependencies',
  'run_with_dependents',
  'retry',
  'retry_now',
  'retry_branch',
  'cancel',
  'skip',
  'mark_success',
  'stop_member',
  'open_output',
  'open_terminal',
  'open_project',
  'copy_id',
];

/** Why a command that applies to the node's state is switched off for now. */
export type DisabledReason = 'busy' | 'oldRun' | 'cancelled' | 'noAction' | 'runActive';

export type CommandItem = {
  command: NodeCommand;
  enabled: boolean;
  reason?: DisabledReason;
  /** Gets a confirmation dialog before anything is sent. */
  confirm: boolean;
  danger: boolean;
  /** `rerun` wording for a node that already ran. */
  again: boolean;
};

/** What the rules need to know about one node (built from the store view or from a run DTO). */
export type ActionContext = {
  state: NodeVisualState;
  /** Where `state` came from: the run's own entry or the live status (outside a run). */
  source: 'run' | 'live' | 'none';
  executionId: string | null;
  /** The member has a saved action to run. */
  hasAction: boolean;
  /** The run the state belongs to; null when there is none. */
  run: {
    id: string;
    status: WorkspaceRunStatusDto;
    operation: 'start' | 'stop';
    /** The newest run of the workspace: only its nodes take node actions. */
    isLatest: boolean;
  } | null;
  /** A run (any) is in progress in the workspace now. */
  activeRunId: string | null;
};

const SKIPPABLE: ReadonlySet<NodeVisualState> = new Set([
  'pending',
  'queued',
  'retrying',
  'failed',
  'blocked',
]);
const CANCELLABLE: ReadonlySet<NodeVisualState> = new Set([
  'queued',
  'starting',
  'running',
  'retrying',
]);
const RERUNNABLE: ReadonlySet<NodeVisualState> = new Set([
  'idle',
  'unconfigured',
  'stopped',
  'succeeded',
  'failed',
  'skipped',
]);
const RERUN_WITH_NEIGHBOURS: ReadonlySet<NodeVisualState> = new Set([...RERUNNABLE, 'blocked']);
const STOPPABLE: ReadonlySet<NodeVisualState> = new Set([
  'queued',
  'starting',
  'running',
  'retrying',
]);

/** Actions that change the outcome by hand and so ask first (and write the audit trail). */
export const AUDITED: ReadonlySet<NodeCommand> = new Set(['skip', 'mark_success']);

/** The commands that open a dialog before they act. */
export function needsConfirm(command: NodeCommand): boolean {
  return (
    command === 'skip' ||
    command === 'mark_success' ||
    command === 'stop_member' ||
    command === 'retry_branch'
  );
}

/**
 * The commands to offer for a node, in menu order. A command that does not apply to the state is
 * absent (hidden, never just greyed); one that applies but cannot run now carries a `reason`.
 */
export function nodeCommands(ctx: ActionContext): CommandItem[] {
  const items: CommandItem[] = [];
  const { state, run } = ctx;
  const runBound = ctx.source === 'run' && run !== null && run.operation === 'start';
  const add = (
    command: NodeCommand,
    options: { reason?: DisabledReason | null; danger?: boolean; again?: boolean } = {},
  ): void => {
    items.push({
      command,
      enabled: !options.reason,
      ...(options.reason ? { reason: options.reason } : {}),
      confirm: needsConfirm(command),
      danger: options.danger === true,
      again: options.again === true,
    });
  };
  const runBlock = (): DisabledReason | null => {
    if (!run) return null;
    if (run.status === 'cancelled') return 'cancelled';
    if (!run.isLatest) return 'oldRun';
    if (ctx.activeRunId !== null && ctx.activeRunId !== run.id) return 'busy';
    return null;
  };

  // Run (this node / with what it needs / with what needs it): outside any run in progress.
  const runReason = (): DisabledReason | null =>
    !ctx.hasAction ? 'noAction' : ctx.activeRunId !== null ? 'busy' : null;
  const again = state === 'succeeded' || state === 'failed' || state === 'skipped';
  if (RERUNNABLE.has(state)) add('run', { reason: runReason(), again });
  if (RERUN_WITH_NEIGHBOURS.has(state)) {
    add('run_with_dependencies', { reason: runReason() });
    add('run_with_dependents', { reason: runReason() });
  }

  if (runBound) {
    const block = runBlock();
    if (state === 'failed') add('retry', { reason: block });
    if (state === 'retrying') add('retry_now', { reason: block });
    if (state === 'failed' || state === 'blocked' || state === 'skipped') {
      // A branch retry makes a new run: only once this one is over.
      add('retry_branch', {
        reason:
          run.status === 'in_progress' ? 'runActive' : ctx.activeRunId !== null ? 'busy' : null,
      });
    }
    // A node of a finished run has nothing left to cancel: stopping it is `stop_member`.
    if (CANCELLABLE.has(state) && run.status === 'in_progress') add('cancel', { reason: block });
    if (SKIPPABLE.has(state)) add('skip', { reason: block, danger: true });
    if (state === 'failed' || state === 'retrying') {
      add('mark_success', { reason: block, danger: true });
    }
  }
  if (STOPPABLE.has(state)) add('stop_member', { danger: true });
  if (ctx.executionId !== null) add('open_output');
  add('open_terminal');
  add('open_project');
  add('copy_id');
  return items;
}

/** The commands of one group for the panel's action row (the rest live in the menu). */
export function primaryCommands(items: readonly CommandItem[]): CommandItem[] {
  const first = ['retry', 'retry_now', 'run', 'cancel', 'skip', 'mark_success'] as const;
  return items.filter((item) => (first as readonly string[]).includes(item.command));
}

/** True when a key press `R` on a focused node should retry it right away. */
export function canRetryNow(ctx: ActionContext): boolean {
  return nodeCommands(ctx).some(
    (item) => (item.command === 'retry' || item.command === 'retry_now') && item.enabled,
  );
}

// --- payloads -------------------------------------------------------------------------------------

const NODE_ACTION: Partial<Record<NodeCommand, WorkspaceNodeActionName>> = {
  retry: 'retry',
  retry_now: 'retry_now',
  skip: 'skip',
  cancel: 'cancel',
  mark_success: 'mark_success',
};

/** True for the commands answered by `POST .../nodes/:memberId/actions`. */
export function isNodeAction(command: NodeCommand): boolean {
  return NODE_ACTION[command] !== undefined;
}

/** Body of `POST .../nodes/:memberId/actions`; only `skip`/`mark_success` carry a reason. */
export function nodeActionRequest(
  command: NodeCommand,
  reason?: string,
): WorkspaceNodeActionRequest | null {
  const action = NODE_ACTION[command];
  if (!action) return null;
  const text = reason?.trim();
  return AUDITED.has(command) && text ? { action, reason: text.slice(0, 500) } : { action };
}

export function runMemberRequest(command: NodeCommand): RunWorkspaceMemberRequest | null {
  switch (command) {
    case 'run':
      return {};
    case 'run_with_dependencies':
      return { withDependencies: true };
    case 'run_with_dependents':
      return { withDependents: true };
    default:
      return null;
  }
}

export function stopMemberRequest(): StopWorkspaceMemberRequest {
  return { cascade: true };
}

export function retryRunRequest(
  command: 'retry_branch' | 'retry_failed' | 'retry_all',
  memberId?: string,
): RetryWorkspaceRunRequest {
  if (command === 'retry_branch') {
    return { mode: 'branch', memberIds: memberId ? [memberId] : [] };
  }
  return { mode: command === 'retry_all' ? 'all' : 'failed' };
}

export function cancelRunRequest(stopStarted: boolean): CancelWorkspaceRunRequest {
  return { stopStarted };
}

// --- affected nodes -------------------------------------------------------------------------------

/** Members that depend on `id`, directly or through others (the nodes a decision on `id` reaches). */
export function transitiveDependents(
  id: string,
  dependencies: readonly { memberId: string; dependsOnMemberId: string }[],
): string[] {
  const direct = new Map<string, string[]>();
  for (const edge of dependencies) {
    const list = direct.get(edge.dependsOnMemberId);
    if (list) list.push(edge.memberId);
    else direct.set(edge.dependsOnMemberId, [edge.memberId]);
  }
  const seen = new Set<string>();
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const next of direct.get(current) ?? []) {
      if (seen.has(next) || next === id) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return [...seen];
}

/**
 * The other nodes a command reaches, for the dialog: what a skip may skip or release, what a stop
 * stops first, what a branch retry runs again (what already succeeded stays).
 */
export function affectedNodes(
  command: NodeCommand,
  id: string,
  dependencies: readonly { memberId: string; dependsOnMemberId: string }[],
  stateOf: (memberId: string) => NodeVisualState | undefined,
): string[] {
  const dependents = transitiveDependents(id, dependencies);
  switch (command) {
    case 'skip':
    case 'stop_member':
      return dependents;
    case 'mark_success':
      return dependencies.filter((edge) => edge.dependsOnMemberId === id).map((e) => e.memberId);
    case 'retry_branch':
      return dependents.filter((member) => stateOf(member) !== 'succeeded');
    default:
      return [];
  }
}

// --- error classification -------------------------------------------------------------------------

export type ActionErrorKind = 'invalid_state' | 'busy' | 'gone' | 'other';

/** Coarse class of an API failure of a node action (drives the hint, not the wording). */
export function classifyActionError(
  status: number | null,
  errorCode: string | null,
): ActionErrorKind {
  if (errorCode === 'WORKSPACE_NODE_ACTION_INVALID') return 'invalid_state';
  if (errorCode === 'WORKSPACE_BUSY' || errorCode === 'ACTION_ALREADY_ACTIVE') return 'busy';
  if (status === 404) return 'gone';
  return 'other';
}
