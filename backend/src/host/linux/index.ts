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
    return "linux";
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
