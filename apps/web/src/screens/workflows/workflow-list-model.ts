import type { WorkflowDto } from '@dwp/contracts';

/** First characters of an id: enough to tell two workflows or runs apart in a table. */
export const shortId = (id: string): string => id.slice(0, 8);

/** Search over the loaded workflows: every word must appear in the name or the description. */
export function matchesWorkflowQuery(workflow: WorkflowDto, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = `${workflow.name} ${workflow.description}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}
