/**
 * Cross-platform host abstraction (Constitution III: OS-specific behavior must sit
 * behind common interfaces, never scattered through business logic).
 *
 * Phase 1 only exercises FsHost and ShellDetector. ProcessHost, PtyHost, and PortHost
 * are defined now so later phases (3, 3, 5 respectively) implement against a stable
 * contract instead of inventing their own platform-detection code.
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

export interface ShellDetector {
  /** The current host platform, as reported to the frontend's status bar/settings. */
  detectPlatform(): Platform;
  /**
   * Whether a terminal profile's named shell appears to be installed on this
   * machine (PATH/common-install-location lookup only — never launches
   * anything). Used to flag, not block, a terminal profile (FR-017).
   */
  isShellAvailable(shell: TerminalShellId): boolean;
}

export interface FsHost {
  /** Resolves the per-OS directory the application stores its own config/db in. */
  resolveConfigDir(): string;
}

/**
 * ProcessHost, PtyHost, and PortHost are intentionally a single marker method each.
 * Their real shape is designed by the phase that implements them (Execution &
 * Terminal Engine; Port Management) — defining a full speculative API now would be
 * guessing at requirements those phases haven't specified yet.
 */
export interface ProcessHost {
  readonly capability: "process-exec-inspect-terminate";
}

export interface PtyHost {
  readonly capability: "pty-session";
}

export interface PortHost {
  readonly capability: "port-inspection";
}

export class NotImplementedInPhaseError extends Error {
  constructor(capability: string, owningPhase: string) {
    super(`${capability} is not implemented in this phase; see ${owningPhase}.`);
    this.name = "NotImplementedInPhaseError";
  }
}

export interface HostAdapters {
  shell: ShellDetector;
  fs: FsHost;
  process: ProcessHost;
  pty: PtyHost;
  ports: PortHost;
}
