import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type {
  FsHost,
  HostAdapters,
  Platform,
  PortHost,
  ProcessHost,
  ShellCommand,
  ShellDetector,
  TerminalShellId,
} from "../types.js";
import { findExecutable, isOnPath } from "../path-lookup.js";
import { isPidAlive, toProcessHandle } from "../process-handle.js";
import { createNodePtyHost } from "../node-pty-host.js";

const TERMINATE_GRACE_MS = 3_000;
const TERMINATE_POLL_MS = 100;

function resolveShellExecutable(shellId: TerminalShellId): ShellCommand | null {
  switch (shellId) {
    case "linux-bash":
      return { executable: "bash", args: ["-l"] };
    case "zsh":
      return { executable: "zsh", args: ["-l"] };
    case "fish":
      return { executable: "fish", args: ["-l"] };
    case "docker-exec":
      return { executable: "docker", args: [] };
    case "ssh-remote":
      return { executable: "ssh", args: [] };
    case "windows-cmd":
    case "powershell":
    case "powershell7":
    case "git-bash":
    case "wsl-ubuntu":
      // Windows-only shells — no Linux equivalent to guess at.
      return null;
  }
}

const shell: ShellDetector = {
  detectPlatform(): Platform {
    return "linux";
  },
  isShellAvailable(shellId) {
    const command = resolveShellExecutable(shellId);
    return command !== null && isOnPath([command.executable]);
  },
  resolveShellExecutable,
  defaultShell() {
    return { executable: process.env.SHELL || "/bin/bash", args: ["-l"] };
  },
};

const fs: FsHost = {
  resolveConfigDir(): string {
    const xdgConfigHome = process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config");
    return path.join(xdgConfigHome, "dev-workspace-portal");
  },
};

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    // A negative PID targets the whole process group the child leads.
    process.kill(-pid, signal);
  } catch {
    // Group already gone.
  }
}

const processHost: ProcessHost = {
  findExecutable(command, options) {
    return findExecutable(command, options.cwd, options.env, {
      extensions: [],
      requireExecutePermission: true,
    });
  },
  spawn(command, args, options) {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      // Makes the child the leader of its own process group so terminate()
      // can signal it together with everything it spawns.
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return toProcessHandle(child);
  },
  async terminate(pid) {
    signalGroup(pid, "SIGTERM");
    const deadline = Date.now() + TERMINATE_GRACE_MS;
    while (Date.now() < deadline && isPidAlive(pid)) {
      await new Promise((resolve) => setTimeout(resolve, TERMINATE_POLL_MS));
    }
    // SIGKILL the group even if the leader exited — its children may not have.
    signalGroup(pid, "SIGKILL");
  },
  isAlive: isPidAlive,
};

const ports: PortHost = { capability: "port-inspection" };

export const linuxHostAdapters: HostAdapters = {
  shell,
  fs,
  process: processHost,
  pty: createNodePtyHost({ useConptyDll: false }),
  ports,
};
