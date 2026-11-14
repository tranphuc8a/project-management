import type { HostAdapters } from "./types.js";
import { windowsHostAdapters } from "./windows/index.js";
import { linuxHostAdapters } from "./linux/index.js";

/**
 * The single place in the codebase allowed to branch on `process.platform`
 * (Constitution III). Every other module depends on `HostAdapters` only.
 */
function selectHostAdapters(): HostAdapters {
  switch (process.platform) {
    case "win32":
      return windowsHostAdapters;
    case "linux":
      return linuxHostAdapters;
    default:
      throw new Error(
        `Unsupported platform "${process.platform}". Only Windows and Linux are supported in this phase.`,
      );
  }
}

export const host: HostAdapters = selectHostAdapters();
export type { HostAdapters, Platform } from "./types.js";
