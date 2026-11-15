import os from "node:os";
import path from "node:path";
import nodeFs from "node:fs";
import { execFile } from "node:child_process";
import crossSpawn from "cross-spawn";
import type {
  FsHost,
  HostAdapters,
  Platform,
  PortHost,
  ProcessHost,
  ShellCommand,
  ShellDetector,
  TerminalShellId,
  TerminateOptions,
} from "../types.js";
import { findExecutable, isOnPath } from "../path-lookup.js";
import { isPidAlive, toProcessHandle } from "../process-handle.js";
import { createNodePtyHost } from "../node-pty-host.js";
import { startedBy, type KilledProcess } from "../process-tree.js";
import { CimSession } from "./cim-session.js";
import { listListeningSockets } from "./netstat.js";

/**
 * Windows' own tools by full path, so a same-named program earlier on PATH is
 * never run instead.
 */
function systemTool(...relativePath: string[]): string {
  const full = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...relativePath);
  return nodeFs.existsSync(full) ? full : relativePath[relativePath.length - 1];
}

const TASKKILL = systemTool("taskkill.exe");
const NETSTAT = systemTool("NETSTAT.EXE");
const POWERSHELL = systemTool("WindowsPowerShell", "v1.0", "powershell.exe");

const GRACE_MS = 3_000;
const POLL_MS = 100;

// Git for Windows' bash is preferred over whatever `bash.exe` PATH finds first,
// which on many machines is WSL's System32 launcher rather than Git Bash.
const GIT_BASH_LOCATIONS = [
  "C:\\Program Files\\Git\\bin\\bash.exe",
  "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
  path.join(os.homedir(), "AppData", "Local", "Programs", "Git", "bin", "bash.exe"),
];

function resolveShellExecutable(shellId: TerminalShellId): ShellCommand | null {
  switch (shellId) {
    case "windows-cmd":
      return { executable: "cmd.exe", args: [] };
    case "powershell":
      return { executable: "powershell.exe", args: ["-NoLogo"] };
    case "powershell7":
      return { executable: "pwsh.exe", args: ["-NoLogo"] };
    case "git-bash": {
      const found = GIT_BASH_LOCATIONS.find((p) => nodeFs.existsSync(p));
      return { executable: found ?? "bash.exe", args: ["--login", "-i"] };
    }
    case "wsl-ubuntu":
      return { executable: "wsl.exe", args: ["-d", "Ubuntu"] };
    case "zsh":
      return { executable: "zsh.exe", args: [] };
    case "fish":
      return { executable: "fish.exe", args: [] };
    case "docker-exec":
      return { executable: "docker.exe", args: [] };
    case "ssh-remote":
      return { executable: "ssh.exe", args: [] };
    case "linux-bash":
      // Not a Windows shell — Git Bash and WSL are the Windows equivalents.
      return null;
  }
}

const shell: ShellDetector = {
  detectPlatform(): Platform {
    return "windows";
  },
  isShellAvailable(shellId) {
    const command = resolveShellExecutable(shellId);
    if (!command) return false;
    if (path.isAbsolute(command.executable)) return nodeFs.existsSync(command.executable);
    return isOnPath([command.executable]);
  },
  resolveShellExecutable,
  defaultShell() {
    return { executable: "powershell.exe", args: ["-NoLogo"] };
  },
};

const fs: FsHost = {
  resolveConfigDir(): string {
    const appData = process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "dev-workspace-portal");
  },
};

/**
 * cross-spawn rather than child_process.spawn: Node refuses to launch .cmd/.bat
 * files (npm, mvn, gradlew.bat, …) without a shell, and cross-spawn is the
 * tested way to route those through cmd.exe with every argument escaped
 * (research.md "Spawning .cmd/.bat commands on Windows without shell: true").
 * A real .exe is spawned directly, with no shell involved.
 */
const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";

const cim = new CimSession({ executable: POWERSHELL });

/** taskkill's exit code: 0 when every listed process accepted the request. */
function taskkill(args: string[]): Promise<number> {
  return new Promise((resolve) => {
    execFile(TASKKILL, args, { windowsHide: true }, (error) => {
      resolve(error ? Number((error as NodeJS.ErrnoException).code) || 1 : 0);
    });
  });
}

async function waitUntilGone(pids: number[], timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && pids.some(isPidAlive)) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/**
 * Exactly these PIDs — never `/T`: taskkill walks the tree by parent PID alone,
 * which also reaches unrelated processes whose long-dead parent had the same
 * PID (research.md "Findings during implementation").
 *
 * Without `/F` taskkill asks each process to close; console programs cannot be
 * asked that way from outside their console, so they are forced right after.
 */
async function terminateProcesses(pids: number[], options: TerminateOptions = {}): Promise<number[]> {
  const pidArgs = (list: number[]) => list.flatMap((pid) => ["/PID", String(pid)]);
  let alive = pids.filter(isPidAlive);
  if (alive.length === 0) return [];
  if (!options.force) {
    if ((await taskkill(pidArgs(alive))) === 0) await waitUntilGone(alive, GRACE_MS);
    alive = alive.filter(isPidAlive);
  }
  if (alive.length > 0) {
    await taskkill([...pidArgs(alive), "/F"]);
    await waitUntilGone(alive, 2_000);
  }
  return alive.filter(isPidAlive);
}

/** When each process this adapter spawned was started (just before the spawn call), until it exits. */
const spawnedAt = new Map<number, number>();

/**
 * Terminates a process this application spawned and everything it started.
 *
 * The process itself is ours beyond doubt — Node still holds its handle, so its
 * PID cannot have been reused — and is terminated at once. Its descendants are
 * found in a snapshot, which can take seconds when PowerShell has to start: a
 * descendant names a killed process as its parent *and* started after that
 * process did and before it was killed. Processes that merely carry a stale
 * parent PID started earlier, so they are never included.
 */
async function terminateTree(pid: number, options: TerminateOptions): Promise<void> {
  const pending = cim.snapshot().catch(() => null);
  await terminateProcesses([pid], options);
  let killedAt = Date.now();
  const killed = new Map<number, KilledProcess>([
    [pid, { startedAt: spawnedAt.get(pid) ?? Number.POSITIVE_INFINITY, killedAt }],
  ]);

  let snapshot = await pending;
  for (let round = 0; round < 3 && snapshot; round++) {
    const root = snapshot.find((p) => p.pid === pid);
    if (root && Math.abs(root.startedAt - killed.get(pid)!.startedAt) < 2_000) {
      // Snapshot taken before the root died: its own start time is exact.
      killed.set(pid, { startedAt: root.startedAt, killedAt: killed.get(pid)!.killedAt });
    }
    const targets = startedBy(snapshot, killed);
    if (targets.length === 0) return;
    await terminateProcesses(
      targets.map((t) => t.pid),
      options,
    );
    killedAt = Date.now();
    for (const target of targets) killed.set(target.pid, { startedAt: target.startedAt, killedAt });
    // Another look for children started between that snapshot and these terminations.
    snapshot = await cim.snapshot().catch(() => null);
  }
}

const processHost: ProcessHost = {
  findExecutable(command, options) {
    const pathExt = options.env.PATHEXT ?? process.env.PATHEXT ?? DEFAULT_PATHEXT;
    return findExecutable(command, options.cwd, options.env, {
      extensions: pathExt.split(";").filter(Boolean),
      requireExecutePermission: false,
    });
  },
  spawn(command, args, options) {
    const before = Date.now();
    const child = crossSpawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const pid = child.pid;
    if (pid !== undefined) {
      spawnedAt.set(pid, before);
      // Cancelling it must not wait seconds for process information to start up.
      const release = cim.hold();
      child.once("close", () => {
        spawnedAt.delete(pid);
        release();
      });
    }
    return toProcessHandle(child);
  },
  // Windows has no process groups Node can signal, so the tree comes from a snapshot.
  terminate: (pid, options = {}) => terminateTree(pid, options),
  terminateProcesses,
  isAlive: isPidAlive,
  snapshot: () => cim.snapshot(),
  dispose: () => cim.dispose(),
};

const ports: PortHost = {
  listListening: () => listListeningSockets(NETSTAT),
};

export const windowsHostAdapters: HostAdapters = {
  shell,
  fs,
  process: processHost,
  pty: createNodePtyHost({ useConptyDll: true }),
  ports,
};
