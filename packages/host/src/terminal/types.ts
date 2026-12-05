export interface TerminalOpenOptions {
  executable: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  cols: number;
  rows: number;
}

export interface TerminalExit {
  exitCode: number | null;
  /** Signal name (for example `SIGHUP`) when the shell died from a signal, otherwise null. */
  signal: string | null;
}

/** One batch of output. `seq` grows by one for every chunk of a session (first chunk is 1). */
export interface TerminalChunk {
  seq: number;
  data: string;
}

export interface TerminalSnapshot {
  /** Output text retained, in order. With `afterSeq` only chunks newer than it. */
  data: string;
  /** Sequence number of the newest chunk produced so far (0 when there was none). */
  lastSeq: number;
  /** True when output the caller has not seen was dropped (scrollback limit) or `reset` is set. */
  truncated: boolean;
  /** True when `afterSeq` was ahead of this session: `data` is the whole retained scrollback. */
  reset: boolean;
  /** Bytes (UTF-8) of output dropped by the scrollback limit since the session started. */
  droppedBytes: number;
}

export interface TerminalDisposable {
  dispose(): void;
}

export interface TerminalSession {
  readonly id: string;
  readonly pid: number;
  readonly cols: number;
  readonly rows: number;
  /** Sequence number of the newest chunk delivered so far (0 before any output). */
  readonly lastSeq: number;
  /** Null while the shell runs. */
  readonly exit: TerminalExit | null;
  /** Sends text exactly as typed (control keys included: Ctrl+C is `\x03`). */
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** Output retained for reconnecting clients; `afterSeq` limits it to chunks newer than that. */
  snapshot(afterSeq?: number): TerminalSnapshot;
  onData(listener: (chunk: TerminalChunk) => void): TerminalDisposable;
  /** Fires once; a listener added after the exit is called immediately. */
  onExit(listener: (exit: TerminalExit) => void): TerminalDisposable;
  /** Resolves once the shell exited and its pending output was delivered. */
  waitForExit(): Promise<TerminalExit>;
  /** Stops the shell and all processes it started, then resolves (idempotent). */
  kill(): Promise<void>;
}

export interface TerminalDriver {
  open(options: TerminalOpenOptions): Promise<TerminalSession>;
  /** Kills every live session and refuses further `open` calls. */
  dispose(): Promise<void>;
}

export type ShellUnavailableReason = 'executable_not_found' | 'not_a_file' | 'not_executable';

export interface DetectedShell {
  /** Display name, for example `bash`. */
  name: string;
  /** Absolute path when found; the declared command otherwise. */
  executable: string;
  available: boolean;
  /** Why it is unavailable; null when available. Never substituted by another shell. */
  reason: ShellUnavailableReason | null;
  source: 'env' | 'etc_shells' | 'path' | 'system';
  /** Default arguments to start an interactive session (for example `['-l']`). */
  args: readonly string[];
}

export interface ShellDetector {
  detect(): Promise<readonly DetectedShell[]>;
  /** Checks one executable (absolute path or command name) without substituting anything. */
  probe(executable: string): Promise<ExecutableProbeResult>;
}

export interface ExecutableProbeResult {
  available: boolean;
  resolvedPath: string | null;
  reason: ShellUnavailableReason | null;
}
