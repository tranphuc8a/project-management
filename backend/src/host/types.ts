/**
 * Cross-platform host abstraction (Constitution III: OS-specific behavior must sit
 * behind common interfaces, never scattered through business logic).
 */

export type Platform = "windows" | "linux";

export type TerminalShellId =
  | "windows-cmd"
  | "powershell"
  | "powershell7"
  | "git-bash"
  | "wsl-ubuntu"
  | "linux-bash"
  | "zsh"
  | "fish"
  | "docker-exec"
  | "ssh-remote";

export interface ShellCommand {
  executable: string;
  args: string[];
}

export interface ShellDetector {
  /** The current host platform, as reported to the frontend's status bar/settings. */
  detectPlatform(): Platform;
  /**
   * Whether a terminal profile's named shell appears to be installed on this
   * machine (PATH/common-install-location lookup only — never launches
   * anything). Used to flag, not block, a terminal profile (FR-017).
   */
  isShellAvailable(shell: TerminalShellId): boolean;
  /** The executable/args that open the given shell on this platform, or null if it has none here. */
  resolveShellExecutable(shell: TerminalShellId): ShellCommand | null;
  /** The shell a terminal opens when no terminal profile is chosen. */
  defaultShell(): ShellCommand;
}

export interface FsHost {
  /** Resolves the per-OS directory the application stores its own config/db in. */
  resolveConfigDir(): string;
}

export interface SpawnOptions {
  cwd: string;
  env: Record<string, string>;
}

/** A live OS process this application started. Output arrives as raw chunks, not lines. */
export interface ProcessHandle {
  readonly pid: number | undefined;
  onStdout(listener: (chunk: string) => void): void;
  onStderr(listener: (chunk: string) => void): void;
  onExit(listener: (code: number | null, signal: string | null) => void): void;
  /** Fires instead of onExit when the process could not be started at all (e.g. ENOENT). */
  onSpawnError(listener: (error: Error) => void): void;
}

/**
 * One OS process as a snapshot saw it. A PID alone does not identify a process —
 * the OS reuses PIDs — so `pid` + `startedAt` together are its identity.
 */
export interface ProcessInfo {
  pid: number;
  /** May name a process that has since exited: Windows never re-parents orphans. */
  ppid: number;
  /** Process group (Linux); null where the OS has none. */
  pgid: number | null;
  name: string;
  /** null when the OS withholds it (another user's process, without admin rights). */
  commandLine: string | null;
  /** Epoch milliseconds. */
  startedAt: number;
  /** User + kernel CPU time used so far. */
  cpuTimeMs: number;
  /** Working set (Windows) / resident set (Linux). */
  memoryBytes: number;
}

export interface TerminateOptions {
  /** Kill at once instead of first asking the process to exit. */
  force?: boolean;
}

export interface ProcessHost {
  /**
   * The file `command` would run as, resolved the way this OS does (PATH, plus
   * PATHEXT on Windows), or null. Checked before spawning so "not found" is
   * reported the same way on every platform.
   */
  findExecutable(command: string, options: SpawnOptions): string | null;
  /** Always an argv array — callers never pass a shell string (Constitution V). */
  spawn(command: string, args: string[], options: SpawnOptions): ProcessHandle;
  /**
   * Terminates a process this application spawned with `spawn`, together with
   * everything it started (its process group / process tree).
   */
  terminate(pid: number, options?: TerminateOptions): Promise<void>;
  /**
   * Terminates exactly these processes — callers pass a subtree they computed
   * and verified from a snapshot. Resolves to the PIDs that are still alive
   * afterwards (e.g. access denied).
   */
  terminateProcesses(pids: number[], options?: TerminateOptions): Promise<number[]>;
  isAlive(pid: number): boolean;
  /** Every process on the machine that the OS lets this user see. */
  snapshot(): Promise<ProcessInfo[]>;
  /** Stops any helper process the adapter keeps running between snapshots. */
  dispose(): void;
}

export interface PtySpawnOptions extends SpawnOptions {
  cols: number;
  rows: number;
}

export interface PtySession {
  readonly pid: number;
  onData(listener: (data: string) => void): void;
  onExit(listener: (exitCode: number, signal: number | undefined) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export interface PtyHost {
  spawn(executable: string, args: string[], options: PtySpawnOptions): PtySession;
}

/** A socket waiting for connections. Only TCP is inspected today; the record is protocol-tagged so others can join. */
export interface ListeningSocket {
  protocol: "tcp";
  family: 4 | 6;
  address: string;
  port: number;
  /** null when the OS does not reveal the owner. */
  pid: number | null;
}

export interface PortHost {
  listListening(): Promise<ListeningSocket[]>;
}

export interface HostAdapters {
  shell: ShellDetector;
  fs: FsHost;
  process: ProcessHost;
  pty: PtyHost;
  ports: PortHost;
}
