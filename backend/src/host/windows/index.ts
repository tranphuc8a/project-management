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
} from "../types.js";

const shell: ShellDetector = {
  detectPlatform(): Platform {
    return "windows";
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
