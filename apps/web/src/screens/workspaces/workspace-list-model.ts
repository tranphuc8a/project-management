import type { WorkspaceDto } from '@dwp/contracts';
import { compareText } from '../../i18n';

export type WorkspaceSortKey = 'name' | 'updatedAt';

export const isWorkspaceSortKey = (value: string): value is WorkspaceSortKey =>
  value === 'name' || value === 'updatedAt';

/** Name and description contain every word of the search (case-insensitive). */
export function matchesWorkspaceQuery(workspace: WorkspaceDto, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = `${workspace.name} ${workspace.description}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** The server's order when no key is chosen; otherwise a stable sort by the key. */
export function sortWorkspaces(
  items: readonly WorkspaceDto[],
  key: WorkspaceSortKey | null,
  direction: 'asc' | 'desc',
): WorkspaceDto[] {
  if (key === null) return [...items];
  const sign = direction === 'asc' ? 1 : -1;
  return [...items].sort((left, right) => {
    const order =
      key === 'name' ? compareText(left.name, right.name) : left.updatedAt - right.updatedAt;
    return order * sign;
  });
}

/** First characters of an id: enough to tell two workspaces apart in a table. */
export const shortWorkspaceId = (id: string): string => id.slice(0, 8);
