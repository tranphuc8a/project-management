import type {
  WorkspaceMemberLiveStateDto,
  WorkspaceMemberStateDto,
  WorkspaceMemberStatusDto,
  WorkspaceRunMemberDto,
  WorkspaceRunReasonCodeDto,
} from '@dwp/contracts';
import { translate } from '../../../i18n';
import { translateMemberReason, memberStateDisplay, liveStateDisplay } from '../workspace-model';
import type { StateDisplay } from '../workspace-model';

// What one node of the canvas shows (docs/design/15-workspace-dag.md §5.2/§5.4): the state of the
// member in a run when a run is being watched, else its live state with the result of the last
// run for what is not running. Pure: the realtime store and the components share these rules.

export type NodeVisualState = WorkspaceMemberStateDto | 'idle' | 'unconfigured';

export type NodeView = {
  state: NodeVisualState;
  /** Where `state` came from: a run snapshot/event, the live status, or nothing known yet. */
  source: 'run' | 'live' | 'none';
  attempt: number;
  maxAttempts: number;
  /** When the next attempt starts (state `retrying`). */
  nextRetryAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  /** The failure was tolerated (`onError: 'continue'`). */
  tolerated: boolean;
  /** The outcome was set by hand (mark success, skip). */
  overridden: boolean;
  reason: string | null;
  reasonCode: WorkspaceRunReasonCodeDto | undefined;
  reasonParams: Record<string, string | number> | undefined;
  blockedBy: readonly string[];
  executionId: string | null;
  /** Version used to ignore a snapshot older than what the node already shows. */
  updatedAt: number;
};

export const EMPTY_VIEW: NodeView = Object.freeze({
  state: 'idle',
  source: 'none',
  attempt: 0,
  maxAttempts: 1,
  nextRetryAt: null,
  startedAt: null,
  endedAt: null,
  tolerated: false,
  overridden: false,
  reason: null,
  reasonCode: undefined,
  reasonParams: undefined,
  blockedBy: [],
  executionId: null,
  updatedAt: 0,
});

/** `run` shows each member's state in the watched run; `live` the real state, run result behind it. */
export type ViewMode = 'run' | 'live';

/** Members whose last run result is worth showing while they are not running now. */
const RESULT_STATES: ReadonlySet<WorkspaceMemberStateDto> = new Set([
  'failed',
  'blocked',
  'skipped',
  'succeeded',
  'stopped',
]);

function fromRun(member: WorkspaceRunMemberDto): NodeView {
  return {
    state: member.state,
    source: 'run',
    attempt: member.attempt,
    maxAttempts: member.maxAttempts,
    nextRetryAt: member.nextRetryAt,
    startedAt: member.startedAt,
    endedAt: member.endedAt,
    tolerated: member.tolerated,
    overridden: member.overridden,
    reason: member.reason,
    reasonCode: member.reasonCode,
    reasonParams: member.reasonParams,
    blockedBy: member.blockedBy,
    executionId: member.executionId,
    updatedAt: member.updatedAt,
  };
}

/**
 * The view of one member. In `run` mode the run member decides (live state only when the run does
 * not mention the member). In `live` mode a running/starting member is shown as such even if the
 * run said otherwise; an idle member keeps the result of the last run (failed, blocked, ...) so a
 * failure does not vanish from the canvas when the run ends.
 */
export function resolveNodeView(input: {
  runMember: WorkspaceRunMemberDto | undefined;
  live: Pick<WorkspaceMemberStatusDto, 'state' | 'executionId'> | undefined;
  mode: ViewMode;
}): NodeView {
  const { runMember, live, mode } = input;
  if (mode === 'run' && runMember) return fromRun(runMember);
  if (live) {
    if (live.state === 'running' || live.state === 'starting') {
      const base = runMember && runMember.state === live.state ? fromRun(runMember) : EMPTY_VIEW;
      return {
        ...base,
        state: live.state,
        source: 'live',
        executionId: live.executionId ?? base.executionId,
      };
    }
    if (live.state === 'unconfigured')
      return { ...EMPTY_VIEW, state: 'unconfigured', source: 'live' };
    if (runMember && RESULT_STATES.has(runMember.state)) return fromRun(runMember);
    return { ...EMPTY_VIEW, state: 'idle', source: 'live', executionId: live.executionId };
  }
  if (runMember) return fromRun(runMember);
  return EMPTY_VIEW;
}

/** Field-by-field equality, so a snapshot that changes nothing does not re-render a node. */
export function viewsEqual(a: NodeView, b: NodeView): boolean {
  if (a === b) return true;
  return (
    a.state === b.state &&
    a.source === b.source &&
    a.attempt === b.attempt &&
    a.maxAttempts === b.maxAttempts &&
    a.nextRetryAt === b.nextRetryAt &&
    a.startedAt === b.startedAt &&
    a.endedAt === b.endedAt &&
    a.tolerated === b.tolerated &&
    a.overridden === b.overridden &&
    a.reason === b.reason &&
    a.reasonCode === b.reasonCode &&
    a.executionId === b.executionId &&
    a.updatedAt === b.updatedAt &&
    a.blockedBy.length === b.blockedBy.length &&
    a.blockedBy.every((id, index) => id === b.blockedBy[index]) &&
    JSON.stringify(a.reasonParams) === JSON.stringify(b.reasonParams)
  );
}

/** Icon/colour/label of a state through the shared status tokens (never colour alone). */
export function viewDisplay(state: NodeVisualState): StateDisplay {
  if (state === 'idle' || state === 'unconfigured') {
    return liveStateDisplay(state as WorkspaceMemberLiveStateDto);
  }
  return memberStateDisplay(state);
}

/** True while the member is moving: its card shows a clock or a countdown. */
export function isMovingState(state: NodeVisualState): boolean {
  return (
    state === 'starting' || state === 'running' || state === 'retrying' || state === 'stopping'
  );
}

/** Reasons the engine added with the DAG (docs/design/15 §3.4); older codes use `ws.reason.*`. */
const DAG_REASONS = new Set<string>([
  'condition_not_met',
  'fail_fast',
  'disabled',
  'manually_skipped',
  'marked_success',
  'retries_exhausted',
  'retry_scheduled',
  'interrupted',
  'slot_wait',
]);

/** The words of a node's reason, from the stable code (the English server text is a fallback). */
export function nodeReasonText(
  view: Pick<NodeView, 'reason' | 'reasonCode' | 'reasonParams'>,
): string | null {
  if (view.reasonCode && DAG_REASONS.has(view.reasonCode)) {
    const params = view.reasonParams ?? {};
    switch (view.reasonCode) {
      case 'condition_not_met':
        return translate('wsdag.reason.condition_not_met');
      case 'fail_fast':
        return translate('wsdag.reason.fail_fast');
      case 'disabled':
        return translate('wsdag.reason.disabled');
      case 'manually_skipped':
        return translate('wsdag.reason.manually_skipped');
      case 'marked_success':
        return translate('wsdag.reason.marked_success');
      case 'retries_exhausted':
        return translate('wsdag.reason.retries_exhausted', { attempts: params.attempts ?? 0 });
      case 'retry_scheduled':
        return translate('wsdag.reason.retry_scheduled', {
          attempt: params.attempt ?? 0,
          seconds: Math.max(0, Math.round(Number(params.delayMs ?? 0) / 1000)),
        });
      case 'interrupted':
        return translate('wsdag.reason.interrupted');
      case 'slot_wait':
        return translate('wsdag.reason.slot_wait');
      default:
        break;
    }
  }
  return translateMemberReason({
    reason: view.reason,
    ...(view.reasonCode !== undefined ? { reasonCode: view.reasonCode } : {}),
    ...(view.reasonParams !== undefined ? { reasonParams: view.reasonParams } : {}),
  });
}

/** Whole seconds until `at` (never negative); null when there is no countdown. */
export function secondsUntil(at: number | null, now: number): number | null {
  if (at === null) return null;
  return Math.max(0, Math.ceil((at - now) / 1000));
}

/**
 * `run`: show the states inside the run the user watches (an active run, or an older one picked
 * from the history). `live`: the real state, with the last run's result behind it.
 */
export function chooseViewMode(
  run: { id: string; status: string } | null,
  latestRun: { id: string } | null,
): ViewMode {
  if (!run) return 'live';
  if (run.status === 'in_progress') return 'run';
  return latestRun && run.id !== latestRun.id ? 'run' : 'live';
}
