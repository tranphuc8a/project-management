/**
 * What a Git operation runs on. A plain string is a project id (the original `/projects/:id/git`
 * API); `{ repoId }` is a registered repository, which may or may not belong to a project. Only
 * repository targets are strict: fetch, pull and push must name their remote and branch.
 */
export type GitTarget = string | { projectId: string } | { repoId: string };
