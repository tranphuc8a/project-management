import os from "node:os";
import path from "node:path";
import nodeFs from "node:fs";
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

/**
 * git-bash/zsh/fish aren't native to Windows, so PATH alone often won't find
 * them — their common install locations are checked too. This is a
 * best-effort availability hint (FR-017), never a guarantee.
 */
const SHELL_CANDIDATES: Record<TerminalShellId, string[]> = {
  "windows-cmd": ["cmd.exe"],
  powershell: ["powershell.exe", "WindowsPowerShell\\v1.0\\powershell.exe"],
  powershell7: ["pwsh.exe"],
  "git-bash": ["bash.exe", "Git\\bin\\bash.exe", "Git\\usr\\bin\\bash.exe"],
  "wsl-ubuntu": ["wsl.exe"],
  "linux-bash": ["bash.exe"],
  zsh: ["zsh.exe"],
  fish: ["fish.exe"],
  "docker-exec": ["docker.exe"],
  "ssh-remote": ["ssh.exe"],
};

const EXTRA_SEARCH_DIRS = [
  "C:\\Program Files\\Git\\bin",
  "C:\\Program Files\\Git\\usr\\bin",
  path.join(os.homedir(), "AppData", "Local", "Programs", "Git", "bin"),
];

const shell: ShellDetector = {
  detectPlatform(): Platform {
    return "windows";
  },
  isShellAvailable(shellId: TerminalShellId): boolean {
    const names = SHELL_CANDIDATES[shellId];
    if (isOnPath(names)) return true;
    return EXTRA_SEARCH_DIRS.some((dir) =>
      names.some((name) => {
        try {
          return nodeFs.existsSync(path.join(dir, path.basename(name)));
        } catch {
          return false;
        }
      }),
    );
  },
};

const fs: FsHost = {
  resolveConfigDir(): string {
    const appData = process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "dev-workspace-portal");
  },
};

const processHost: ProcessHost = { capability: "process-exec-inspect-terminate" };
const pty: PtyHost = { capability: "pty-session" };
const ports: PortHost = { capability: "port-inspection" };

export const windowsHostAdapters: HostAdapters = { shell, fs, process: processHost, pty, ports };
