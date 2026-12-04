import type { Dictionary } from '../../types';
import type { errGit as viErrGit } from '../vi/err-git';

export const errGit: Dictionary<typeof viErrGit> = {
  'err.git.NOT_A_REPOSITORY.title': 'This folder is not a Git repository',
  'err.git.NOT_A_REPOSITORY.desc':
    'The folder is not the root of a Git working tree (or it no longer exists). Initialise git (git init) in the folder or refresh the repository status.',
  'err.git.GIT_UNAVAILABLE.title': 'Cannot run git',
  'err.git.GIT_UNAVAILABLE.desc':
    'The server could not find or run the git command. Check that git is installed.',
  'err.git.DIRTY_WORKING_TREE.title': 'The working tree has uncommitted changes',
  'err.git.DIRTY_WORKING_TREE.desc':
    'The operation was refused so that no changes are lost. Commit or discard the files below first, or use the force operation with confirmation.',
  'err.git.NOTHING_TO_COMMIT.title': 'Nothing to commit',
  'err.git.NOTHING_TO_COMMIT.desc': 'No changes are staged.',
  'err.git.PATH_NOT_ALLOWED.title': 'Path not allowed',
  'err.git.PATH_NOT_ALLOWED.desc':
    'The file is outside the repository, inside .git, or reached through a symlink that leaves the repository.',
  'err.git.REF_NOT_FOUND.title': 'Branch or commit not found',
  'err.git.REF_NOT_FOUND.desc':
    'This branch, tag or commit does not exist. Refresh the branch list.',
  'err.git.REMOTE_NOT_FOUND.title': 'Remote not found',
  'err.git.REMOTE_NOT_FOUND.desc': 'This remote does not exist in the repository.',
  'err.git.OPERATION_FAILED.title': 'Git reported an error',
  'err.git.OPERATION_FAILED.desc':
    'Git ran but the operation failed (for example non-fast-forward or a conflict). The repository was not changed any further.',
  'err.git.TIMEOUT.title': 'Git timed out',
  'err.git.TIMEOUT.desc':
    'The operation ran too long and was stopped. Check the network or remote and try again.',
  'err.git.AUTH_FAILED.title': 'The remote rejected authentication',
  'err.git.AUTH_FAILED.desc':
    'Authentication uses the ssh key or credential helper of the machine running the portal; the portal neither stores nor asks for passwords. Nothing was changed.',
  'err.git.REMOTE_UNREACHABLE.title': 'Cannot reach the remote',
  'err.git.REMOTE_UNREACHABLE.desc':
    'The host could not be resolved or reached, the remote does not exist, or there was a TLS error. Check the remote URL and the network, then try again.',
  'err.git.INVALID_URL.title': 'The URL is invalid or unsafe',
  'err.git.INVALID_URL.desc':
    'Only https://, ssh://, user@host:path, file:// or an absolute local path is accepted. The URL must not contain a password or token (the portal does not store credentials).',
  'err.git.REMOTE_REQUIRED.title': 'Choose a remote',
  'err.git.REMOTE_REQUIRED.desc':
    'The portal does not guess the remote: pick a specific remote before running.',
  'err.git.BRANCH_REQUIRED.title': 'Choose a branch',
  'err.git.BRANCH_REQUIRED.desc':
    'The portal does not guess the branch: pick a specific branch before pulling or pushing.',
  'err.git.BRANCH_NOT_FOUND.title': 'Branch not found',
  'err.git.BRANCH_NOT_FOUND.desc':
    'This branch is not on the remote (or it has no tracking ref yet: fetch that branch first). Check the branch name.',
  'err.git.TAG_NOT_FOUND.title': 'Tag not found',
  'err.git.TAG_NOT_FOUND.desc': 'This tag does not exist in the repository. Refresh the tag list.',
  'err.git.ALREADY_EXISTS.title': 'Name already in use',
  'err.git.ALREADY_EXISTS.desc':
    'A remote, branch or tag with this name already exists. Choose another name.',
  'err.git.CANCELLED.title': 'Cancelled',
  'err.git.CANCELLED.desc': 'The operation was cancelled; no changes were kept.',
  'err.git.INVALID_ARGUMENT.title': 'Invalid argument',
  'err.git.INVALID_ARGUMENT.desc': '{message}',
  'err.git.CONFIRMATION_REQUIRED.title': 'Confirm again',
  'err.git.CONFIRMATION_REQUIRED.desc':
    'The operation needs a new confirmation. Read the new description and confirm again.',
  'err.git.CONFLICTS.title': 'The operation stopped on conflicts',
  'err.git.CONFLICTS.desc':
    'The repository stays in the middle of the operation so you can resolve it: open the Conflicts tab, choose how to resolve each file, then Continue (or Skip / Abort the operation). The portal never aborts by itself.',
  'err.git.OPERATION_IN_PROGRESS.title': 'The repository is in the middle of an operation',
  'err.git.OPERATION_IN_PROGRESS.desc':
    'Write operations are blocked until the operation in progress ends. Continue, skip or abort the operation in progress first.',
  'err.git.NOTHING_TO_CONTINUE.title': 'No operation in progress',
  'err.git.NOTHING_TO_CONTINUE.desc':
    'The repository is in a normal state, so there is nothing to continue.',
  'err.git.REBASE_TODO_INVALID.title': 'The rebase list is invalid',
  'err.git.REBASE_TODO_INVALID.desc':
    'The server rejected the commit list. Nothing was changed. Fix the points below and try again.',
  'err.git.NOTHING_TO_STASH.title': 'Nothing to stash',
  'err.git.NOTHING_TO_STASH.desc':
    'There are no tracked changes (or untracked ones if that option is on).',
  'err.git.STASH_NOT_FOUND.title': 'Stash not found',
  'err.git.STASH_NOT_FOUND.desc': 'This stash no longer exists. Refresh the stash list.',
  'err.git.CONFLICT_NOT_FOUND.title': 'The file is no longer conflicted',
  'err.git.CONFLICT_NOT_FOUND.desc':
    'This file is not in the conflict list. Refresh the conflict list.',
  'err.git.CONFLICT_MARKERS_REMAIN.title': 'Conflict markers remain',
  'err.git.CONFLICT_MARKERS_REMAIN.desc':
    'The file still has <<<<<<<, ======= or >>>>>>> lines. The file was not written. Remove these lines or choose Take ours / Take theirs.',
  'err.git.status404.title': 'No longer exists',
  'err.git.status404.desc': 'This repository or object no longer exists. Refresh the list.',
};
