import type { ChildProcess } from "node:child_process";
import type { ProcessHandle } from "./types.js";

/**
 * Adapts a Node ChildProcess (from child_process.spawn or cross-spawn — both
 * return one) to the ProcessHandle contract. Platform-neutral, shared by both
 * adapters; each adapter decides *how* to spawn.
 */
export function toProcessHandle(child: ChildProcess): ProcessHandle {
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");

  return {
    get pid() {
      return child.pid;
    },
    onStdout(listener) {
      child.stdout?.on("data", listener);
    },
    onStderr(listener) {
      child.stderr?.on("data", listener);
    },
    onExit(listener) {
      // "close" rather than "exit": it fires only after stdout/stderr are drained,
      // so no output can arrive after the exit is reported.
      child.on("close", (code, signal) => listener(code, signal));
    },
    onSpawnError(listener) {
      child.on("error", listener);
    },
  };
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
