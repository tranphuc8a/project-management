/**
 * Execution state machine (pure).
 *
 * Valid transitions:
 *   pending  -> queued | starting | cancelled
 *   queued   -> starting | cancelled
 *   starting -> running | failed | cancelled
 *   running  -> succeeded | failed | cancelled | timed_out
 *   succeeded | failed | cancelled | timed_out -> (terminal, no transitions)
 */
export type ExecutionState =
  | 'pending'
  | 'queued'
  | 'starting'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out';

export type TerminalExecutionState = 'succeeded' | 'failed' | 'cancelled' | 'timed_out';

const TRANSITIONS: Readonly<Record<ExecutionState, readonly ExecutionState[]>> = {
  pending: ['queued', 'starting', 'cancelled'],
  queued: ['starting', 'cancelled'],
  starting: ['running', 'failed', 'cancelled'],
  running: ['succeeded', 'failed', 'cancelled', 'timed_out'],
  succeeded: [],
  failed: [],
  cancelled: [],
  timed_out: [],
};

export class InvalidExecutionTransitionError extends Error {
  readonly from: ExecutionState;
  readonly to: ExecutionState;

  constructor(from: ExecutionState, to: ExecutionState) {
    super(`Invalid execution transition: ${from} -> ${to}`);
    this.name = 'InvalidExecutionTransitionError';
    this.from = from;
    this.to = to;
  }
}

export function isTerminalState(state: ExecutionState): state is TerminalExecutionState {
  return TRANSITIONS[state].length === 0;
}

export function canTransition(from: ExecutionState, to: ExecutionState): boolean {
  const allowed = TRANSITIONS[from] as readonly ExecutionState[] | undefined;
  return allowed?.includes(to) ?? false;
}

/** Returns `to` when the transition is valid, otherwise throws. */
export function transition(from: ExecutionState, to: ExecutionState): ExecutionState {
  if (!canTransition(from, to)) throw new InvalidExecutionTransitionError(from, to);
  return to;
}
