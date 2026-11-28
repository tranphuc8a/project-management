import {
  GitCli,
  GitCommandError,
  GitNotRepositoryError,
  type GitCliOptions,
  type GitRunResult,
} from './cli';
import { DEFAULT_GIT_MAX_OUTPUT_BYTES, runGitProcess } from './process';
import { redactUrlCredentials } from './redact';

export const DEFAULT_CLONE_TIMEOUT_MS = 15 * 60_000;

/** git's own progress report while cloning, for example `Receiving objects:  45% (450/1000)`. */
export interface GitProgress {
  /** Phase label such as `Receiving objects` or `Resolving deltas`. */
  phase: string | null;
  /** 0-100, or `null` when the line has no percentage. */
  percent: number | null;
  /** The line itself, credential-masked. */
  message: string;
}

const PROGRESS_LINE = /^(?:remote: )?([A-Za-z][A-Za-z ]*?):\s+(\d{1,3})%/;

/** Splits git's stderr stream (progress lines end in `\r`, others in `\n`) into reports. */
export class ProgressParser {
  private pending = '';

  feed(text: string): GitProgress[] {
    const reports: GitProgress[] = [];
    this.pending += text;
    const parts = this.pending.split(/[\r\n]/);
    this.pending = parts.pop() ?? '';
    for (const part of parts) {
      const line = part.trim();
      if (!line) continue;
      const match = PROGRESS_LINE.exec(line);
      reports.push({
        phase: match?.[1] ?? null,
        percent: match?.[2] === undefined ? null : Math.min(100, Number(match[2])),
        message: redactUrlCredentials(line),
      });
    }
    return reports;
  }
}

export interface CloneOptions {
  url: string;
  /** Absolute path of the directory to create (must not exist, or be empty). */
  destination: string;
  /** Existing directory used as the working directory of the git process. */
  cwd: string;
  branch?: string;
  depth?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: GitProgress) => void;
}

export interface InitOptions {
  directory: string;
  initialBranch?: string;
}

/**
 * Git commands that do not need an existing repository: `init`, `clone` and `ls-remote`. Same
 * clean, non-interactive environment as {@link GitCli}: no prompts, ssh in batch mode, credentials
 * only from what the machine already has.
 */
export class GitRunner {
  private readonly options: GitCliOptions;

  constructor(options: GitCliOptions = {}) {
    this.options = options;
  }

  private async run(
    args: readonly string[],
    cwd: string,
    extra: {
      timeoutMs?: number;
      signal?: AbortSignal;
      onStderr?: (text: string) => void;
      env?: Record<string, string>;
    } = {},
  ): Promise<GitRunResult> {
    const raw = await runGitProcess(args, {
      cwd,
      timeoutMs: extra.timeoutMs ?? this.options.timeoutMs ?? 30_000,
      maxOutputBytes: this.options.maxOutputBytes ?? DEFAULT_GIT_MAX_OUTPUT_BYTES,
      env: { ...this.options.env, ...extra.env },
      ...(this.options.executable === undefined ? {} : { executable: this.options.executable }),
      ...(extra.signal === undefined ? {} : { signal: extra.signal }),
      ...(extra.onStderr === undefined ? {} : { onStderr: extra.onStderr }),
    });
    return { ...raw, stderr: redactUrlCredentials(raw.stderr) };
  }

  /** `true` when `directory` is itself the root of a working tree. */
  async isRepositoryRoot(directory: string): Promise<boolean> {
    try {
      await GitCli.open(directory, this.options);
      return true;
    } catch (error) {
      if (error instanceof GitNotRepositoryError) return false;
      throw error;
    }
  }

  /** Whether `name` is acceptable as a branch name. */
  async isValidBranchName(name: string, cwd: string): Promise<boolean> {
    if (name.startsWith('-')) return false;
    return (await this.run(['check-ref-format', '--branch', name], cwd)).exitCode === 0;
  }

  /** `git init` in an existing directory. The caller makes sure it is not a repository yet. */
  async init(options: InitOptions): Promise<void> {
    const args = [
      'init',
      '-q',
      ...(options.initialBranch ? [`--initial-branch=${options.initialBranch}`] : []),
    ];
    const result = await this.run(args, options.directory);
    if (result.exitCode !== 0) throw new GitCommandError(args, result);
  }

  /**
   * `git clone --progress`: never interactive, protocols limited to https, ssh and local files,
   * submodules not fetched. Throws {@link GitCommandError} on failure, timeout or cancellation
   * (`aborted`); the caller removes a half-made destination.
   */
  async clone(options: CloneOptions): Promise<void> {
    const args = [
      'clone',
      '--progress',
      ...(options.branch === undefined ? [] : ['--branch', options.branch]),
      ...(options.depth === undefined ? [] : ['--depth', String(options.depth)]),
      '--',
      options.url,
      options.destination,
    ];
    const parser = new ProgressParser();
    const onStderr = options.onProgress
      ? (text: string) => {
          for (const report of parser.feed(text)) options.onProgress?.(report);
        }
      : undefined;
    const result = await this.run(args, options.cwd, {
      timeoutMs: options.timeoutMs ?? DEFAULT_CLONE_TIMEOUT_MS,
      env: { GIT_ALLOW_PROTOCOL: 'file:https:ssh' },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(onStderr === undefined ? {} : { onStderr }),
    });
    if (result.exitCode !== 0) {
      throw new GitCommandError(args, result);
    }
  }
}
