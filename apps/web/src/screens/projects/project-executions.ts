import type { ExecutionDto, ExecutionQueueDto, ExecutionStateDto } from '@dwp/contracts';
import { isActiveState, stateLabel } from '../executions/execution-state';

/** Every queued/starting/running execution that belongs to one project (running ones first). */
export function activeExecutionsOf(
  queue: ExecutionQueueDto | undefined,
  projectId: string,
): ExecutionDto[] {
  if (!queue) return [];
  return [...queue.running, ...queue.queued].filter(
    (execution) => execution.projectId === projectId && isActiveState(execution.state),
  );
}

/** The active execution of each action; the server allows at most one per action. */
export function activeByAction(executions: readonly ExecutionDto[]): Map<string, ExecutionDto> {
  const result = new Map<string, ExecutionDto>();
  for (const execution of executions) {
    if (!result.has(execution.actionId)) result.set(execution.actionId, execution);
  }
  return result;
}

/**
 * Applies a freshly known execution to the cached queue: removes the previous entry and adds it
 * back when it is still active. Returns `undefined` while the queue was never loaded.
 */
export function upsertInQueue(
  queue: ExecutionQueueDto | undefined,
  execution: ExecutionDto,
): ExecutionQueueDto | undefined {
  if (!queue) return undefined;
  const keep = (item: ExecutionDto) => item.id !== execution.id;
  const queued = queue.queued.filter(keep);
  const running = queue.running.filter(keep);
  if (execution.state === 'queued') queued.push(execution);
  else if (execution.state === 'starting' || execution.state === 'running') running.push(execution);
  return { queued, running };
}

/** Why the Run button of an action is disabled, or `null` when it can be started. */
export function runBlockReason(execution: ExecutionDto | undefined): string | null {
  if (!execution || !isActiveState(execution.state)) return null;
  return execution.state === 'queued'
    ? 'Action này đang trong hàng đợi; chờ tới lượt chạy hoặc hủy trước khi chạy lại.'
    : `Action này ${stateLabel(execution.state)}; chờ kết thúc hoặc Stop trước khi chạy lại.`;
}

export type ExecutionChoice = { id: string; actionName: string; state: ExecutionStateDto };

/**
 * Executions the project panel can show: every active one, then the extra ones (the latest run
 * started from this screen and the one the user picked) so their results stay readable after
 * they finish. Duplicates are dropped; the first occurrence wins.
 */
export function executionChoices(
  active: readonly ExecutionDto[],
  ...extras: Array<ExecutionChoice | undefined>
): ExecutionChoice[] {
  const choices = active.map(({ id, actionName, state }) => ({ id, actionName, state }));
  for (const extra of extras) {
    if (extra && !choices.some((choice) => choice.id === extra.id)) choices.push(extra);
  }
  return choices;
}

/** The user's pick if still offered, else the tracked execution, else the first choice. */
export function resolveSelectedId(
  choices: readonly ExecutionChoice[],
  selectedId: string | undefined,
  trackedId: string | undefined,
): string | undefined {
  const has = (id: string | undefined) => id !== undefined && choices.some((c) => c.id === id);
  if (has(selectedId)) return selectedId;
  if (has(trackedId)) return trackedId;
  return choices[0]?.id;
}
