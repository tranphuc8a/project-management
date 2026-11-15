import os from "node:os";
import type { ProcessHost } from "../host/types.js";

/** research.md "Git: CLI, not a library": status v2, switch/restore, optional-locks all exist from here on. */
export const MIN_GIT_VERSION: readonly [number, number] = [2, 25];

export type GitUnavailableReason = "git-missing" | "git-too-old" | "not-a-repository";

export class GitUnavailableError extends Error {
  constructor(
    readonly reason: GitUnavailableReason,
    message: string,
  ) {
    super(message);
  }
}

export interface GitResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  /** stdout went past the size limit and was cut. */
  truncated: boolean;
  cancelled: boolean;
}

export interface RunOptions {
  /** Read-only commands never take optional locks, so they cannot collide with the developer's own Git. */
  readOnly?: boolean;
  /** Called with output as it arrives (long operations stream it to the UI). */
  onOutput?: (text: string, stream: "stdout" | "stderr") => void;
  maxOutputBytes?: number;
}

export interface RunningGit {
  result: Promise<GitResult>;
  cancel: () => void;
}

const DEFAULT_MAX_OUTPUT = 64 * 1024 * 1024;

/**
 * Runs the `git` executable — always an argument list, never a shell string
 * (FR-039) — with an environment that keeps it from ever waiting on a person
 * (research.md "Git: environment and safety"):
 * - no prompts: no terminal prompt, and no askpass program either — Git falls
 *   back to SSH_ASKPASS when GIT_ASKPASS is unset, and a prompt window nobody
 *   sees would hang the operation. Credential helpers still run (FR-038);
 * - a no-op editor: merge, revert and rebase --continue keep their default messages;
 * - no pager, no color, paths printed verbatim.
 */
export class GitRunner {
  private executable: string | null | undefined;
  private versionError: GitUnavailableError | null = null;

  constructor(private readonly processHost: Pick<ProcessHost, "findExecutable" | "spawn" | "terminate">) {}

  /** Resolves `git` once; throws GitUnavailableError when it is missing or too old. */
  async ensureGit(): Promise<string> {
    if (this.executable === undefined) {
      this.executable = this.processHost.findExecutable("git", { cwd: os.homedir(), env: processEnv() });
      if (this.executable) {
        const { stdout } = await this.spawn(this.executable, os.homedir(), ["--version"], {}).result;
        const match = /(\d+)\.(\d+)/.exec(stdout);
        const [major, minor] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
        if (major < MIN_GIT_VERSION[0] || (major === MIN_GIT_VERSION[0] && minor < MIN_GIT_VERSION[1])) {
          this.versionError = new GitUnavailableError(
            "git-too-old",
            `Git ${MIN_GIT_VERSION.join(".")} or newer is needed; found ${stdout.trim() || "an unknown version"}`,
          );
        }
      }
    }
    if (!this.executable) throw new GitUnavailableError("git-missing", "Git is not installed or not on PATH");
    if (this.versionError) throw this.versionError;
    return this.executable;
  }

  async run(cwd: string, args: string[], options: RunOptions = {}): Promise<GitResult> {
    return (await this.start(cwd, args, options)).result;
  }

  /** For long operations: the result, plus a way to stop it. */
  async start(cwd: string, args: string[], options: RunOptions = {}): Promise<RunningGit> {
    return this.spawn(await this.ensureGit(), cwd, args, options);
  }

  private spawn(executable: string, cwd: string, args: string[], options: RunOptions): RunningGit {
    const { GIT_ASKPASS: _gitAskpass, SSH_ASKPASS: _sshAskpass, ...inherited } = processEnv();
    const env: Record<string, string> = {
      ...inherited,
      GIT_TERMINAL_PROMPT: "0",
      GIT_EDITOR: "true",
      GIT_SEQUENCE_EDITOR: "true",
      GIT_PAGER: "cat",
      PAGER: "cat",
    };
    if (options.readOnly) env.GIT_OPTIONAL_LOCKS = "0";
    const handle = this.processHost.spawn(
      executable,
      ["-c", "core.quotepath=off", "-c", "color.ui=false", "-c", "core.askPass=", ...args],
      { cwd, env },
    );
    const limit = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let cancelled = false;

    const result = new Promise<GitResult>((resolve) => {
      handle.onStdout((chunk) => {
        options.onOutput?.(chunk, "stdout");
        if (stdout.length + chunk.length > limit) {
          stdout += chunk.slice(0, Math.max(0, limit - stdout.length));
          truncated = true;
        } else {
          stdout += chunk;
        }
      });
      handle.onStderr((chunk) => {
        options.onOutput?.(chunk, "stderr");
        stderr = (stderr + chunk).slice(-256 * 1024);
      });
      handle.onExit((code) => resolve({ exitCode: code, stdout, stderr, truncated, cancelled }));
      handle.onSpawnError((error) =>
        resolve({ exitCode: null, stdout, stderr: `Could not run git: ${error.message}`, truncated, cancelled }),
      );
    });

    return {
      result,
      cancel: () => {
        cancelled = true;
        if (handle.pid !== undefined) void this.processHost.terminate(handle.pid, { force: true });
      },
    };
  }
}

function processEnv(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<string, string>;
}
