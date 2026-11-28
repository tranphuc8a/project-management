import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import type {
  GitBranchList,
  GitCommitSummary,
  GitDiff,
  GitHistory,
  GitRemote,
  GitStatus,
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
} from './parsers';
import { redactUrlCredentials } from './redact';

export * from './parsers';
export * from './redact';

export const DEFAULT_GIT_TIMEOUT_MS = 30_000;
export const DEFAULT_GIT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
export const DEFAULT_DIFF_MAX_BYTES = 256 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;

export class GitUnavailableError extends Error {
  constructor(message = 'The git executable could not be started.') {
    super(message);
    this.name = 'GitUnavailableError';
  }
}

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
    result: { exitCode: number | null; stderr: string; timedOut: boolean; truncated: boolean },
  ) {
    const safeArgs = args.map(redactUrlCredentials);
    const reason = result.timedOut
      ? 'timed out'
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
}

export interface GitRunResult {
  stdout: string;
  /** Credential-masked. */
  stderr: string;
  /** `null` when the process was killed (timeout or output limit). */
  exitCode: number | null;
  truncated: boolean;
  timedOut: boolean;
}

const INHERITED_ENVIRONMENT = [
  'PATH',
  'Path',
  'PATHEXT',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'SystemRoot',
  'SYSTEMROOT',
  'COMSPEC',
  'TEMP',
  'TMP',
  'TMPDIR',
  'USER',
  'LOGNAME',
  'SSH_AUTH_SOCK',
  'XDG_CONFIG_HOME',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
  'GIT_CONFIG_NOSYSTEM',
  'GIT_SSH',
  'GIT_SSH_COMMAND',
] as const;

function cleanEnvironment(extra: Readonly<Record<string, string>> | undefined) {
  const env: Record<string, string> = {};
  for (const key of INHERITED_ENVIRONMENT) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  env.GIT_TERMINAL_PROMPT = '0';
  env.GCM_INTERACTIVE = 'never';
  env.SSH_ASKPASS_REQUIRE = 'never';
  env.LC_ALL = 'C';
  env.LANG = 'C';
  env.GIT_PAGER = 'cat';
  env.GIT_EDITOR = 'true';
  env.GIT_SEQUENCE_EDITOR = 'true';
  env.GIT_MERGE_AUTOEDIT = 'no';
  env.GIT_OPTIONAL_LOCKS = '0';
  // Path arguments are file names, never `:(glob)` / `:(top)` pathspec magic.
  env.GIT_LITERAL_PATHSPECS = '1';
  env.GIT_SSH_COMMAND ??= 'ssh -o BatchMode=yes';
  return { ...env, ...extra };
}

/** Global options placed before every sub-command. */
const GLOBAL_ARGUMENTS = [
  '--no-pager',
  '-c',
  'core.quotepath=false',
  // `ext::` transports run arbitrary commands: never allow them through a remote URL.
  '-c',
  'protocol.ext.allow=never',
  '-c',
  'core.fsmonitor=false',
] as const;

/** Trims a possibly cut buffer back to a complete UTF-8 sequence before decoding. */
function decodeUtf8(buffer: Buffer): string {
  let end = buffer.length;
  let back = 0;
  while (end > 0 && back < 4) {
    const byte = buffer[end - 1] ?? 0;
    if ((byte & 0xc0) === 0x80) {
      end -= 1;
      back += 1;
      continue;
    }
    if (byte >= 0xc0) {
      const needed = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : 2;
      if (back + 1 < needed) end -= 1;
    }
    break;
  }
  return buffer.subarray(0, end).toString('utf8');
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
  run(args: readonly string[], options: GitRunOptions = {}): Promise<GitRunResult> {
    const timeoutMs = options.timeoutMs ?? this.options.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS;
    const maxOutputBytes =
      options.maxOutputBytes ?? this.options.maxOutputBytes ?? DEFAULT_GIT_MAX_OUTPUT_BYTES;

    return new Promise((resolve, reject) => {
      const child = spawn(this.options.executable ?? 'git', [...GLOBAL_ARGUMENTS, ...args], {
        cwd: this.root,
        env: cleanEnvironment(this.options.env),
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32',
      });

      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let truncated = false;
      let timedOut = false;
      let settled = false;

      const kill = () => {
        try {
          if (process.platform !== 'win32' && child.pid !== undefined) {
            process.kill(-child.pid, 'SIGKILL');
          } else {
            child.kill('SIGKILL');
          }
        } catch {
          // Already gone.
        }
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => {
        if (truncated) return;
        const room = maxOutputBytes - stdoutBytes;
        if (chunk.length > room) {
          if (room > 0) stdout.push(chunk.subarray(0, room));
          stdoutBytes = maxOutputBytes;
          truncated = true;
          kill();
          return;
        }
        stdout.push(chunk);
        stdoutBytes += chunk.length;
      });
      child.stderr.on('data', (chunk: Buffer) => {
        const room = MAX_STDERR_BYTES - stderrBytes;
        if (room <= 0) return;
        stderr.push(chunk.subarray(0, room));
        stderrBytes += Math.min(chunk.length, room);
      });
      child.once('error', (error: NodeJS.ErrnoException) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          error.code === 'ENOENT'
            ? new GitUnavailableError()
            : new GitUnavailableError(`git could not be started: ${error.message}`),
        );
      });
      child.once('close', (exitCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          stdout: decodeUtf8(Buffer.concat(stdout)),
          stderr: redactUrlCredentials(decodeUtf8(Buffer.concat(stderr))),
          exitCode: truncated || timedOut ? null : exitCode,
          truncated,
          timedOut,
        });
      });
    });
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

  async diff(
    options: { path?: string; staged?: boolean; maxBytes?: number } = {},
  ): Promise<GitDiff> {
    const staged = options.staged ?? false;
    const maxBytes = options.maxBytes ?? DEFAULT_DIFF_MAX_BYTES;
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
}
