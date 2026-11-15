import fs from "node:fs";
import os from "node:os";
import type { HostAdapters, PtySession, ShellCommand } from "../host/types.js";
import type { TerminalProfileRepository } from "../terminal-profiles/repository.js";
import type { ProjectRepository } from "../projects/repository.js";
import type { ServerEvent } from "../ws/hub.js";

export const DEFAULT_RECONNECT_GRACE_MS = 60_000;
export const DEFAULT_OUTPUT_TAIL_CHARS = 256 * 1024;

export interface TerminalRegistryDependencies {
  host: Pick<HostAdapters, "pty" | "shell">;
  terminalProfiles: TerminalProfileRepository;
  projects: ProjectRepository;
  /** Delivers to one connection; returns false if it is gone. */
  send: (connectionId: string, event: ServerEvent) => boolean;
  reconnectGraceMs?: number;
  outputTailChars?: number;
}

export interface OpenRequest {
  terminalProfileId?: number | null;
  cols: number;
  rows: number;
}

interface Session {
  sessionId: string;
  pty: PtySession;
  /** Epoch ms just before the shell was spawned. */
  spawnedAt: number;
  profileName: string;
  projectId: number | null;
  ownerConnectionId: string | null;
  /** Raw PTY output kept only in memory, replayed on reattach (FR-025). */
  tail: string;
  orphanTimer: ReturnType<typeof setTimeout> | null;
}

interface Launch {
  command: ShellCommand;
  cwd: string;
  env: Record<string, string>;
  startupCommand: string | null;
  profileName: string;
  projectId: number | null;
}

/** A shell this registry has running (the process view's managed roots). */
export interface RunningShell {
  sessionId: string;
  pid: number;
  spawnedAt: number;
  profileName: string;
  projectId: number | null;
}

/**
 * Terminal sessions belong to this registry, not to a WebSocket connection: a
 * dropped connection (page refresh, network blip) starts a grace period instead
 * of killing the shell, and reopening the same session id within it resumes the
 * same process (data-model.md "Terminal Session"). Nothing here is persisted —
 * a backend restart ends every session.
 */
export class TerminalSessionRegistry {
  private readonly sessions = new Map<string, Session>();
  private readonly graceMs: number;
  private readonly tailChars: number;

  constructor(private readonly deps: TerminalRegistryDependencies) {
    this.graceMs = deps.reconnectGraceMs ?? DEFAULT_RECONNECT_GRACE_MS;
    this.tailChars = deps.outputTailChars ?? DEFAULT_OUTPUT_TAIL_CHARS;
  }

  open(sessionId: string, connectionId: string, request: OpenRequest): void {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      this.reattach(existing, connectionId, request);
      return;
    }

    let pty: PtySession;
    let launch: Launch;
    const spawnedAt = Date.now();
    try {
      launch = this.resolveLaunch(request.terminalProfileId ?? null);
      const { command, cwd, env, startupCommand } = launch;
      pty = this.deps.host.pty.spawn(command.executable, command.args, {
        cwd,
        env,
        cols: request.cols,
        rows: request.rows,
      });
      if (startupCommand) pty.write(`${startupCommand}\r`);
    } catch (error) {
      this.deps.send(connectionId, {
        type: "terminal.error",
        sessionId,
        message: (error as Error).message,
      });
      return;
    }

    const session: Session = {
      sessionId,
      pty,
      spawnedAt,
      profileName: launch.profileName,
      projectId: launch.projectId,
      ownerConnectionId: connectionId,
      tail: "",
      orphanTimer: null,
    };
    this.sessions.set(sessionId, session);

    pty.onData((data) => {
      this.appendTail(session, data);
      if (session.ownerConnectionId) {
        this.deps.send(session.ownerConnectionId, { type: "terminal.output", sessionId, data });
      }
    });
    pty.onExit((exitCode, signal) => {
      if (session.orphanTimer) clearTimeout(session.orphanTimer);
      this.sessions.delete(sessionId);
      if (session.ownerConnectionId) {
        this.deps.send(session.ownerConnectionId, {
          type: "terminal.exit",
          sessionId,
          exitCode,
          signal: signal ?? null,
        });
      }
    });
  }

  input(sessionId: string, connectionId: string, data: string): void {
    const session = this.ownedBy(sessionId, connectionId);
    session?.pty.write(data);
  }

  resize(sessionId: string, connectionId: string, cols: number, rows: number): void {
    const session = this.ownedBy(sessionId, connectionId);
    session?.pty.resize(cols, rows);
  }

  /** An explicit close from the developer: kill now, no grace period. */
  close(sessionId: string, connectionId: string): void {
    const session = this.ownedBy(sessionId, connectionId);
    if (session) this.kill(session);
  }

  /** A connection went away without closing its sessions — start each one's grace period. */
  connectionDropped(connectionId: string): void {
    for (const session of this.sessions.values()) {
      if (session.ownerConnectionId !== connectionId) continue;
      session.ownerConnectionId = null;
      session.orphanTimer = setTimeout(() => this.kill(session), this.graceMs);
    }
  }

  /**
   * Stopping a shell from the process view: whoever has the tab open sees it
   * exit, unlike `close`, which only the owning connection may do.
   */
  terminate(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (session) this.kill(session);
    return session !== undefined;
  }

  /** PID of a live session, for diagnostics and tests. */
  pidOf(sessionId: string): number | undefined {
    return this.sessions.get(sessionId)?.pty.pid;
  }

  runningShells(): RunningShell[] {
    return [...this.sessions.values()].map((session) => ({
      sessionId: session.sessionId,
      pid: session.pty.pid,
      spawnedAt: session.spawnedAt,
      profileName: session.profileName,
      projectId: session.projectId,
    }));
  }

  shutdown(): void {
    for (const session of [...this.sessions.values()]) this.kill(session);
  }

  private reattach(session: Session, connectionId: string, request: OpenRequest): void {
    if (session.orphanTimer) clearTimeout(session.orphanTimer);
    session.orphanTimer = null;
    // A session is shown in one place at a time; the newest connection takes it over.
    session.ownerConnectionId = connectionId;
    if (session.tail) {
      // Marked as a replay: it can contain terminal queries the shell sent long
      // ago, which the client must not answer again into the live shell.
      this.deps.send(connectionId, {
        type: "terminal.output",
        sessionId: session.sessionId,
        data: session.tail,
        replay: true,
      });
    }
    session.pty.resize(request.cols, request.rows);
  }

  private ownedBy(sessionId: string, connectionId: string): Session | undefined {
    const session = this.sessions.get(sessionId);
    return session && session.ownerConnectionId === connectionId ? session : undefined;
  }

  private kill(session: Session): void {
    if (session.orphanTimer) clearTimeout(session.orphanTimer);
    this.sessions.delete(session.sessionId);
    try {
      session.pty.kill();
    } catch {
      // Already exited.
    }
  }

  private appendTail(session: Session, data: string): void {
    let tail = session.tail + data;
    if (tail.length > this.tailChars) {
      tail = tail.slice(tail.length - this.tailChars);
      // Start the replay at a line boundary so it never begins mid-escape-sequence.
      const newline = tail.indexOf("\n");
      if (newline !== -1) tail = tail.slice(newline + 1);
    }
    session.tail = tail;
  }

  private resolveLaunch(terminalProfileId: number | null): Launch {
    const baseEnv = { ...process.env } as Record<string, string>;
    if (terminalProfileId === null) {
      return {
        command: this.deps.host.shell.defaultShell(),
        cwd: os.homedir(),
        env: baseEnv,
        startupCommand: null,
        profileName: "Default shell",
        projectId: null,
      };
    }

    const profile = this.deps.terminalProfiles.get(terminalProfileId);
    let command: ShellCommand;
    if (profile.executable) {
      command = { executable: profile.executable, args: profile.arguments };
    } else {
      const resolved = this.deps.host.shell.resolveShellExecutable(profile.shell);
      if (!resolved) throw new Error(`"${profile.name}" uses a shell that is not available on this platform`);
      command = { executable: resolved.executable, args: profile.arguments.length ? profile.arguments : resolved.args };
    }

    const projectDirectory =
      profile.projectId !== null ? this.deps.projects.get(profile.projectId).workingDirectory : null;
    const candidate = profile.workingDirectory || projectDirectory;
    const cwd = candidate && fs.existsSync(candidate) ? candidate : os.homedir();

    return {
      command,
      cwd,
      env: { ...baseEnv, ...profile.envVars },
      startupCommand: profile.startupCommand,
      profileName: profile.name,
      projectId: profile.projectId,
    };
  }
}
