import { z } from 'zod';
import {
  GitCommitSummarySchema,
  GitConfirmationSchema,
  GitConflictKindSchema,
  GitConflictResolutionSchema,
  GitDiffFileSchema,
  GitMergeStrategySchema,
  GitRebaseOnConflictSchema,
  GitRebaseTodoSchema,
  GitRepoStateSchema,
  GitResetModeSchema,
} from './git';

/**
 * Advanced Git (T078): commit graph, commit detail, comparison, reflog, stash, conflicts and the
 * request bodies of the advanced write routes. Contract: `docs/21-git-advanced-contract.md`.
 * Operation-level requests (`GitOperationRequestSchema`) and the repo state live in `./git`.
 */

const RefSchema = z.string().trim().min(1).max(255);
const PathSchema = z.string().min(1).max(4096);
const booleanQuery = z.union([
  z.boolean(),
  z.enum(['true', 'false']).transform((v) => v === 'true'),
]);

// ---------------------------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------------------------

export const GitGraphRefSchema = z.object({
  /** Short name: `main`, `origin/main`, `v1.0`; `HEAD` for the HEAD pointer. */
  name: z.string(),
  fullName: z.string(),
  kind: z.enum(['head', 'branch', 'remote', 'tag']),
  /** The branch HEAD points at. */
  current: z.boolean(),
});
export type GitGraphRef = z.infer<typeof GitGraphRefSchema>;

export const GitGraphCommitSchema = z.object({
  sha: z.string(),
  shortSha: z.string(),
  parents: z.array(z.string()),
  authorName: z.string(),
  authorEmail: z.string(),
  authoredAt: z.string(),
  committedAt: z.string(),
  subject: z.string(),
  refs: z.array(GitGraphRefSchema),
  /** Column of this commit's node (0 = leftmost). */
  lane: z.number().int().min(0),
  /** For every parent (same order): the column its edge continues in below this row. */
  parentLanes: z.array(z.number().int().min(0)),
  /** Columns whose edge passes straight through this row. */
  passLanes: z.array(z.number().int().min(0)),
  /** Other columns whose edge comes in from above and ends at this node. */
  mergeLanes: z.array(z.number().int().min(0)),
  /**
   * Files / lines changed against the first parent. Present only when the request asked for it
   * (`stats=true`); `null` when git gave none (an empty commit, a merge without changes).
   */
  stats: z
    .object({
      files: z.number().int().min(0),
      additions: z.number().int().min(0),
      deletions: z.number().int().min(0),
    })
    .nullable()
    .optional(),
});
export type GitGraphCommit = z.infer<typeof GitGraphCommitSchema>;

export const GitGraphSchema = z.object({
  commits: z.array(GitGraphCommitSchema),
  hasMore: z.boolean(),
  /** Pass as `cursor` to continue with the same lanes; `null` on the last page. */
  nextCursor: z.string().nullable(),
  limit: z.number().int(),
  offset: z.number().int(),
  /** Widest number of columns used by this page. */
  laneCount: z.number().int().min(0),
  head: z.string().nullable(),
  branch: z.string().nullable(),
  /** The refs changed since `cursor` was issued: reload from the first page. */
  stale: z.boolean(),
});
export type GitGraph = z.infer<typeof GitGraphSchema>;

export const GIT_GRAPH_MAX_LIMIT = 500;
export const GIT_GRAPH_MAX_OFFSET = 200_000;

const listQuery = z
  .union([z.string(), z.array(z.string())])
  .transform((value) =>
    (Array.isArray(value) ? value : value.split(','))
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  )
  .pipe(z.array(RefSchema).max(50));

export const GitGraphQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(GIT_GRAPH_MAX_LIMIT).default(200),
  offset: z.coerce.number().int().min(0).max(GIT_GRAPH_MAX_OFFSET).default(0),
  cursor: z.string().min(1).max(4096).optional(),
  /** Branch names (comma separated or repeated): only history reachable from them. */
  branches: listQuery.optional(),
  /** Every local and remote branch and tag, plus HEAD. */
  all: booleanQuery.default(false),
  /** Adds `stats` (files, additions, deletions) to every commit; costs one `--shortstat` pass. */
  stats: booleanQuery.default(false),
  /** `git log --since`: an ISO date or a relative date such as `2 weeks ago`. */
  since: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9][A-Za-z0-9 :.,+_-]*$/, 'Invalid date.')
    .optional(),
});
export type GitGraphQuery = z.infer<typeof GitGraphQuerySchema>;

// ---------------------------------------------------------------------------------------------
// Commit detail, comparison
// ---------------------------------------------------------------------------------------------

export const GitDiffStatsSchema = z.object({
  files: z.number().int().min(0),
  additions: z.number().int().min(0),
  deletions: z.number().int().min(0),
});
export type GitDiffStats = z.infer<typeof GitDiffStatsSchema>;

export const GitCommitDetailSchema = z.object({
  sha: z.string(),
  shortSha: z.string(),
  parents: z.array(z.string()),
  authorName: z.string(),
  authorEmail: z.string(),
  authoredAt: z.string(),
  committerName: z.string(),
  committerEmail: z.string(),
  committedAt: z.string(),
  subject: z.string(),
  /** Message after the subject line. */
  body: z.string(),
  refs: z.array(GitGraphRefSchema),
  /** Changes against the first parent (the empty tree for a root commit). */
  files: z.array(GitDiffFileSchema),
  stats: GitDiffStatsSchema,
  /** Unified diff, cut at 256 KB; limited to `path` when one was asked for. */
  patch: z.string(),
  truncated: z.boolean(),
  path: z.string().nullable(),
});
export type GitCommitDetail = z.infer<typeof GitCommitDetailSchema>;

export const GitCommitDetailQuerySchema = z.object({ path: PathSchema.optional() });
export type GitCommitDetailQuery = z.infer<typeof GitCommitDetailQuerySchema>;

export const GitCompareQuerySchema = z.object({
  base: RefSchema,
  head: RefSchema,
  path: PathSchema.optional(),
  /** Compare `head` with the merge base (`base...head`) instead of with `base` itself. */
  threeDot: booleanQuery.default(false),
});
export type GitCompareQuery = z.infer<typeof GitCompareQuerySchema>;

export const GitCompareSchema = z.object({
  base: z.string(),
  head: z.string(),
  baseSha: z.string(),
  headSha: z.string(),
  mergeBase: z.string().nullable(),
  /** Commits only on `head` / only on `base`. */
  ahead: z.number().int().min(0),
  behind: z.number().int().min(0),
  /** Commits only on `head`, newest first, at most 200. */
  commits: z.array(GitCommitSummarySchema),
  files: z.array(GitDiffFileSchema),
  stats: GitDiffStatsSchema,
  patch: z.string(),
  truncated: z.boolean(),
  path: z.string().nullable(),
  threeDot: z.boolean(),
});
export type GitCompare = z.infer<typeof GitCompareSchema>;

// ---------------------------------------------------------------------------------------------
// Reflog, stash, blame
// ---------------------------------------------------------------------------------------------

export const GitReflogEntrySchema = z.object({
  /** Position in this reflog (0 = newest): `<ref>@{index}`. */
  index: z.number().int().min(0),
  selector: z.string(),
  sha: z.string(),
  shortSha: z.string(),
  /** Kind of change: `commit`, `commit (amend)`, `reset`, `checkout`, `rebase (finish)`, `merge`, ... */
  action: z.string(),
  message: z.string(),
  /** ISO 8601 time of the entry. */
  at: z.string(),
});
export type GitReflogEntry = z.infer<typeof GitReflogEntrySchema>;

export const GitReflogSchema = z.object({
  ref: z.string(),
  entries: z.array(GitReflogEntrySchema),
  hasMore: z.boolean(),
});
export type GitReflog = z.infer<typeof GitReflogSchema>;

export const GitReflogQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  ref: RefSchema.optional(),
});
export type GitReflogQuery = z.infer<typeof GitReflogQuerySchema>;

export const GitStashEntrySchema = z.object({
  index: z.number().int().min(0),
  selector: z.string(),
  sha: z.string(),
  message: z.string(),
  /** Branch the stash was made on, when git recorded it. */
  branch: z.string().nullable(),
  createdAt: z.string(),
});
export type GitStashEntry = z.infer<typeof GitStashEntrySchema>;

export const GitStashDetailSchema = z.object({
  entry: GitStashEntrySchema,
  files: z.array(GitDiffFileSchema),
  stats: GitDiffStatsSchema,
  patch: z.string(),
  truncated: z.boolean(),
  /** Untracked files stored with `includeUntracked`. */
  untracked: z.array(z.string()),
});
export type GitStashDetail = z.infer<typeof GitStashDetailSchema>;

export const GitBlameLineSchema = z.object({
  line: z.number().int().min(1),
  sha: z.string(),
  shortSha: z.string(),
  author: z.string(),
  authoredAt: z.string(),
  summary: z.string(),
  content: z.string(),
});
export type GitBlameLine = z.infer<typeof GitBlameLineSchema>;

export const GitBlameSchema = z.object({
  path: z.string(),
  rev: z.string(),
  lines: z.array(GitBlameLineSchema),
  truncated: z.boolean(),
});
export type GitBlame = z.infer<typeof GitBlameSchema>;

export const GitBlameQuerySchema = z.object({ path: PathSchema, rev: RefSchema.optional() });
export type GitBlameQuery = z.infer<typeof GitBlameQuerySchema>;

// ---------------------------------------------------------------------------------------------
// Conflicts
// ---------------------------------------------------------------------------------------------

export const GitConflictSideSchema = z.object({
  exists: z.boolean(),
  sha: z.string().nullable(),
  mode: z.string().nullable(),
  binary: z.boolean(),
  truncated: z.boolean(),
  /** `null` when the side does not exist, is binary, or is too large. */
  content: z.string().nullable(),
});
export type GitConflictSide = z.infer<typeof GitConflictSideSchema>;

export const GitConflictMergedSchema = z.object({
  exists: z.boolean(),
  binary: z.boolean(),
  truncated: z.boolean(),
  /** The working-tree file, with `<<<<<<<` markers while unresolved. */
  content: z.string().nullable(),
  hasMarkers: z.boolean(),
});
export type GitConflictMerged = z.infer<typeof GitConflictMergedSchema>;

export const GitConflictFileSchema = z.object({
  path: z.string(),
  /** Two-letter porcelain code (`UU`, `AA`, `DD`, `AU`, `UA`, `DU`, `UD`). */
  code: z.string().length(2),
  kind: GitConflictKindSchema,
  base: GitConflictSideSchema,
  ours: GitConflictSideSchema,
  theirs: GitConflictSideSchema,
  merged: GitConflictMergedSchema,
});
export type GitConflictFile = z.infer<typeof GitConflictFileSchema>;

export const GitConflictsSchema = z.object({
  repoState: GitRepoStateSchema,
  count: z.number().int().min(0),
  files: z.array(GitConflictFileSchema),
});
export type GitConflicts = z.infer<typeof GitConflictsSchema>;

/** Short form carried in `CONFLICTS` errors. */
export const GitConflictSummarySchema = z.object({
  path: z.string(),
  code: z.string(),
  kind: GitConflictKindSchema,
});
export type GitConflictSummary = z.infer<typeof GitConflictSummarySchema>;

// ---------------------------------------------------------------------------------------------
// Request bodies of the advanced write routes
// ---------------------------------------------------------------------------------------------

export const GitMergeRequestSchema = z.object({
  ref: RefSchema,
  strategy: GitMergeStrategySchema.default('default'),
  message: z.string().max(10_000).optional(),
  squash: z.boolean().default(false),
});
export type GitMergeRequest = z.infer<typeof GitMergeRequestSchema>;

export const GitCherryPickRequestSchema = z.object({
  shas: z.array(RefSchema).min(1).max(50),
  noCommit: z.boolean().default(false),
  mainline: z.number().int().min(1).max(20).optional(),
});
export type GitCherryPickRequest = z.infer<typeof GitCherryPickRequestSchema>;

export const GitRevertRequestSchema = z.object({
  sha: RefSchema,
  noCommit: z.boolean().default(false),
  mainline: z.number().int().min(1).max(20).optional(),
});
export type GitRevertRequest = z.infer<typeof GitRevertRequestSchema>;

export const GitRebaseStartRequestSchema = z.object({
  onto: RefSchema,
  onConflict: GitRebaseOnConflictSchema.default('stop'),
  confirmation: GitConfirmationSchema.optional(),
});
export type GitRebaseStartRequest = z.infer<typeof GitRebaseStartRequestSchema>;

export const GitRebaseInteractiveRequestSchema = z.object({
  onto: RefSchema,
  todo: GitRebaseTodoSchema,
  onConflict: GitRebaseOnConflictSchema.default('stop'),
  confirmation: GitConfirmationSchema.optional(),
});
export type GitRebaseInteractiveRequest = z.infer<typeof GitRebaseInteractiveRequestSchema>;

export const GitStashPushRequestSchema = z.object({
  message: z.string().max(1000).optional(),
  includeUntracked: z.boolean().default(false),
  keepIndex: z.boolean().default(false),
});
export type GitStashPushRequest = z.infer<typeof GitStashPushRequestSchema>;

export const GitStashIndexRequestSchema = z.object({
  index: z.number().int().min(0).max(10_000),
});
export type GitStashIndexRequest = z.infer<typeof GitStashIndexRequestSchema>;

export const GitStashDropRequestSchema = GitStashIndexRequestSchema.extend({
  confirmation: GitConfirmationSchema.optional(),
});
export type GitStashDropRequest = z.infer<typeof GitStashDropRequestSchema>;

export const GitStashBranchRequestSchema = GitStashIndexRequestSchema.extend({ name: RefSchema });
export type GitStashBranchRequest = z.infer<typeof GitStashBranchRequestSchema>;

export const GitResetModeRequestSchema = z.object({
  ref: RefSchema,
  mode: GitResetModeSchema,
  confirmation: GitConfirmationSchema.optional(),
});
export type GitResetModeRequest = z.infer<typeof GitResetModeRequestSchema>;

export const GitResolveRequestSchema = z
  .object({
    path: PathSchema,
    resolution: GitConflictResolutionSchema,
    /** Required for `manual`: the whole resolved file (UTF-8, at most 2 MB). */
    content: z
      .string()
      .max(2 * 1024 * 1024)
      .optional(),
    /** `false` only saves the text (no `git add`, no marker check). */
    markResolved: z.boolean().default(true),
  })
  .refine((value) => value.resolution !== 'manual' || value.content !== undefined, {
    message: 'content is required for a manual resolution.',
    path: ['content'],
  });
export type GitResolveRequest = z.infer<typeof GitResolveRequestSchema>;
