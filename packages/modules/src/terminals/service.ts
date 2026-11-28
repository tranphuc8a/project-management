import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { isSecretKeyName } from '@dwp/core';
import {
  TerminalError,
  type DetectedShell,
  type ShellDetector,
  type ShellUnavailableReason,
  type TerminalDisposable,
  type TerminalDriver,
  type TerminalSession,
  type TerminalSnapshot,
} from '@dwp/host';
import {
  TerminalProfileNotFoundError,
  TerminalSessionNotFoundError,
  type CreateTerminalProfileInput,
  type ProjectsRepository,
  type TerminalProfileRecord,
  type TerminalSessionRecord,
  type TerminalSessionState,
  type TerminalsRepository,
  type UpdateTerminalProfileInput,
} from '@dwp/storage';
import { allowedChildEnvironment } from '../executions/environment';
import {
  TerminalCwdNotAllowedError,
  TerminalLimitError,
  TerminalNoShellError,
  TerminalProjectNotFoundError,
  TerminalSecretEnvError,
  TerminalSessionNotRunningError,
} from './errors';

export const DEFAULT_MAX_TERMINAL_SESSIONS = 16;
const DEFAULT_MAX_RETAINED_EXITED = 16;
const DEFAULT_KEEP_CLOSED_SESSIONS = 50;

// ---------------------------------------------------------------------------------------------
// Public types (structurally the same as the DTOs in `@dwp/contracts`)
// ---------------------------------------------------------------------------------------------

export interface TerminalProfileInfo extends TerminalProfileRecord {
  /** Whether the executable can run now (checked on every read; never cached). */
  available: boolean;
  unavailableReason: ShellUnavailableReason | null;
}

export interface TerminalSessionInfo {
  id: string;
  profileId: string | null;
  projectId: string | null;
  name: string;
  cwd: string;
  state: TerminalSessionState;
  cols: number | null;
  rows: number | null;
  /** Newest output sequence number (0 when nothing was printed, or the session was lost). */
  lastSeq: number;
  exitCode: number | null;
  exitSignal: string | null;
  /** True only while the session runs in this backend. */
  recoverable: boolean;
  lostReason: 'backend_restarted' | null;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
}

export type TerminalServiceEvent =
  | { type: 'output'; sessionId: string; seq: number; data: string }
  | { type: 'state'; sessionId: string; session: TerminalSessionInfo }
  | { type: 'exit'; sessionId: string; exitCode: number | null; signal: string | null };

export interface TerminalShellDetection {
  platform: 'linux' | 'win32';
  shells: readonly DetectedShell[];
}

export interface OpenTerminalInput {
  profileId?: string;
  projectId: string;
  name?: string;
  /** Absolute, or relative to the project directory. Must stay inside the project. */
  cwd?: string;
  cols: number;
  rows: number;
}

export interface TerminalAttachment {
  session: TerminalSessionInfo;
  /** What the client has not seen yet (all retained output without `afterSeq`). */
  snapshot: TerminalSnapshot;
  /**
   * Starts live delivery of this session's events. Output produced between `attach` and
   * `subscribe` is delivered first as one merged event, so nothing is lost or repeated as long
   * as the client treats `seq` as "last sequence received".
   */
  subscribe(listener: (event: TerminalServiceEvent) => void): TerminalDisposable;
}

export interface TerminalsServiceDeps {
  repository: TerminalsRepository;
  projects: Pick<ProjectsRepository, 'getProject'>;
  /** The service owns the driver: `close()` disposes it. */
  driver: TerminalDriver;
  shells: ShellDetector;
  platform?: 'linux' | 'win32';
  /** Environment shells inherit. Default: the allow-listed host variables (no backend secrets). */
  environment?: () => Record<string, string>;
  /** Receives every event (output, state, exit). Must not throw. */
  publish?: (event: TerminalServiceEvent) => void;
  /** Running sessions allowed at once. Default 16. */
  maxSessions?: number;
  /** Exited sessions whose scrollback is kept for viewing. Default 16. */
  maxRetainedExited?: number;
  /** Closed sessions kept as history rows. Default 50. */
  keepClosedSessions?: number;
  now?: () => number;
}

interface LiveSession {
  id: string;
  session: TerminalSession;
  closing: boolean;
  listeners: Set<(event: TerminalServiceEvent) => void>;
  disposables: TerminalDisposable[];
}

async function resolveInsideProject(
  projectPath: string,
  projectId: string,
  requested: string,
): Promise<string> {
  const candidate = isAbsolute(requested) ? requested : resolve(projectPath, requested);
  let realRoot: string;
  let realCandidate: string;
  try {
    realRoot = await realpath(projectPath);
    realCandidate = await realpath(candidate);
  } catch {
    throw new TerminalError('INVALID_CWD', 'The working directory does not exist.', requested);
  }
  const path = relative(realRoot, realCandidate);
  if (path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new TerminalCwdNotAllowedError(requested, projectId);
  }
  return realCandidate;
}

/**
 * Interactive terminals (US3): profiles, sessions backed by real pseudo-terminals, reconnection
 * from a sequence number, and honest reporting of sessions a restarted backend could not recover.
 *
 * Sessions live only in this process. Rows in storage are metadata: after a restart
 * `recoverOnStartup` marks what was running as `lost` (a PTY is never re-adopted).
 */
export class TerminalsService {
  private readonly deps: TerminalsServiceDeps;
  private readonly live = new Map<string, LiveSession>();
  private readonly maxSessions: number;
  private pendingOpens = 0;
  private closed = false;

  constructor(deps: TerminalsServiceDeps) {
    this.deps = deps;
    this.maxSessions = deps.maxSessions ?? DEFAULT_MAX_TERMINAL_SESSIONS;
  }

  // --- startup / shutdown -----------------------------------------------------------------------

  /**
   * Run once when the backend starts: sessions a previous backend left `running` can no longer
   * be reached, so they are marked `lost` and the UI can say so.
   */
  recoverOnStartup(): TerminalSessionInfo[] {
    const lost = this.deps.repository.markRunningAsLost(this.now());
    const infos = lost.map((record) => this.describe(record));
    for (const info of infos) this.emit({ type: 'state', sessionId: info.id, session: info });
    return infos;
  }

  /**
   * Stops every terminal and the driver. Records stay `running` on purpose: the next backend
   * reports them as `lost`, which is what happened to them.
   */
  async close(): Promise<void> {
    this.closed = true;
    for (const entry of this.live.values()) {
      entry.closing = true;
      for (const disposable of entry.disposables) disposable.dispose();
      entry.disposables = [];
      entry.listeners.clear();
    }
    await Promise.all([...this.live.values()].map((entry) => entry.session.kill()));
    this.live.clear();
    await this.deps.driver.dispose();
  }

  // --- shells and profiles ----------------------------------------------------------------------

  async detectShells(): Promise<TerminalShellDetection> {
    return {
      platform: this.deps.platform ?? (process.platform === 'win32' ? 'win32' : 'linux'),
      shells: await this.deps.shells.detect(),
    };
  }

  /**
   * Returns the default profile, creating one from the first available detected shell when no
   * profile exists yet. Null when no shell is available (nothing is invented).
   */
  async ensureDefaultProfile(): Promise<TerminalProfileRecord | null> {
    const existing = this.deps.repository.getDefaultProfile();
    if (existing) return existing;
    const profiles = this.deps.repository.listProfiles();
    if (profiles.length > 0) return null; // the user manages profiles; do not pick for them
    const shell = (await this.deps.shells.detect()).find((candidate) => candidate.available);
    if (!shell) return null;
    return this.deps.repository.createProfile({
      name: shell.name,
      executable: shell.executable,
      args: shell.args,
      isDefault: true,
      now: this.now(),
    });
  }

  /** All profiles with their current availability. Seeds a default profile on first use. */
  async listProfiles(): Promise<TerminalProfileInfo[]> {
    if (this.deps.repository.listProfiles().length === 0) {
      await this.ensureDefaultProfile().catch(() => null);
    }
    return Promise.all(
      this.deps.repository.listProfiles().map((profile) => this.withAvailability(profile)),
    );
  }

  async getProfile(profileId: string): Promise<TerminalProfileInfo> {
    const profile = this.deps.repository.getProfile(profileId);
    if (!profile) throw new TerminalProfileNotFoundError(profileId);
    return this.withAvailability(profile);
  }

  async createProfile(input: CreateTerminalProfileInput): Promise<TerminalProfileInfo> {
    this.assertNoSecrets(input.env);
    const profile = this.deps.repository.createProfile({ ...input, now: input.now ?? this.now() });
    return this.withAvailability(profile);
  }

  async updateProfile(
    profileId: string,
    updates: UpdateTerminalProfileInput,
  ): Promise<TerminalProfileInfo> {
    this.assertNoSecrets(updates.env);
    const profile = this.deps.repository.updateProfile(profileId, {
      ...updates,
      now: updates.now ?? this.now(),
    });
    return this.withAvailability(profile);
  }

  deleteProfile(profileId: string): boolean {
    return this.deps.repository.deleteProfile(profileId);
  }

  async setDefaultProfile(profileId: string): Promise<TerminalProfileInfo> {
    return this.withAvailability(this.deps.repository.setDefaultProfile(profileId));
  }

  // --- sessions ---------------------------------------------------------------------------------

  async open(input: OpenTerminalInput): Promise<TerminalSessionInfo> {
    if (this.closed) throw new TerminalError('DRIVER_DISPOSED', 'Terminals are shut down.');
    const project = this.deps.projects.getProject(input.projectId);
    if (!project) throw new TerminalProjectNotFoundError(input.projectId);
    if (this.runningCount() + this.pendingOpens >= this.maxSessions) {
      throw new TerminalLimitError(this.maxSessions);
    }
    this.pendingOpens += 1;
    try {
      const profile = await this.chooseProfile(input.profileId);
      const requestedCwd = input.cwd ?? profile.cwdDefault ?? project.path;
      const cwd = await resolveInsideProject(project.path, project.id, requestedCwd);
      const session = await this.deps.driver.open({
        executable: profile.executable,
        args: profile.args,
        cwd,
        env: { ...(this.deps.environment ?? allowedChildEnvironment)(), ...profile.env },
        cols: input.cols,
        rows: input.rows,
      });
      let record: TerminalSessionRecord;
      try {
        record = this.deps.repository.insertSession({
          id: session.id,
          profileId: profile.id,
          projectId: project.id,
          name: input.name ?? this.defaultName(profile.name),
          cwd,
          now: this.now(),
        });
      } catch (error) {
        await session.kill();
        throw error;
      }
      this.track(session);
      if (profile.startupCommand !== null) {
        try {
          session.write(`${profile.startupCommand}\r`);
        } catch {
          // the shell already ended; the exit handler reports it
        }
      }
      const info = this.describe(record);
      this.emit({ type: 'state', sessionId: info.id, session: info });
      return info;
    } finally {
      this.pendingOpens -= 1;
    }
  }

  /** Every session that is running, finished but still listed, or lost. Closed ones only on request. */
  list(options: { includeClosed?: boolean; projectId?: string } = {}): TerminalSessionInfo[] {
    const states: TerminalSessionState[] = options.includeClosed
      ? ['running', 'exited', 'closed', 'lost']
      : ['running', 'exited', 'lost'];
    return this.deps.repository
      .listSessions({
        states,
        ...(options.projectId === undefined ? {} : { projectId: options.projectId }),
      })
      .map((record) => this.describe(record));
  }

  get(sessionId: string): TerminalSessionInfo {
    return this.describe(this.requireRecord(sessionId));
  }

  rename(sessionId: string, name: string): TerminalSessionInfo {
    const record = this.deps.repository.renameSession(sessionId, name, this.now());
    const info = this.describe(record);
    this.emit({ type: 'state', sessionId, session: info });
    return info;
  }

  input(sessionId: string, data: string): void {
    this.requireRunning(sessionId).session.write(data);
  }

  resize(sessionId: string, cols: number, rows: number): TerminalSessionInfo {
    this.requireRunning(sessionId).session.resize(cols, rows);
    const info = this.get(sessionId);
    this.emit({ type: 'state', sessionId, session: info });
    return info;
  }

  /**
   * Gives a (re)connecting client the output it has not seen (`afterSeq`: last sequence it holds)
   * and a way to follow the session live. A lost or finished-and-evicted session answers with
   * its state and an empty snapshot flagged `reset`/`truncated`: its output cannot be recovered.
   */
  attach(sessionId: string, afterSeq?: number): TerminalAttachment {
    const record = this.requireRecord(sessionId);
    const entry = this.live.get(sessionId);
    if (!entry) {
      return {
        session: this.describe(record),
        snapshot: { data: '', lastSeq: 0, truncated: true, reset: true, droppedBytes: 0 },
        subscribe: () => ({ dispose: () => undefined }),
      };
    }
    const snapshot = entry.session.snapshot(afterSeq);
    return {
      session: this.describe(record),
      snapshot,
      subscribe: (listener) => {
        const missed = entry.session.snapshot(snapshot.lastSeq);
        if (missed.data !== '') {
          listener({
            type: 'output',
            sessionId,
            seq: missed.lastSeq,
            data: missed.data,
          });
        }
        entry.listeners.add(listener);
        return { dispose: () => entry.listeners.delete(listener) };
      },
    };
  }

  /**
   * Closes a session: a running one is killed with everything it started and kept as history;
   * a finished or lost one is dismissed (its record is removed).
   */
  async closeSession(sessionId: string): Promise<TerminalSessionInfo> {
    const record = this.requireRecord(sessionId);
    const entry = this.live.get(sessionId);
    if (entry && record.state === 'running') {
      entry.closing = true;
      await entry.session.kill();
      // the exit handler recorded the end; wait for it in case kill resolved first
      await entry.session.waitForExit();
      return this.get(sessionId);
    }
    const info = this.describe(record);
    this.live.get(sessionId)?.disposables.forEach((disposable) => disposable.dispose());
    this.live.delete(sessionId);
    this.deps.repository.deleteSession(sessionId);
    return info;
  }

  // --- internals --------------------------------------------------------------------------------

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private runningCount(): number {
    let count = 0;
    for (const entry of this.live.values()) if (entry.session.exit === null) count += 1;
    return count;
  }

  private emit(event: TerminalServiceEvent): void {
    try {
      this.deps.publish?.(event);
    } catch {
      // a failing subscriber must not break terminal bookkeeping
    }
    const entry = this.live.get(event.sessionId);
    if (!entry) return;
    for (const listener of [...entry.listeners]) {
      try {
        listener(event);
      } catch {
        // ignored: see above
      }
    }
  }

  private track(session: TerminalSession): void {
    const entry: LiveSession = {
      id: session.id,
      session,
      closing: false,
      listeners: new Set(),
      disposables: [],
    };
    this.live.set(session.id, entry);
    entry.disposables.push(
      session.onData((chunk) => {
        this.emit({ type: 'output', sessionId: session.id, seq: chunk.seq, data: chunk.data });
      }),
      session.onExit((exit) => this.handleExit(entry, exit)),
    );
  }

  private handleExit(
    entry: LiveSession,
    exit: { exitCode: number | null; signal: string | null },
  ): void {
    if (this.closed) return; // backend shutdown: the record stays `running` and becomes `lost`
    const record = this.deps.repository.finishSession(
      entry.id,
      entry.closing ? 'closed' : 'exited',
      { exitCode: exit.exitCode, exitSignal: exit.signal, now: this.now() },
    );
    this.emit({ type: 'exit', sessionId: entry.id, exitCode: exit.exitCode, signal: exit.signal });
    this.emit({ type: 'state', sessionId: entry.id, session: this.describe(record) });
    if (entry.closing) {
      this.live.delete(entry.id);
      this.deps.repository.pruneFinishedSessions(
        this.deps.keepClosedSessions ?? DEFAULT_KEEP_CLOSED_SESSIONS,
      );
    } else {
      this.evictExited();
    }
  }

  /** Bounds the memory held by scrollback of finished sessions. */
  private evictExited(): void {
    const limit = this.deps.maxRetainedExited ?? DEFAULT_MAX_RETAINED_EXITED;
    const exited = [...this.live.values()].filter((entry) => entry.session.exit !== null);
    for (const entry of exited.slice(0, Math.max(0, exited.length - limit))) {
      this.live.delete(entry.id);
    }
  }

  private requireRecord(sessionId: string): TerminalSessionRecord {
    const record = this.deps.repository.getSession(sessionId);
    if (!record) throw new TerminalSessionNotFoundError(sessionId);
    return record;
  }

  private requireRunning(sessionId: string): LiveSession {
    const record = this.requireRecord(sessionId);
    const entry = this.live.get(sessionId);
    if (!entry || record.state !== 'running' || entry.session.exit !== null) {
      throw new TerminalSessionNotRunningError(sessionId, record.state);
    }
    return entry;
  }

  private describe(record: TerminalSessionRecord): TerminalSessionInfo {
    const entry = this.live.get(record.id);
    const running =
      entry !== undefined && entry.session.exit === null && record.state === 'running';
    return {
      id: record.id,
      profileId: record.profileId,
      projectId: record.projectId,
      name: record.name,
      cwd: record.cwd,
      state: record.state,
      cols: running ? entry.session.cols : null,
      rows: running ? entry.session.rows : null,
      lastSeq: entry ? entry.session.lastSeq : 0,
      exitCode: record.exitCode,
      exitSignal: record.exitSignal,
      recoverable: running,
      lostReason: record.state === 'lost' ? 'backend_restarted' : null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      closedAt: record.closedAt,
    };
  }

  private defaultName(base: string): string {
    const taken = new Set(
      this.deps.repository.listSessions({ states: ['running', 'exited'] }).map((s) => s.name),
    );
    if (!taken.has(base)) return base;
    for (let index = 2; ; index += 1) {
      const candidate = `${base} ${index}`;
      if (!taken.has(candidate)) return candidate;
    }
  }

  private async chooseProfile(profileId: string | undefined): Promise<TerminalProfileRecord> {
    if (profileId !== undefined) {
      const profile = this.deps.repository.getProfile(profileId);
      if (!profile) throw new TerminalProfileNotFoundError(profileId);
      return profile;
    }
    const seeded = (await this.ensureDefaultProfile()) ?? this.deps.repository.getDefaultProfile();
    if (seeded) return seeded;
    // Profiles exist but none is the default and the caller chose none: take the first one that
    // can run. A profile the caller names is never replaced (see above).
    for (const profile of this.deps.repository.listProfiles()) {
      if ((await this.deps.shells.probe(profile.executable)).available) return profile;
    }
    throw new TerminalNoShellError();
  }

  private async withAvailability(profile: TerminalProfileRecord): Promise<TerminalProfileInfo> {
    const probe = await this.deps.shells.probe(profile.executable);
    return { ...profile, available: probe.available, unavailableReason: probe.reason };
  }

  private assertNoSecrets(env: Readonly<Record<string, string>> | undefined): void {
    if (!env) return;
    const secret = Object.keys(env).filter((name) => isSecretKeyName(name));
    if (secret.length > 0) throw new TerminalSecretEnvError(secret);
  }
}
