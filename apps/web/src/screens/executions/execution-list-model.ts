import type { ExecutionDto } from '@dwp/contracts';
import { describeCommand } from './execution-state';

/** First characters of an id: enough to tell two executions apart in a table. */
export const shortId = (id: string): string => id.slice(0, 8);

/**
 * Search inside the loaded page of the history (the server filters by project and state only):
 * action, project, command, state, signal and id, case-insensitive, every word must match.
 */
export function matchesExecutionQuery(
  execution: ExecutionDto,
  query: string,
  projectName: (id: string) => string,
): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [
    execution.actionName,
    projectName(execution.projectId),
    describeCommand(execution.command),
    execution.state,
    execution.signal ?? '',
    execution.id,
  ]
    .join(' ')
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}
