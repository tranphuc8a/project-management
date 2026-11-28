import type { GitOperationId } from '@dwp/contracts';

export type GitOperationKind = 'safe' | 'destructive';

export interface GitOperationDefinition {
  kind: GitOperationKind;
  /** What the operation does, in one line. */
  summary: string;
  /** Why it needs a confirmation (destructive operations only). */
  risk?: string;
}

/**
 * The single source of truth for which mutating Git operations are safe and which need an explicit,
 * single-use confirmation token. `Record<GitOperationId, ...>` makes adding an operation without
 * classifying it a compile error. Read operations (status, history, diff, branches, remotes) never
 * change the repository and are not listed.
 */
export const GIT_OPERATIONS: Readonly<Record<GitOperationId, GitOperationDefinition>> = {
  stage: { kind: 'safe', summary: 'Add changes to the index.' },
  unstage: {
    kind: 'safe',
    summary: 'Remove changes from the index, keeping the files as they are.',
  },
  commit: { kind: 'safe', summary: 'Record the staged changes as a new commit.' },
  createBranch: { kind: 'safe', summary: 'Create a branch (optionally switching to it).' },
  checkout: {
    kind: 'safe',
    summary: 'Switch branch; refused while tracked files have uncommitted changes.',
  },
  fetch: { kind: 'safe', summary: 'Download remote objects and refs; local work is untouched.' },
  pull: { kind: 'safe', summary: 'Fast-forward the current branch from its upstream.' },
  push: { kind: 'safe', summary: 'Publish the current branch without force.' },
  deleteBranch: {
    kind: 'safe',
    summary: 'Delete a branch that is fully merged (git refuses otherwise).',
  },
  checkoutForce: {
    kind: 'destructive',
    summary: 'Switch branch and discard uncommitted changes.',
    risk: 'Uncommitted changes to tracked files are lost.',
  },
  discardChanges: {
    kind: 'destructive',
    summary: 'Throw away unstaged changes in the working tree.',
    risk: 'Unstaged edits are lost and cannot be recovered by git.',
  },
  resetHard: {
    kind: 'destructive',
    summary: 'Move the current branch to another commit and reset the working tree.',
    risk: 'Uncommitted changes are lost and commits may become unreachable.',
  },
  cleanUntracked: {
    kind: 'destructive',
    summary: 'Delete untracked files from disk.',
    risk: 'Untracked files are not in any commit and cannot be recovered.',
  },
  forcePush: {
    kind: 'destructive',
    summary: 'Overwrite the remote branch with the local one.',
    risk: 'Commits on the remote that you do not have locally are lost for everyone.',
  },
  remoteAdd: { kind: 'safe', summary: 'Add a remote.' },
  remoteRename: { kind: 'safe', summary: 'Rename a remote (its remote-tracking branches follow).' },
  remoteSetUrl: { kind: 'safe', summary: 'Change the URL of a remote.' },
  renameBranch: { kind: 'safe', summary: 'Rename a local branch.' },
  setUpstream: { kind: 'safe', summary: 'Set or unset the upstream of a local branch.' },
  tagCreate: { kind: 'safe', summary: 'Create a lightweight or annotated tag.' },
  tagDelete: { kind: 'safe', summary: 'Delete a local tag (remote tags are untouched).' },
  tagPush: { kind: 'safe', summary: 'Publish one tag to a remote without force.' },
  remoteRemove: {
    kind: 'destructive',
    summary: 'Remove a remote and its remote-tracking branches.',
    risk: 'The remote URL and every remote-tracking branch of it are deleted locally.',
  },
  pullRebase: {
    kind: 'destructive',
    summary: 'Fetch a branch and replay local commits on top of it.',
    risk: 'Rewrites history: every replayed local commit gets a new id.',
  },
  deleteBranchForce: {
    kind: 'destructive',
    summary: 'Delete a branch even if it has unmerged commits.',
    risk: 'Commits only reachable from the branch become unreachable.',
  },
  amend: {
    kind: 'destructive',
    summary: 'Replace the last commit.',
    risk: 'Rewrites history; a pushed commit then needs a force push.',
  },
  rebase: {
    kind: 'destructive',
    summary: 'Replay the current branch on top of another commit.',
    risk: 'Rewrites history: every replayed commit gets a new id.',
  },
  merge: {
    kind: 'safe',
    summary: 'Merge another branch or commit into the current branch (needs a clean tree).',
  },
  cherryPick: { kind: 'safe', summary: 'Apply the changes of existing commits on top of HEAD.' },
  revert: { kind: 'safe', summary: 'Create a commit that undoes an earlier commit.' },
  operationContinue: {
    kind: 'safe',
    summary: 'Continue the merge, rebase, cherry-pick or revert in progress.',
  },
  operationSkip: {
    kind: 'safe',
    summary: 'Skip the commit that stopped the rebase, cherry-pick or revert in progress.',
  },
  operationAbort: {
    kind: 'safe',
    summary: 'Abort the operation in progress and go back to the state before it started.',
  },
  stashPush: { kind: 'safe', summary: 'Save the uncommitted changes in a stash entry.' },
  stashApply: { kind: 'safe', summary: 'Apply a stash entry and keep it.' },
  stashPop: { kind: 'safe', summary: 'Apply a stash entry and drop it (kept when it conflicts).' },
  stashBranch: {
    kind: 'safe',
    summary: 'Create a branch from the commit a stash was made on, apply and drop the stash.',
  },
  resolveConflict: {
    kind: 'safe',
    summary: 'Resolve one conflicted file with our side, their side or edited content.',
  },
  rebaseInteractive: {
    kind: 'destructive',
    summary: 'Rewrite the commits of the current branch following a todo list.',
    risk: 'Rewrites history: commits can be dropped, merged or reworded and all get new ids.',
  },
  resetSoft: {
    kind: 'destructive',
    summary: 'Move the current branch to another commit, keeping the changes staged.',
    risk: 'Commits after the target leave the branch (recoverable through the reflog).',
  },
  resetMixed: {
    kind: 'destructive',
    summary: 'Move the current branch to another commit, keeping the changes unstaged.',
    risk: 'Commits after the target leave the branch and the index is reset.',
  },
  stashDrop: {
    kind: 'destructive',
    summary: 'Delete a stash entry.',
    risk: 'The saved changes are lost for good once git prunes unreachable objects.',
  },
};

export function isDestructiveOperation(operation: GitOperationId): boolean {
  return GIT_OPERATIONS[operation].kind === 'destructive';
}

export const DESTRUCTIVE_GIT_OPERATIONS: readonly GitOperationId[] = (
  Object.keys(GIT_OPERATIONS) as GitOperationId[]
).filter(isDestructiveOperation);

/** Operations that only read. */
export const GIT_READ_OPERATIONS = [
  'status',
  'history',
  'diff',
  'branches',
  'remotes',
  'tags',
  'graph',
  'commitDetail',
  'compare',
  'reflog',
  'stash',
  'conflicts',
  'state',
  'blame',
] as const;

const ALLOWED_WHILE_IN_PROGRESS: ReadonlySet<GitOperationId> = new Set<GitOperationId>([
  'stage',
  'unstage',
  'fetch',
  'push',
  'deleteBranch',
  'deleteBranchForce',
  'renameBranch',
  'setUpstream',
  'remoteAdd',
  'remoteRename',
  'remoteSetUrl',
  'remoteRemove',
  'tagCreate',
  'tagDelete',
  'tagPush',
  'operationContinue',
  'operationSkip',
  'operationAbort',
  'resolveConflict',
]);

/**
 * Whether `operation` may run while a merge, rebase, cherry-pick or revert is in progress. Anything
 * that moves HEAD or rewrites the working tree is refused until the operation is continued,
 * skipped or aborted.
 */
export function isAllowedWhileInProgress(
  operation: GitOperationId,
  request: { checkout?: boolean } = {},
): boolean {
  if (operation === 'createBranch') return request.checkout !== true;
  return ALLOWED_WHILE_IN_PROGRESS.has(operation);
}
