import type {
  WorkspaceMemberStatusDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
} from '@dwp/contracts';
import type { NodeView } from '../node-state';
import type { RunHeader } from '../run-store';
import type { ActionContext } from './node-actions';

// Builds the `ActionContext` of a node from what each place has at hand: the canvas (a store view
// and the run header), the run table (a run snapshot) and the live status (no run).

export type ContextInput = {
  /** Newest run of the workspace (the only one whose nodes take node actions). */
  latestRunId: string | null;
  /** The run in progress now, whichever it is. */
  activeRunId: string | null;
  /** The member has a saved action to run. */
  hasAction: boolean;
};

type RunLike = Pick<RunHeader, 'id' | 'status' | 'operation'>;

const runOf = (run: RunLike | null, input: ContextInput): ActionContext['run'] =>
  run
    ? {
        id: run.id,
        status: run.status,
        operation: run.operation,
        isLatest: run.id === input.latestRunId,
      }
    : null;

/** From the canvas store: the node's view and the header of the run the canvas watches. */
export function contextFromView(
  view: Pick<NodeView, 'state' | 'source' | 'executionId'>,
  header: RunLike | null,
  input: ContextInput,
): ActionContext {
  return {
    state: view.state,
    source: view.source,
    executionId: view.executionId,
    hasAction: input.hasAction,
    run: runOf(header, input),
    activeRunId: input.activeRunId,
  };
}

/** From a run snapshot (the table of the List tab). */
export function contextFromRunMember(
  member: Pick<WorkspaceRunMemberDto, 'state' | 'executionId'>,
  run: Pick<WorkspaceRunDto, 'id' | 'status' | 'operation'>,
  input: ContextInput,
): ActionContext {
  return {
    state: member.state,
    source: 'run',
    executionId: member.executionId,
    hasAction: input.hasAction,
    run: runOf(run, input),
    activeRunId: input.activeRunId,
  };
}

/** From the live status (no run on show): nothing is bound to a run. */
export function contextFromLive(
  live: Pick<WorkspaceMemberStatusDto, 'state' | 'executionId'>,
  input: ContextInput,
): ActionContext {
  return {
    state: live.state,
    source: 'live',
    executionId: live.executionId,
    hasAction: input.hasAction,
    run: null,
    activeRunId: input.activeRunId,
  };
}

/** Stable text of what decides a node's commands: row memos compare it instead of the object. */
export function contextKey(ctx: ActionContext): string {
  return [
    ctx.state,
    ctx.source,
    ctx.executionId ?? '',
    ctx.hasAction ? 1 : 0,
    ctx.run
      ? `${ctx.run.id}:${ctx.run.status}:${ctx.run.operation}:${ctx.run.isLatest ? 1 : 0}`
      : '',
    ctx.activeRunId ?? '',
  ].join('|');
}
