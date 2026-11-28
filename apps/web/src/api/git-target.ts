/**
 * Git routes exist for both an independent repository (`/repos/:id/git/*`) and, for backwards
 * compatibility, a project (`/projects/:id/git/*`). Every Git screen addresses its repository
 * through a target so the same components serve both.
 */
export type GitTarget = { kind: 'repo' | 'project'; id: string };

/** Base path (relative to `/api/v1`) of the Git routes of a target. */
export function gitBasePath(target: GitTarget): string {
  const root = target.kind === 'repo' ? 'repos' : 'projects';
  return `/${root}/${encodeURIComponent(target.id)}/git`;
}

/** Stable query-key prefix so a mutation can invalidate everything of one repository. */
export function gitKeyPrefix(target: GitTarget): readonly unknown[] {
  return ['git', target.kind, target.id];
}
