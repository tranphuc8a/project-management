import { spawn } from 'node:child_process';

export const DEFAULT_GIT_TIMEOUT_MS = 30_000;
export const DEFAULT_GIT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
export const MAX_STDERR_BYTES = 64 * 1024;

export class GitUnavailableError extends Error {
  constructor(message = 'The git executable could not be started.') {
    super(message);
    this.name = 'GitUnavailableError';
  }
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

/** Seconds ssh waits for the TCP connection before giving up (so an unreachable host never hangs). */
const SSH_CONNECT_TIMEOUT_SECONDS = 20;

/**
 * Adds `-o BatchMode=yes` (never ask for a password or passphrase) and a connect timeout to the
 * user's own ssh command, keeping everything else of their configuration. Anything the user
 * already set explicitly is left alone; a custom `GIT_SSH` program cannot be extended and is kept.
 */
export function batchModeSshCommand(existing: string | undefined): string | undefined {
  if (existing === undefined || existing.trim().length === 0) {
    return `ssh -o BatchMode=yes -o ConnectTimeout=${SSH_CONNECT_TIMEOUT_SECONDS}`;
  }
  let command = existing.trim();
  if (!/\bBatchMode\b/i.test(command)) command += ' -o BatchMode=yes';
  if (!/\bConnectTimeout\b/i.test(command)) {
    command += ` -o ConnectTimeout=${SSH_CONNECT_TIMEOUT_SECONDS}`;
  }
  return command;
}

/**
 * Clean, non-interactive environment for git: nothing from the parent is inherited except what git
 * needs to find the user's configuration and agents. Credentials come from the machine's own setup
 * (ssh-agent, credential helper); git never prompts and nothing here stores a secret.
 */
export function gitEnvironment(
  extra: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of INHERITED_ENVIRONMENT) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  env.GIT_TERMINAL_PROMPT = '0';
  // An empty (not unset) value also blocks the `core.askPass` / `SSH_ASKPASS` fallbacks.
  env.GIT_ASKPASS = '';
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
  const merged = { ...env, ...extra };
  if (merged.GIT_SSH === undefined || merged.GIT_SSH_COMMAND !== undefined) {
    const command = batchModeSshCommand(merged.GIT_SSH_COMMAND);
    if (command !== undefined) merged.GIT_SSH_COMMAND = command;
  }
  return merged;
}

/** Global options placed before every sub-command. */
export const GIT_GLOBAL_ARGUMENTS = [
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
export function decodeUtf8(buffer: Buffer): string {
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

export interface GitProcessOptions {
  executable?: string;
  cwd: string;
  env?: Readonly<Record<string, string>>;
  timeoutMs: number;
  maxOutputBytes: number;
  /** Aborting kills the whole process tree; the result reports `aborted`. */
  signal?: AbortSignal;
  /** Raw stderr text as it arrives (progress lines); not credential-masked. */
  onStderr?: (text: string) => void;
}

export interface GitProcessResult {
  stdout: string;
  /** Not masked: callers redact. */
  stderr: string;
  exitCode: number | null;
  truncated: boolean;
  timedOut: boolean;
  aborted: boolean;
}

/** Spawns git (never through a shell) and collects its output under a timeout and a size cap. */
export function runGitProcess(
  args: readonly string[],
  options: GitProcessOptions,
): Promise<GitProcessResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      resolve({
        stdout: '',
        stderr: '',
        exitCode: null,
        truncated: false,
        timedOut: false,
        aborted: true,
      });
      return;
    }
    const child = spawn(options.executable ?? 'git', [...GIT_GLOBAL_ARGUMENTS, ...args], {
      cwd: options.cwd,
      env: gitEnvironment(options.env),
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
    let aborted = false;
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
    }, options.timeoutMs);
    const onAbort = () => {
      aborted = true;
      kill();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      if (truncated) return;
      const room = options.maxOutputBytes - stdoutBytes;
      if (chunk.length > room) {
        if (room > 0) stdout.push(chunk.subarray(0, room));
        stdoutBytes = options.maxOutputBytes;
        truncated = true;
        kill();
        return;
      }
      stdout.push(chunk);
      stdoutBytes += chunk.length;
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (options.onStderr) {
        try {
          options.onStderr(chunk.toString('utf8'));
        } catch {
          // A faulty progress listener must not break the command.
        }
      }
      const room = MAX_STDERR_BYTES - stderrBytes;
      if (room <= 0) return;
      stderr.push(chunk.subarray(0, room));
      stderrBytes += Math.min(chunk.length, room);
    });
    child.once('error', (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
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
      options.signal?.removeEventListener('abort', onAbort);
      resolve({
        stdout: decodeUtf8(Buffer.concat(stdout)),
        stderr: decodeUtf8(Buffer.concat(stderr)),
        exitCode: truncated || timedOut || aborted ? null : exitCode,
        truncated,
        timedOut,
        aborted,
      });
    });
  });
}
