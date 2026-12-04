import type { Dictionary } from '../../types';
import type { errRepo as viErrRepo } from '../vi/err-repo';

export const errRepo: Dictionary<typeof viErrRepo> = {
  'err.repo.AUTH_FAILED.title': 'The remote rejected the authentication',
  'err.repo.AUTH_FAILED.desc': 'The git server rejected the credentials this machine has.',
  'err.repo.AUTH_FAILED.hint':
    'Authentication uses the ssh key or credential helper of the machine running the portal; the portal neither stores nor asks for passwords.',
  'err.repo.REMOTE_UNREACHABLE.title': 'Cannot reach the remote',
  'err.repo.REMOTE_UNREACHABLE.desc':
    'The host could not be resolved or reached, the remote does not exist, or there was a TLS error.',
  'err.repo.REMOTE_UNREACHABLE.hint': 'Check the URL and the network connection, then try again.',
  'err.repo.TIMEOUT.title': 'Timed out',
  'err.repo.TIMEOUT.desc': 'The server did not answer in time, so the operation was stopped.',
  'err.repo.TIMEOUT.hint':
    'Check the network or the remote and try again (a large clone can use a small depth).',
  'err.repo.INVALID_URL.title': 'The URL is invalid or unsafe',
  'err.repo.INVALID_URL.desc':
    'Only https://, ssh://, user@host:path, file:// or an absolute local path is accepted.',
  'err.repo.INVALID_URL.hint':
    'Remove passwords or tokens from the URL: the portal does not store credentials. Authentication uses the ssh key or credential helper of the machine running the portal; the portal neither stores nor asks for passwords.',
  'err.repo.TARGET_EXISTS.title': 'The target folder already exists',
  'err.repo.TARGET_EXISTS.desc':
    'The target folder is not empty, is a file, or is already registered as a repository.',
  'err.repo.TARGET_EXISTS.hint': 'Rename the target folder or choose another parent folder.',
  'err.repo.ALREADY_A_REPOSITORY.title': 'The folder is already a Git repository',
  'err.repo.ALREADY_A_REPOSITORY.desc':
    'An existing repository is never overwritten; git init was skipped.',
  'err.repo.REPO_PATH_CONFLICT.title': 'This folder is already registered',
  'err.repo.REPO_PATH_CONFLICT.desc': 'Each folder appears only once in the repository list.',
  'err.repo.REPO_PATH_CONFLICT.hint': 'Find that repository in the list.',
  'err.repo.REPO_PATH_NOT_ALLOWED.title': 'The path is not allowed',
  'err.repo.REPO_PATH_NOT_ALLOWED.desc':
    'The root folder, system folders, the home folder, key stores (~/.ssh, ~/.aws…) and the portal data folder cannot be registered.',
  'err.repo.REPO_PATH_NOT_ALLOWED.hint': 'Choose a specific project folder.',
  'err.repo.REPO_PATH_INVALID.title': 'The path is not valid',
  'err.repo.REPO_PATH_INVALID.desc': 'The folder does not exist or is not a folder.',
  'err.repo.REPO_PATH_INVALID.hint': 'Check the absolute path (it is case-sensitive).',
  'err.repo.REPO_NOT_FOUND.title': 'Repository not found',
  'err.repo.REPO_NOT_FOUND.desc': 'This repository was removed from the list or does not exist.',
  'err.repo.REPO_NOT_FOUND.hint': 'Go back to the repository list.',
  'err.repo.CLONE_JOB_NOT_FOUND.title': 'The clone progress is no longer available',
  'err.repo.CLONE_JOB_NOT_FOUND.desc':
    'The clone job is no longer in the server memory (it may have restarted).',
  'err.repo.CLONE_JOB_NOT_FOUND.hint':
    'Check the repository list: if the clone finished, the repository is still there.',
  'err.repo.CANCELLED.title': 'Clone cancelled',
  'err.repo.CANCELLED.desc': 'The half-created folder was cleaned up.',
  'err.repo.GIT_UNAVAILABLE.title': 'Cannot run git',
  'err.repo.GIT_UNAVAILABLE.desc': 'The server could not find or run the git command.',
  'err.repo.GIT_UNAVAILABLE.hint': 'Check that git is installed.',
};
