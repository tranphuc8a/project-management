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
} from "../types.js";
import { findExecutable, isOnPath } from "../path-lookup.js";
import { isPidAlive, toProcessHandle } from "../process-handle.js";
import { createNodePtyHost } from "../node-pty-host.js";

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

const processHost: ProcessHost = {
  findExecutable(command, options) {
    const pathExt = options.env.PATHEXT ?? process.env.PATHEXT ?? DEFAULT_PATHEXT;
    return findExecutable(command, options.cwd, options.env, {
      extensions: pathExt.split(";").filter(Boolean),
      requireExecutePermission: false,
    });
  },
  spawn(command, args, options) {
    const child = crossSpawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return toProcessHandle(child);
  },
  terminate(pid) {
    // Windows has no process groups Node can signal; taskkill /T walks the tree.
    return new Promise((resolve) => {
      execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
    });
  },
  isAlive: isPidAlive,
};

const ports: PortHost = { capability: "port-inspection" };

export const windowsHostAdapters: HostAdapters = {
  shell,
  fs,
  process: processHost,
  pty: createNodePtyHost({ useConptyDll: true }),
  ports,
};
