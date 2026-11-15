import os from "node:os";
import path from "node:path";
import type {
  FsHost,
  HostAdapters,
  Platform,
  PortHost,
  ProcessHost,
  PtyHost,
  ShellDetector,
  TerminalShellId,
} from "../types.js";
import { isOnPath } from "../path-lookup.js";

// windows-cmd/powershell/powershell7/wsl-ubuntu have no equivalent on Linux —
// reported unavailable unconditionally rather than guessed at.
const SHELL_CANDIDATES: Partial<Record<TerminalShellId, string[]>> = {
  "linux-bash": ["bash"],
  zsh: ["zsh"],
  fish: ["fish"],
  "docker-exec": ["docker"],
  "ssh-remote": ["ssh"],
};

const shell: ShellDetector = {
  detectPlatform(): Platform {
    return "linux";
  },
  isShellAvailable(shellId: TerminalShellId): boolean {
    const names = SHELL_CANDIDATES[shellId];
    if (!names) return false;
    return isOnPath(names);
  },
};

const fs: FsHost = {
  resolveConfigDir(): string {
    const xdgConfigHome = process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config");
    return path.join(xdgConfigHome, "dev-workspace-portal");
  },
};

const processHost: ProcessHost = { capability: "process-exec-inspect-terminate" };
const pty: PtyHost = { capability: "pty-session" };
const ports: PortHost = { capability: "port-inspection" };

export const linuxHostAdapters: HostAdapters = { shell, fs, process: processHost, pty, ports };
