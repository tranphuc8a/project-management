import { z } from 'zod';

/**
 * Every mutating Git operation the portal knows about. The classification (read / safe /
 * destructive) lives in `GIT_OPERATIONS` in `@dwp/modules`; this list is the wire vocabulary.
 */
export const GIT_OPERATION_IDS = [
  'stage',
  'unstage',
  'commit',
  'createBranch',
  'checkout',
  'fetch',
  'pull',
  'push',
  'deleteBranch',
  // Destructive or history-rewriting: always need an explicit confirmation token.
  'checkoutForce',
  'discardChanges',
  'resetHard',
  'cleanUntracked',
  'forcePush',
  'deleteBranchForce',
  'amend',
  'rebase',
] as const;

export const GitOperationIdSchema = z.enum(GIT_OPERATION_IDS);
export type GitOperationId = z.infer<typeof GitOperationIdSchema>;

export const GitErrorCodeSchema = z.enum([
  'NOT_A_REPOSITORY',
  'GIT_UNAVAILABLE',
  'CONFIRMATION_REQUIRED',
  'DIRTY_WORKING_TREE',
  'PATH_NOT_ALLOWED',
  'INVALID_ARGUMENT',
  'NOTHING_TO_COMMIT',
  'REF_NOT_FOUND',
  'REMOTE_NOT_FOUND',
  'OPERATION_FAILED',
  'TIMEOUT',
]);
export type GitErrorCode = z.infer<typeof GitErrorCodeSchema>;

// ---------------------------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------------------------

export const GitChangeKindSchema = z.enum([
  'added',
  'modified',
  'deleted',
  'renamed',
  'copied',
  'typechange',
]);
export type GitChangeKind = z.infer<typeof GitChangeKindSchema>;

export const GitFileChangeSchema = z.object({
  path: z.string(),
  originalPath: z.string().optional(),
  kind: GitChangeKindSchema,
});
export type GitFileChange = z.infer<typeof GitFileChangeSchema>;

export const GitConflictSchema = z.object({
  path: z.string(),
  /** Two-letter porcelain code, for example `UU` (both modified) or `AA` (both added). */
  code: z.string().length(2),
});
export type GitConflict = z.infer<typeof GitConflictSchema>;

export const GitBranchStatusSchema = z.object({
  /** `null` when HEAD is detached. */
  name: z.string().nullable(),
  /** `null` for a repository without commits. */
  oid: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int().min(0),
  behind: z.number().int().min(0),
  detached: z.boolean(),
});
export type GitBranchStatus = z.infer<typeof GitBranchStatusSchema>;

export const GitStatusSchema = z.object({
  branch: GitBranchStatusSchema,
  staged: z.array(GitFileChangeSchema),
  unstaged: z.array(GitFileChangeSchema),
  untracked: z.array(z.string()),
  conflicts: z.array(GitConflictSchema),
  clean: z.boolean(),
});
export type GitStatus = z.infer<typeof GitStatusSchema>;

export const GitCommitSummarySchema = z.object({
  sha: z.string(),
  shortSha: z.string(),
  authorName: z.string(),
  authorEmail: z.string(),
  authoredAt: z.string(),
  parents: z.array(z.string()),
  refs: z.array(z.string()),
  subject: z.string(),
});
export type GitCommitSummary = z.infer<typeof GitCommitSummarySchema>;

export const GitHistorySchema = z.object({
  commits: z.array(GitCommitSummarySchema),
  hasMore: z.boolean(),
  limit: z.number().int(),
  offset: z.number().int(),
});
export type GitHistory = z.infer<typeof GitHistorySchema>;

export const GitDiffFileSchema = z.object({
  path: z.string(),
  originalPath: z.string().optional(),
  kind: GitChangeKindSchema,
  /** `null` for binary files. */
  additions: z.number().int().nullable(),
  deletions: z.number().int().nullable(),
  binary: z.boolean(),
});
export type GitDiffFile = z.infer<typeof GitDiffFileSchema>;

export const GitDiffSchema = z.object({
  files: z.array(GitDiffFileSchema),
  /** Unified diff, cut at `maxBytes`; check `truncated`. */
  patch: z.string(),
  truncated: z.boolean(),
  staged: z.boolean(),
  path: z.string().nullable(),
});
export type GitDiff = z.infer<typeof GitDiffSchema>;

export const GitBranchSchema = z.object({
  name: z.string(),
  fullName: z.string(),
  kind: z.enum(['local', 'remote']),
  current: z.boolean(),
  sha: z.string(),
  upstream: z.string().nullable(),
  ahead: z.number().int().min(0),
  behind: z.number().int().min(0),
  /** The upstream is configured but no longer exists on the remote. */
  gone: z.boolean(),
  subject: z.string(),
});
export type GitBranch = z.infer<typeof GitBranchSchema>;

export const GitBranchListSchema = z.object({
  current: z.string().nullable(),
  detached: z.boolean(),
  branches: z.array(GitBranchSchema),
});
export type GitBranchList = z.infer<typeof GitBranchListSchema>;

export const GitRemoteSchema = z.object({
  name: z.string(),
  /** Credentials in the URL are always masked (`https://***@host/...`). */
  fetchUrl: z.string().nullable(),
  pushUrl: z.string().nullable(),
});
export type GitRemote = z.infer<typeof GitRemoteSchema>;

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

export const GitConfirmationSchema = z.object({
  /** The `confirmationToken` returned by `describeOperation` (or by a CONFIRMATION_REQUIRED error). */
  token: z.string().min(1).max(200),
});
export type GitConfirmation = z.infer<typeof GitConfirmationSchema>;

const PathSchema = z.string().min(1).max(4096);
const RefSchema = z.string().trim().min(1).max(255);
const PathsSchema = z.array(PathSchema).min(1).max(1000);
const RemoteNameSchema = z.string().trim().min(1).max(255);

export const GitHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
export type GitHistoryQuery = z.infer<typeof GitHistoryQuerySchema>;

export const GitDiffQuerySchema = z.object({
  path: PathSchema.optional(),
  staged: z
    .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
    .default(false),
});
export type GitDiffQuery = z.infer<typeof GitDiffQuerySchema>;

export const GitPathsRequestSchema = z.object({ paths: PathsSchema });
export type GitPathsRequest = z.infer<typeof GitPathsRequestSchema>;

export const GitCommitRequestSchema = z
  .object({
    message: z.string().max(10_000).optional(),
    amend: z.boolean().default(false),
    confirmation: GitConfirmationSchema.optional(),
  })
  .refine((value) => value.amend || (value.message ?? '').trim().length > 0, {
    message: 'A commit message is required.',
    path: ['message'],
  });
export type GitCommitRequest = z.infer<typeof GitCommitRequestSchema>;

export const GitCreateBranchRequestSchema = z.object({
  name: RefSchema,
  from: RefSchema.optional(),
  checkout: z.boolean().default(false),
});
export type GitCreateBranchRequest = z.infer<typeof GitCreateBranchRequestSchema>;

export const GitCheckoutRequestSchema = z.object({
  ref: RefSchema,
  force: z.boolean().default(false),
  confirmation: GitConfirmationSchema.optional(),
});
export type GitCheckoutRequest = z.infer<typeof GitCheckoutRequestSchema>;

export const GitFetchRequestSchema = z.object({
  remote: RemoteNameSchema.optional(),
  prune: z.boolean().default(false),
});
export type GitFetchRequest = z.infer<typeof GitFetchRequestSchema>;

export const GitPullRequestSchema = z.object({ remote: RemoteNameSchema.optional() });
export type GitPullRequest = z.infer<typeof GitPullRequestSchema>;

export const GitPushRequestSchema = z.object({
  remote: RemoteNameSchema.optional(),
  branch: RefSchema.optional(),
  setUpstream: z.boolean().default(false),
});
export type GitPushRequest = z.infer<typeof GitPushRequestSchema>;

export const GitDeleteBranchRequestSchema = z.object({
  branch: RefSchema,
  force: z.boolean().default(false),
  confirmation: GitConfirmationSchema.optional(),
});
export type GitDeleteBranchRequest = z.infer<typeof GitDeleteBranchRequestSchema>;

export const GitDiscardRequestSchema = z.object({
  paths: PathsSchema,
  confirmation: GitConfirmationSchema.optional(),
});
export type GitDiscardRequest = z.infer<typeof GitDiscardRequestSchema>;

export const GitResetRequestSchema = z.object({
  ref: RefSchema,
  confirmation: GitConfirmationSchema.optional(),
});
export type GitResetRequest = z.infer<typeof GitResetRequestSchema>;

export const GitCleanRequestSchema = z.object({
  paths: PathsSchema.optional(),
  confirmation: GitConfirmationSchema.optional(),
});
export type GitCleanRequest = z.infer<typeof GitCleanRequestSchema>;

export const GitForcePushRequestSchema = z.object({
  remote: RemoteNameSchema.optional(),
  branch: RefSchema.optional(),
  confirmation: GitConfirmationSchema.optional(),
});
export type GitForcePushRequest = z.infer<typeof GitForcePushRequestSchema>;

export const GitRebaseRequestSchema = z.object({
  onto: RefSchema,
  confirmation: GitConfirmationSchema.optional(),
});
export type GitRebaseRequest = z.infer<typeof GitRebaseRequestSchema>;

/** Body of `POST /git/:projectId/describe`: what would this operation do, and does it need a token? */
export const GitOperationRequestSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('stage'), paths: PathsSchema }),
  z.object({ operation: z.literal('unstage'), paths: PathsSchema }),
  z.object({ operation: z.literal('commit'), message: z.string().max(10_000) }),
  z.object({
    operation: z.literal('createBranch'),
    name: RefSchema,
    from: RefSchema.optional(),
    checkout: z.boolean().default(false),
  }),
  z.object({ operation: z.literal('checkout'), ref: RefSchema }),
  z.object({
    operation: z.literal('fetch'),
    remote: RemoteNameSchema.optional(),
    prune: z.boolean().default(false),
  }),
  z.object({ operation: z.literal('pull'), remote: RemoteNameSchema.optional() }),
  z.object({
    operation: z.literal('push'),
    remote: RemoteNameSchema.optional(),
    branch: RefSchema.optional(),
    setUpstream: z.boolean().default(false),
  }),
  z.object({ operation: z.literal('deleteBranch'), branch: RefSchema }),
  z.object({ operation: z.literal('checkoutForce'), ref: RefSchema }),
  z.object({ operation: z.literal('discardChanges'), paths: PathsSchema }),
  z.object({ operation: z.literal('resetHard'), ref: RefSchema }),
  z.object({ operation: z.literal('cleanUntracked'), paths: PathsSchema.optional() }),
  z.object({
    operation: z.literal('forcePush'),
    remote: RemoteNameSchema.optional(),
    branch: RefSchema.optional(),
  }),
  z.object({ operation: z.literal('deleteBranchForce'), branch: RefSchema }),
  z.object({ operation: z.literal('amend'), message: z.string().max(10_000).optional() }),
  z.object({ operation: z.literal('rebase'), onto: RefSchema }),
]);
export type GitOperationRequest = z.infer<typeof GitOperationRequestSchema>;

export const GitOperationDescriptionSchema = z.object({
  operation: GitOperationIdSchema,
  destructive: z.boolean(),
  summary: z.string(),
  /** Files whose uncommitted work would be lost or rewritten. */
  affectedFiles: z.array(z.string()),
  consequences: z.array(z.string()),
  /** Only set for destructive operations; single use, bound to this operation and repository state. */
  confirmationToken: z.string().nullable(),
  expiresAt: z.string().nullable(),
});
export type GitOperationDescription = z.infer<typeof GitOperationDescriptionSchema>;

export const GitOperationResultSchema = z.object({
  operation: GitOperationIdSchema,
  summary: z.string(),
  /** Git's own (credential-masked) output, trimmed. */
  output: z.string(),
  commit: GitCommitSummarySchema.optional(),
});
export type GitOperationResult = z.infer<typeof GitOperationResultSchema>;
