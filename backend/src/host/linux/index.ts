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
import { snapshotProcfs } from "./procfs.js";
import { listListeningSockets } from "./proc-net.js";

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

function signal(target: number, name: NodeJS.Signals): void {
  try {
    process.kill(target, name);
  } catch {
    // Already gone (ESRCH), or not ours to signal (EPERM) — the caller checks what is left.
  }
}

/** A negative PID targets the whole process group the child leads. */
function signalGroup(pid: number, name: NodeJS.Signals): void {
  signal(-pid, name);
}

async function waitUntilGone(pids: number[], timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && pids.some(isPidAlive)) {
    await new Promise((resolve) => setTimeout(resolve, TERMINATE_POLL_MS));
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
  async terminate(pid, options = {}) {
    if (!options.force) {
      signalGroup(pid, "SIGTERM");
      await waitUntilGone([pid], TERMINATE_GRACE_MS);
    }
    // SIGKILL the group even if the leader exited — its children may not have.
    signalGroup(pid, "SIGKILL");
  },
  async terminateProcesses(pids, options = {}) {
    let alive = pids.filter(isPidAlive);
    if (!options.force) {
      for (const pid of alive) signal(pid, "SIGTERM");
      await waitUntilGone(alive, TERMINATE_GRACE_MS);
      alive = alive.filter(isPidAlive);
    }
    for (const pid of alive) signal(pid, "SIGKILL");
    await waitUntilGone(alive, 2_000);
    return alive.filter(isPidAlive);
  },
  isAlive: isPidAlive,
  snapshot: snapshotProcfs,
  dispose: () => {},
};

const ports: PortHost = {
  listListening: listListeningSockets,
};

export const linuxHostAdapters: HostAdapters = {
  shell,
  fs,
  process: processHost,
  pty: createNodePtyHost({ useConptyDll: false }),
  ports,
};
