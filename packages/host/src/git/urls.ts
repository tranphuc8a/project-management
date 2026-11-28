import { isAbsolute, posix, win32 } from 'node:path';
import { redactRemoteUrl } from './redact';

export class GitInvalidUrlError extends Error {
  constructor(reason: string) {
    super(`Invalid repository URL: ${reason}`);
    this.name = 'GitInvalidUrlError';
  }
}

export type GitUrlKind = 'https' | 'ssh' | 'scp' | 'file' | 'path';

export interface ParsedGitUrl {
  kind: GitUrlKind;
  /** What is handed to git (trimmed; otherwise exactly what the user wrote). */
  url: string;
  /** Credential-masked, safe for logs, errors and responses. */
  display: string;
  /** A folder name to clone into, derived from the last path segment. */
  suggestedName: string;
}

const MAX_URL_LENGTH = 4096;
const SCP_LIKE =
  /^([A-Za-z0-9._][A-Za-z0-9._-]*)@([A-Za-z0-9][A-Za-z0-9.-]*|\[[0-9A-Fa-f:.]+\]):(?!\/\/)(.+)$/;
const SAFE_USER = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** `https://host/org/my.repo.git` -> `my.repo`; falls back to `repository`. */
export function suggestDirectoryName(location: string): string {
  const segments = location
    .replace(/[?#].*$/, '')
    .split(/[/\\:]/)
    .filter((segment) => segment.length > 0);
  const last = (segments[segments.length - 1] ?? '').replace(/\.git$/i, '');
  const safe = last
    .replace(/[^A-Za-z0-9._ -]/g, '_')
    .replace(/^[.\- ]+/, '')
    .trim();
  return safe.length > 0 ? safe.slice(0, 200) : 'repository';
}

function checkHost(hostname: string): void {
  if (hostname.length === 0) throw new GitInvalidUrlError('the URL has no host.');
  if (hostname.startsWith('-') || hostname.includes('%') || /\s/.test(hostname)) {
    throw new GitInvalidUrlError('the host name is not valid.');
  }
}

/**
 * Validates a clone / remote URL and refuses anything that could make git run a command or leak a
 * credential. Allowed: `https://`, `ssh://`, scp-like `user@host:path`, `file://` and absolute local
 * paths. Refused: transport helpers (`ext::`, `fd::`...), URLs starting with `-`, other schemes
 * (`http`, `git`, `ftp`...), credentials embedded in the URL, relative paths, control characters.
 */
export function parseGitRemoteUrl(input: string): ParsedGitUrl {
  const url = input.trim();
  if (url.length === 0) throw new GitInvalidUrlError('the URL is empty.');
  if (url.length > MAX_URL_LENGTH) throw new GitInvalidUrlError('the URL is too long.');
  if (hasControlCharacter(url))
    throw new GitInvalidUrlError('the URL contains control characters.');
  if (url.startsWith('-')) throw new GitInvalidUrlError('the URL must not start with "-".');
  if (/^[A-Za-z][A-Za-z0-9+.-]*::/.test(url)) {
    throw new GitInvalidUrlError('transport helpers such as "ext::" are not allowed.');
  }

  // Local absolute path (POSIX or Windows drive), before anything that looks like scp syntax.
  if (url.startsWith('/') || /^[A-Za-z]:[\\/]/.test(url)) {
    if (!isAbsolute(url)) throw new GitInvalidUrlError('local repository paths must be absolute.');
    return {
      kind: 'path',
      url,
      display: url,
      suggestedName: suggestDirectoryName(url),
    };
  }

  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(url);
  if (schemeMatch) {
    const scheme = (schemeMatch[1] ?? '').toLowerCase();
    if (/\s/.test(url)) throw new GitInvalidUrlError('the URL must not contain spaces.');
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new GitInvalidUrlError('the URL could not be parsed.');
    }
    if (scheme === 'https') {
      if (parsed.username !== '' || parsed.password !== '') {
        throw new GitInvalidUrlError(
          'do not put credentials in the URL; configure a git credential helper instead.',
        );
      }
      checkHost(parsed.hostname);
      return {
        kind: 'https',
        url,
        display: redactRemoteUrl(url),
        suggestedName: suggestDirectoryName(parsed.pathname),
      };
    }
    if (scheme === 'ssh') {
      if (parsed.password !== '') {
        throw new GitInvalidUrlError('do not put a password in the URL; use an ssh key.');
      }
      if (parsed.username !== '' && !SAFE_USER.test(parsed.username)) {
        throw new GitInvalidUrlError('the user name is not valid.');
      }
      checkHost(parsed.hostname);
      return {
        kind: 'ssh',
        url,
        display: redactRemoteUrl(url),
        suggestedName: suggestDirectoryName(parsed.pathname),
      };
    }
    if (scheme === 'file') {
      if (parsed.hostname !== '' && parsed.hostname !== 'localhost') {
        throw new GitInvalidUrlError('file:// URLs must point to this machine.');
      }
      let path: string;
      try {
        path = decodeURIComponent(parsed.pathname);
      } catch {
        throw new GitInvalidUrlError('the file path is not valid.');
      }
      if (!path.startsWith('/') && !/^\/[A-Za-z]:/.test(path)) {
        throw new GitInvalidUrlError('file:// URLs need an absolute path.');
      }
      return {
        kind: 'file',
        url,
        display: url,
        suggestedName: suggestDirectoryName(path),
      };
    }
    throw new GitInvalidUrlError(
      `the scheme "${scheme}" is not allowed (use https, ssh, user@host:path, file or an absolute path).`,
    );
  }

  const scp = SCP_LIKE.exec(url);
  if (scp) {
    const path = scp[3] ?? '';
    if (/\s/.test(url)) throw new GitInvalidUrlError('the URL must not contain spaces.');
    return {
      kind: 'scp',
      url,
      display: url,
      suggestedName: suggestDirectoryName(path),
    };
  }

  throw new GitInvalidUrlError(
    'unrecognised format (use https://..., ssh://..., user@host:path, file://... or an absolute path).',
  );
}

/** Whether `name` is usable as a single new directory name (no separators, no dot segments). */
export function isSafeDirectoryName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 255 &&
    name !== '.' &&
    name !== '..' &&
    !name.startsWith('-') &&
    !hasControlCharacter(name) &&
    !/[\\/:*?"<>|]/.test(name) &&
    posix.basename(name) === name &&
    win32.basename(name) === name &&
    name === name.trim() &&
    !name.endsWith('.')
  );
}
