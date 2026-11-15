import * as nodePty from "node-pty";
import type { PtyHost, PtySession } from "./types.js";

export interface NodePtyOptions {
  /**
   * Windows only: use the ConPTY build bundled with node-pty (as VS Code does)
   * instead of the OS one. Its kill path closes the pseudo-console directly; the
   * OS path forks a helper to enumerate console processes that races the close
   * and crashes with "AttachConsole failed" on nearly every session close.
   */
  useConptyDll: boolean;
}

/**
 * node-pty already abstracts ConPTY (Windows) vs. forkpty (Linux), so both
 * adapters share this implementation; each adapter passes its platform's
 * options and decides which shell to open via its ShellDetector.
 */
export function createNodePtyHost(options: NodePtyOptions): PtyHost {
  return {
    spawn(executable, args, spawnOptions): PtySession {
      const pty = nodePty.spawn(executable, args, {
        name: "xterm-256color",
        cols: spawnOptions.cols,
        rows: spawnOptions.rows,
        cwd: spawnOptions.cwd,
        env: spawnOptions.env,
        useConptyDll: options.useConptyDll,
      });

      return {
        pid: pty.pid,
        onData: (listener) => {
          pty.onData(listener);
        },
        onExit: (listener) => {
          pty.onExit(({ exitCode, signal }) => listener(exitCode, signal));
        },
        write: (data) => pty.write(data),
        resize: (cols, rows) => pty.resize(cols, rows),
        kill: () => pty.kill(),
      };
    },
  };
}
