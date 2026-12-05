import { realpath } from 'node:fs/promises';
import type {
  GitBranchList,
  GitCommitSummary,
  GitDiff,
  GitHistory,
  GitRemote,
  GitStatus,
  GitTag,
} from '@dwp/contracts';
import {
  BRANCH_FORMAT,
  LOG_FORMAT,
  mergeDiffFiles,
  parseBranches,
  parseLog,
  parseNameStatus,
  parseNumstat,
  parseRemoteConfig,
  parseStatusPorcelainV2,
  parseTags,
} from './parsers';
import { DEFAULT_GIT_MAX_OUTPUT_BYTES, DEFAULT_GIT_TIMEOUT_MS, runGitProcess } from './process';
import { redactUrlCredentials } from './redact';
import { buildUntrackedDiff } from './untracked';

export * from './parsers';
export * from './process';
export * from './redact';
export * from './untracked';

export const DEFAULT_DIFF_MAX_BYTES = 256 * 1024;
const TAG_FORMAT = [
  '%(refname:short)',
  '%(objecttype)',
  '%(objectname)',
  '%(*objectname)',
  '%(creatordate:iso-strict)',
  '%(contents:subject)',
].join('%1f');

export class GitNotRepositoryError extends Error {
  readonly directory: string;
  constructor(directory: string, reason: string) {
    super(`Not a Git repository root: ${directory}. ${reason}`.trim());
    this.name = 'GitNotRepositoryError';
    this.directory = directory;
  }
}

export class GitCommandError extends Error {
  /** Arguments with credentials masked; never includes the executable path. */
  readonly args: readonly string[];
  readonly exitCode: number | null;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly truncated: boolean;

  constructor(
    args: readonly string[],
    result: {
      exitCode: number | null;
      stderr: string;
      timedOut: boolean;
      truncated: boolean;
      aborted?: boolean;
    },
  ) {
    const safeArgs = args.map(redactUrlCredentials);
    const reason = result.timedOut
      ? 'timed out'
      : result.aborted
        ? 'was cancelled'
        : result.truncated
          ? 'produced more output than allowed'
          : `exited with code ${result.exitCode ?? 'unknown'}`;
    super(`git ${safeArgs.slice(0, 3).join(' ')} ${reason}: ${result.stderr.trim()}`.trim());
    this.name = 'GitCommandError';
    this.args = safeArgs;
    this.exitCode = result.exitCode;
    this.stderr = result.stderr;
    this.timedOut = result.timedOut;
    this.truncated = result.truncated;
  }
}

export interface GitCliOptions {
  /** Executable name or path; defaults to `git` from PATH. */
  executable?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  /** Extra environment variables layered over the clean base (used by tests for isolation). */
  env?: Readonly<Record<string, string>>;
}

export interface GitRunOptions {
  timeoutMs?: number;
  maxOutputBytes?: number;
  /** Aborting kills the process tree; the result reports `aborted`. */
  signal?: AbortSignal;
  /** Stderr text as it arrives, credential-masked (progress output of fetch/clone). */
  onStderr?: (text: string) => void;
  /** Extra environment for this one command (for example `GIT_SEQUENCE_EDITOR`), over the clean base. */
  env?: Readonly<Record<string, string>>;
}

export interface GitRunResult {
  stdout: string;
  /** Credential-masked. */
  stderr: string;
  /** `null` when the process was killed (timeout or output limit). */
  exitCode: number | null;
  truncated: boolean;
  timedOut: boolean;
  aborted: boolean;
}

/**
 * Runs the system `git` for exactly one repository root. Commands are spawned as
 * executable + argument array (never through a shell) with a clean environment, a timeout and an
 * output cap; credentials in remote URLs are never returned.
 */
export class GitCli {
  readonly root: string;
  private readonly options: GitCliOptions;

  private constructor(root: string, options: GitCliOptions) {
    this.root = root;
    this.options = options;
  }

  /**
   * Opens `directory` as a repository. The directory must itself be the working-tree root
   * (`rev-parse --show-toplevel`); anything else is rejected with {@link GitNotRepositoryError}.
   */
  static async open(directory: string, options: GitCliOptions = {}): Promise<GitCli> {
    let resolved: string;
    try {
      resolved = await realpath(directory);
    } catch {
      throw new GitNotRepositoryError(directory, 'The directory does not exist.');
    }
    const probe = new GitCli(resolved, options);
    const result = await probe.run(['rev-parse', '--show-toplevel']);
    if (result.exitCode !== 0) {
      throw new GitNotRepositoryError(resolved, result.stderr.trim());
    }
    let toplevel: string;
    try {
      toplevel = await realpath(result.stdout.trim());
    } catch {
      throw new GitNotRepositoryError(resolved, 'The repository root could not be resolved.');
    }
    if (toplevel !== resolved) {
      throw new GitNotRepositoryError(
        resolved,
        'The directory is inside a repository but is not its root.',
      );
    }
    return probe;
  }

  /** Runs `git <args>` in the repository root. Never throws for a non-zero exit code. */
  async run(args: readonly string[], options: GitRunOptions = {}): Promise<GitRunResult> {
    const raw = await runGitProcess(args, {
      cwd: this.root,
      timeoutMs: options.timeoutMs ?? this.options.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS,
      maxOutputBytes:
        options.maxOutputBytes ?? this.options.maxOutputBytes ?? DEFAULT_GIT_MAX_OUTPUT_BYTES,
      ...(this.options.executable === undefined ? {} : { executable: this.options.executable }),
      ...(this.options.env === undefined && options.env === undefined
        ? {}
        : { env: { ...this.options.env, ...options.env } }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.onStderr === undefined
        ? {}
        : { onStderr: (text: string) => options.onStderr?.(redactUrlCredentials(text)) }),
    });
    return { ...raw, stderr: redactUrlCredentials(raw.stderr) };
  }

  /** Like {@link run} but throws {@link GitCommandError} on failure, timeout or truncation. */
  async runChecked(
    args: readonly string[],
    options: GitRunOptions & { allowTruncated?: boolean } = {},
  ): Promise<GitRunResult> {
    const result = await this.run(args, options);
    const truncatedFailure = result.truncated && !options.allowTruncated;
    if (result.timedOut || truncatedFailure || (!result.truncated && result.exitCode !== 0)) {
      throw new GitCommandError(args, result);
    }
    return result;
  }

  async hasCommits(): Promise<boolean> {
    return (await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'])).exitCode === 0;
  }

  async headOid(): Promise<string | null> {
    const result = await this.run(['rev-parse', '--verify', '--quiet', 'HEAD']);
    return result.exitCode === 0 ? result.stdout.trim() : null;
  }

  /** Raw `status --porcelain=v2` output; includes object ids, so it doubles as a state fingerprint. */
  async statusRaw(): Promise<string> {
    return (
      await this.runChecked(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'])
    ).stdout;
  }

  async status(): Promise<GitStatus> {
    return parseStatusPorcelainV2(await this.statusRaw());
  }

  /** `refname objectname` for every ref: changes whenever a branch or tag moves. */
  async refsSnapshot(): Promise<string> {
    return (await this.runChecked(['for-each-ref', '--format=%(refname) %(objectname)'])).stdout;
  }

  async log(options: { limit?: number; offset?: number } = {}): Promise<GitHistory> {
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 500);
    const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
    if (!(await this.hasCommits())) {
      return { commits: [], hasMore: false, limit, offset };
    }
    const result = await this.runChecked([
      'log',
      '-z',
      `--format=${LOG_FORMAT}`,
      `--max-count=${limit + 1}`,
      `--skip=${offset}`,
      '--end-of-options',
      'HEAD',
    ]);
    const commits: GitCommitSummary[] = parseLog(result.stdout);
    return { commits: commits.slice(0, limit), hasMore: commits.length > limit, limit, offset };
  }

  /** Whether `path` is an untracked file that `.gitignore` does not hide (exact file match). */
  async isUntracked(path: string): Promise<boolean> {
    const result = await this.runChecked([
      '--literal-pathspecs',
      'ls-files',
      '--others',
      '--exclude-standard',
      '-z',
      '--',
      path,
    ]);
    return result.stdout.split('\0').includes(path);
  }

  /**
   * Diff of the working tree (or the index with `staged`). With `untracked`, a `path` that Git
   * does not track (and does not ignore) is shown whole as a new file; anything else falls back
   * to the ordinary diff, so ignored files are never read this way.
   */
  async diff(
    options: { path?: string; staged?: boolean; untracked?: boolean; maxBytes?: number } = {},
  ): Promise<GitDiff> {
    const staged = options.staged ?? false;
    const maxBytes = options.maxBytes ?? DEFAULT_DIFF_MAX_BYTES;
    if (options.untracked && !staged && options.path !== undefined) {
      if (await this.isUntracked(options.path)) {
        const diff = await buildUntrackedDiff(this.root, options.path, maxBytes);
        if (diff) return diff;
      }
    }
    const base = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M'];
    if (staged) base.push('--cached');
    const pathspec = options.path === undefined ? [] : ['--', options.path];

    const nameStatus = await this.runChecked([...base, '--name-status', '-z', ...pathspec]);
    const numstat = await this.runChecked([...base, '--numstat', '-z', ...pathspec]);
    const patch = await this.runChecked([...base, ...pathspec], {
      maxOutputBytes: maxBytes,
      allowTruncated: true,
    });

    return {
      files: mergeDiffFiles(parseNameStatus(nameStatus.stdout), parseNumstat(numstat.stdout)),
      patch: patch.stdout,
      truncated: patch.truncated,
      staged,
      path: options.path ?? null,
    };
  }

  async branches(): Promise<GitBranchList> {
    const result = await this.runChecked([
      'for-each-ref',
      `--format=${BRANCH_FORMAT}`,
      'refs/heads',
      'refs/remotes',
    ]);
    const symbolic = await this.run(['symbolic-ref', '--quiet', '--short', 'HEAD']);
    const current = symbolic.exitCode === 0 ? symbolic.stdout.trim() : null;
    return {
      current,
      detached: current === null,
      branches: parseBranches(result.stdout),
    };
  }

  async remotes(): Promise<GitRemote[]> {
    // Exit code 1 simply means "no matching key".
    const result = await this.run([
      'config',
      '-z',
      '--get-regexp',
      '^remote\\..+\\.(url|pushurl)$',
    ]);
    if (result.exitCode !== 0 && result.exitCode !== 1) {
      throw new GitCommandError(['config'], result);
    }
    return parseRemoteConfig(result.stdout);
  }

  async tags(): Promise<GitTag[]> {
    const result = await this.runChecked([
      'for-each-ref',
      `--format=${TAG_FORMAT}`,
      '--sort=-creatordate',
      'refs/tags',
    ]);
    return parseTags(result.stdout);
  }

  /**
   * Whether `refs/<kind>/<name>` exists on `remote` (`ls-remote --exit-code`). Any other failure
   * (authentication, network, unknown remote) throws {@link GitCommandError}.
   */
  async remoteRefExists(
    remote: string,
    name: string,
    kind: 'heads' | 'tags',
    timeoutMs: number,
  ): Promise<boolean> {
    const args = ['ls-remote', '--exit-code', `--${kind}`, '--', remote, `refs/${kind}/${name}`];
    const result = await this.run(args, { timeoutMs });
    if (result.exitCode === 0) return true;
    if (result.exitCode === 2 && !result.timedOut) return false;
    throw new GitCommandError(args, result);
  }
}
