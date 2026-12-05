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
  // Remote, branch and tag management (US-Git independent of projects).
  'remoteAdd',
  'remoteRename',
  'remoteSetUrl',
  'renameBranch',
  'setUpstream',
  'tagCreate',
  'tagDelete',
  'tagPush',
  // Destructive: removes the remote and its remote-tracking branches.
  'remoteRemove',
  // `pull` with `mode: 'rebase'` rewrites local commits, so it is reported (and confirmed) as this.
  'pullRebase',
  // Advanced operations (T078). Safe: they never lose work that git cannot give back.
  'merge',
  'cherryPick',
  'revert',
  'operationContinue',
  'operationSkip',
  'operationAbort',
  'stashPush',
  'stashApply',
  'stashPop',
  'stashBranch',
  'resolveConflict',
  // Destructive or history-rewriting: need a confirmation token.
  'rebaseInteractive',
  'resetSoft',
  'resetMixed',
  'stashDrop',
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
  /** The remote refused the credentials the machine has (ssh-agent, credential helper). */
  'AUTH_FAILED',
  /** DNS, connection or "not a repository" failure while talking to a remote. */
  'REMOTE_UNREACHABLE',
  /** Clone destination exists and is not an empty directory. */
  'TARGET_EXISTS',
  'ALREADY_A_REPOSITORY',
  /** Clone / remote URL uses a scheme that is not allowed or looks dangerous. */
  'INVALID_URL',
  'BRANCH_NOT_FOUND',
  'TAG_NOT_FOUND',
  /** A remote, branch or tag with that name already exists. */
  'ALREADY_EXISTS',
  'REMOTE_REQUIRED',
  'BRANCH_REQUIRED',
  'CANCELLED',
  /** The operation stopped on conflicts; the repository stays in its in-progress state. */
  'CONFLICTS',
  /** The repository is in the middle of a merge, rebase, cherry-pick or revert. */
  'OPERATION_IN_PROGRESS',
  /** `continue`, `skip` or `abort` while nothing is in progress. */
  'NOTHING_TO_CONTINUE',
  'REBASE_TODO_INVALID',
  'NOTHING_TO_STASH',
  'STASH_NOT_FOUND',
  /** `resolve` on a path that is not (or no longer) conflicted. */
  'CONFLICT_NOT_FOUND',
  /** A manual resolution still contains conflict markers. */
  'CONFLICT_MARKERS_REMAIN',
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
  /** `true` when the file is untracked and `patch` shows it whole, as a new file. */
  untracked: z.boolean().optional(),
  /** Bytes of the whole file behind an untracked diff (the patch may hold only its start). */
  size: z.number().int().nonnegative().optional(),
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

export const GitTagSchema = z.object({
  name: z.string(),
  /** Annotated tags carry their own object (message, tagger); lightweight tags are plain refs. */
  annotated: z.boolean(),
  /** The tag object for annotated tags, the commit otherwise. */
  sha: z.string(),
  /** The commit the tag points at. */
  targetSha: z.string(),
  subject: z.string(),
  /** ISO 8601; the tagger date for annotated tags, the commit date otherwise. */
  taggedAt: z.string().nullable(),
});
export type GitTag = z.infer<typeof GitTagSchema>;

export const GitRepoStateKindSchema = z.enum([
  'idle',
  'merging',
  'rebasing',
  'cherry-picking',
  'reverting',
  'bisecting',
]);
export type GitRepoStateKind = z.infer<typeof GitRepoStateKindSchema>;

/** What the repository is in the middle of, and which way out exists. */
export const GitRepoStateSchema = z.object({
  state: GitRepoStateKindSchema,
  /** Unresolved conflicts remain. */
  conflicted: z.boolean(),
  canContinue: z.boolean(),
  canSkip: z.boolean(),
  canAbort: z.boolean(),
  /** A rebase started with a todo list (`rebase -i`). */
  interactive: z.boolean(),
  /** Current / total step of a rebase or a multi-commit cherry-pick. */
  step: z.number().int().nullable(),
  total: z.number().int().nullable(),
  /** The commit being applied (rebase, cherry-pick, revert) or merged (merge). */
  head: z.string().nullable(),
  /** The branch being rebased (rebase) or merged into (merge). */
  branch: z.string().nullable(),
  onto: z.string().nullable(),
  /** What "ours" and "theirs" mean for the current operation (they swap meaning while rebasing). */
  oursLabel: z.string(),
  theirsLabel: z.string(),
});
export type GitRepoState = z.infer<typeof GitRepoStateSchema>;

export const GitConflictKindSchema = z.enum([
  'both-modified',
  'both-added',
  'both-deleted',
  'added-by-us',
  'added-by-them',
  'deleted-by-us',
  'deleted-by-them',
]);
export type GitConflictKind = z.infer<typeof GitConflictKindSchema>;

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
const RemoteUrlSchema = z.string().trim().min(1).max(4096);

/** `ff-only` refuses anything but a fast-forward; `merge` may create a merge commit; `rebase` rewrites local commits. */
export const GitPullModeSchema = z.enum(['ff-only', 'merge', 'rebase']);
export type GitPullMode = z.infer<typeof GitPullModeSchema>;

/** `ff-only` refuses anything but a fast-forward; `no-ff` always creates a merge commit. */
export const GitMergeStrategySchema = z.enum(['default', 'ff-only', 'no-ff']);
export type GitMergeStrategy = z.infer<typeof GitMergeStrategySchema>;

export const GitResetModeSchema = z.enum(['soft', 'mixed', 'hard']);
export type GitResetMode = z.infer<typeof GitResetModeSchema>;

/** What a rebase does when a commit conflicts: stay in the rebase (`stop`) or undo it (`abort`). */
export const GitRebaseOnConflictSchema = z.enum(['stop', 'abort']);
export type GitRebaseOnConflict = z.infer<typeof GitRebaseOnConflictSchema>;

export const GIT_REBASE_TODO_ACTIONS = [
  'pick',
  'reword',
  'edit',
  'squash',
  'fixup',
  'drop',
] as const;
export const GitRebaseTodoActionSchema = z.enum(GIT_REBASE_TODO_ACTIONS);
export type GitRebaseTodoAction = z.infer<typeof GitRebaseTodoActionSchema>;

/**
 * One line of an interactive rebase todo list. `message` is the new commit message of `reword`, or
 * (optionally) the message of the commit a `squash` run produces.
 */
export const GitRebaseTodoItemSchema = z.object({
  action: GitRebaseTodoActionSchema,
  sha: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{4,64}$/, 'A commit id (hex) is required.'),
  message: z.string().max(10_000).optional(),
});
export type GitRebaseTodoItem = z.infer<typeof GitRebaseTodoItemSchema>;
export const GitRebaseTodoSchema = z.array(GitRebaseTodoItemSchema).min(1).max(500);

export const GitConflictResolutionSchema = z.enum(['ours', 'theirs', 'manual']);
export type GitConflictResolution = z.infer<typeof GitConflictResolutionSchema>;

const StashIndexSchema = z.coerce.number().int().min(0).max(10_000);
const MainlineSchema = z.coerce.number().int().min(1).max(20);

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
  /** The path is an untracked file: answer with its content as a new-file diff. */
  untracked: z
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
    /** Allow a commit without staged changes (not for amend). */
    allowEmpty: z.boolean().default(false),
    /** Add a `Signed-off-by` trailer. */
    signoff: z.boolean().default(false),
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
  onConflict: GitRebaseOnConflictSchema.optional(),
  confirmation: GitConfirmationSchema.optional(),
});
export type GitRebaseRequest = z.infer<typeof GitRebaseRequestSchema>;

/** Body of `POST /git/:projectId/describe`: what would this operation do, and does it need a token? */
export const GitOperationRequestSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('stage'), paths: PathsSchema }),
  z.object({ operation: z.literal('unstage'), paths: PathsSchema }),
  z.object({
    operation: z.literal('commit'),
    message: z.string().max(10_000),
    allowEmpty: z.boolean().optional(),
    signoff: z.boolean().optional(),
  }),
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
    branch: RefSchema.optional(),
    tags: z.boolean().optional(),
    prune: z.boolean().default(false),
  }),
  z.object({
    operation: z.literal('pull'),
    remote: RemoteNameSchema.optional(),
    branch: RefSchema.optional(),
    mode: GitPullModeSchema.optional(),
  }),
  z.object({
    operation: z.literal('push'),
    remote: RemoteNameSchema.optional(),
    branch: RefSchema.optional(),
    setUpstream: z.boolean().default(false),
    tags: z.boolean().optional(),
  }),
  z.object({
    operation: z.literal('remoteAdd'),
    name: RemoteNameSchema,
    url: RemoteUrlSchema,
    pushUrl: RemoteUrlSchema.optional(),
  }),
  z.object({
    operation: z.literal('remoteRename'),
    name: RemoteNameSchema,
    newName: RemoteNameSchema,
  }),
  z.object({
    operation: z.literal('remoteSetUrl'),
    name: RemoteNameSchema,
    url: RemoteUrlSchema,
    push: z.boolean().optional(),
  }),
  z.object({ operation: z.literal('remoteRemove'), name: RemoteNameSchema }),
  z.object({ operation: z.literal('renameBranch'), branch: RefSchema, newName: RefSchema }),
  z.object({
    operation: z.literal('setUpstream'),
    branch: RefSchema,
    remote: RemoteNameSchema.optional(),
    remoteBranch: RefSchema.optional(),
  }),
  z.object({
    operation: z.literal('tagCreate'),
    name: RefSchema,
    ref: RefSchema.optional(),
    message: z.string().max(10_000).optional(),
  }),
  z.object({ operation: z.literal('tagDelete'), name: RefSchema }),
  z.object({ operation: z.literal('tagPush'), remote: RemoteNameSchema, name: RefSchema }),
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
  z.object({
    operation: z.literal('rebase'),
    onto: RefSchema,
    /** Defaults to `abort` here (the original behaviour); the `/rebase` route defaults to `stop`. */
    onConflict: GitRebaseOnConflictSchema.optional(),
  }),
  z.object({
    operation: z.literal('merge'),
    ref: RefSchema,
    strategy: GitMergeStrategySchema.optional(),
    message: z.string().max(10_000).optional(),
    squash: z.boolean().optional(),
  }),
  z.object({
    operation: z.literal('cherryPick'),
    shas: z.array(RefSchema).min(1).max(50),
    noCommit: z.boolean().optional(),
    mainline: MainlineSchema.optional(),
  }),
  z.object({
    operation: z.literal('revert'),
    sha: RefSchema,
    noCommit: z.boolean().optional(),
    mainline: MainlineSchema.optional(),
  }),
  z.object({ operation: z.literal('operationContinue') }),
  z.object({ operation: z.literal('operationSkip') }),
  z.object({ operation: z.literal('operationAbort') }),
  z.object({
    operation: z.literal('stashPush'),
    message: z.string().max(1000).optional(),
    includeUntracked: z.boolean().optional(),
    keepIndex: z.boolean().optional(),
  }),
  z.object({ operation: z.literal('stashApply'), index: StashIndexSchema }),
  z.object({ operation: z.literal('stashPop'), index: StashIndexSchema }),
  z.object({ operation: z.literal('stashDrop'), index: StashIndexSchema }),
  z.object({ operation: z.literal('stashBranch'), index: StashIndexSchema, name: RefSchema }),
  z.object({ operation: z.literal('resetSoft'), ref: RefSchema }),
  z.object({ operation: z.literal('resetMixed'), ref: RefSchema }),
  z.object({
    operation: z.literal('rebaseInteractive'),
    onto: RefSchema,
    todo: GitRebaseTodoSchema,
    onConflict: GitRebaseOnConflictSchema.optional(),
  }),
  z.object({
    operation: z.literal('resolveConflict'),
    path: PathSchema,
    resolution: GitConflictResolutionSchema,
    content: z
      .string()
      .max(2 * 1024 * 1024)
      .optional(),
    markResolved: z.boolean().optional(),
  }),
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
  /** Present for operations that can leave the repository mid-way (merge, rebase, ...). */
  repoState: GitRepoStateSchema.optional(),
});
export type GitOperationResult = z.infer<typeof GitOperationResultSchema>;

// ---------------------------------------------------------------------------------------------
// Repository-scoped requests (`/repos/:id/git/*`): remote and branch are never guessed.
// ---------------------------------------------------------------------------------------------

export const GitFetchRepoRequestSchema = z.object({
  remote: RemoteNameSchema,
  branch: RefSchema.optional(),
  tags: z.boolean().default(false),
  prune: z.boolean().default(false),
});
export type GitFetchRepoRequest = z.infer<typeof GitFetchRepoRequestSchema>;

export const GitPullRepoRequestSchema = z.object({
  remote: RemoteNameSchema,
  branch: RefSchema,
  mode: GitPullModeSchema.default('ff-only'),
  /** Only for `mode: 'rebase'`. */
  confirmation: GitConfirmationSchema.optional(),
});
export type GitPullRepoRequest = z.infer<typeof GitPullRepoRequestSchema>;

export const GitPushRepoRequestSchema = z.object({
  remote: RemoteNameSchema,
  branch: RefSchema,
  setUpstream: z.boolean().default(false),
  tags: z.boolean().default(false),
});
export type GitPushRepoRequest = z.infer<typeof GitPushRepoRequestSchema>;

export const GitAddRemoteRequestSchema = z.object({
  name: RemoteNameSchema,
  url: RemoteUrlSchema,
  pushUrl: RemoteUrlSchema.optional(),
});
export type GitAddRemoteRequest = z.infer<typeof GitAddRemoteRequestSchema>;

export const GitRenameRemoteRequestSchema = z.object({ newName: RemoteNameSchema });
export type GitRenameRemoteRequest = z.infer<typeof GitRenameRemoteRequestSchema>;

export const GitRemoteUrlRequestSchema = z.object({
  url: RemoteUrlSchema,
  /** Change the push URL instead of the fetch URL. */
  push: z.boolean().default(false),
});
export type GitRemoteUrlRequest = z.infer<typeof GitRemoteUrlRequestSchema>;

export const GitRemoveRemoteRequestSchema = z.object({
  confirmation: GitConfirmationSchema.optional(),
});
export type GitRemoveRemoteRequest = z.infer<typeof GitRemoveRemoteRequestSchema>;

export const GitRenameBranchRequestSchema = z.object({ from: RefSchema, to: RefSchema });
export type GitRenameBranchRequest = z.infer<typeof GitRenameBranchRequestSchema>;

/** `remote` + `remoteBranch` set the upstream; omit both to unset it. */
export const GitSetUpstreamRequestSchema = z
  .object({
    branch: RefSchema,
    remote: RemoteNameSchema.optional(),
    remoteBranch: RefSchema.optional(),
  })
  .refine((value) => (value.remote === undefined) === (value.remoteBranch === undefined), {
    message: 'Give both remote and remoteBranch, or neither to unset the upstream.',
    path: ['remoteBranch'],
  });
export type GitSetUpstreamRequest = z.infer<typeof GitSetUpstreamRequestSchema>;

/** A `message` makes the tag annotated; without one it is a lightweight tag. */
export const GitCreateTagRequestSchema = z.object({
  name: RefSchema,
  ref: RefSchema.optional(),
  message: z.string().max(10_000).optional(),
});
export type GitCreateTagRequest = z.infer<typeof GitCreateTagRequestSchema>;

export const GitDeleteTagRequestSchema = z.object({ name: RefSchema });
export type GitDeleteTagRequest = z.infer<typeof GitDeleteTagRequestSchema>;

export const GitPushTagRequestSchema = z.object({ remote: RemoteNameSchema, name: RefSchema });
export type GitPushTagRequest = z.infer<typeof GitPushTagRequestSchema>;
