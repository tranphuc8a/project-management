/**
 * Cross-platform host abstraction (Constitution III: OS-specific behavior must sit
 * behind common interfaces, never scattered through business logic).
 *
 * PortHost is still a marker — its real shape is designed by the Port Management phase.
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

export interface ProcessHost {
  /**
   * The file `command` would run as, resolved the way this OS does (PATH, plus
   * PATHEXT on Windows), or null. Checked before spawning so "not found" is
   * reported the same way on every platform.
   */
  findExecutable(command: string, options: SpawnOptions): string | null;
  /** Always an argv array — callers never pass a shell string (Constitution V). */
  spawn(command: string, args: string[], options: SpawnOptions): ProcessHandle;
  /** Terminates the process and every process it spawned. */
  terminate(pid: number): Promise<void>;
  isAlive(pid: number): boolean;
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

export interface PortHost {
  readonly capability: "port-inspection";
}

export interface HostAdapters {
  shell: ShellDetector;
  fs: FsHost;
  process: ProcessHost;
  pty: PtyHost;
  ports: PortHost;
}
