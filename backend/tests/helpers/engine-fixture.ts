import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { runMigrations } from "../../src/config/migrations.js";
import { ConfigRepository } from "../../src/config/repository.js";
import { ProjectRepository } from "../../src/projects/repository.js";
import { EnvironmentRepository } from "../../src/environments/repository.js";
import { ActionRepository, type ActionInput } from "../../src/actions/repository.js";
import { ExecutionRepository, isTerminalState, type Execution } from "../../src/executions/repository.js";
import { ExecutionEngine } from "../../src/executions/engine.js";
import { host } from "../../src/host/index.js";
import type { ProcessHandle, ProcessHost, ProcessInfo } from "../../src/host/types.js";
import type { ServerEvent } from "../../src/ws/hub.js";

export async function waitFor(condition: () => boolean, timeoutMs = 10_000, message = "condition"): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * An engine against an in-memory database. Uses the real ProcessHost unless a
 * fake is passed — real processes for behavior that depends on the OS,
 * a fake for pure scheduling decisions.
 */
export function createEngineFixture(options: { processHost?: ProcessHost; db?: DatabaseSync } = {}) {
  const db = options.db ?? new DatabaseSync(":memory:");
  runMigrations(db);
  const config = new ConfigRepository(db);
  const projects = new ProjectRepository(db);
  const environments = new EnvironmentRepository(db);
  const actions = new ActionRepository(db);
  const executions = new ExecutionRepository(db);
  const events: ServerEvent[] = [];
  const engine = new ExecutionEngine({
    actions,
    executions,
    projects,
    environments,
    config,
    processHost: options.processHost ?? host.process,
    emit: (event) => events.push(event),
  });
  const project =
    projects.list().find((p) => p.name === "fixture-project") ??
    projects.create({ name: "fixture-project", workingDirectory: os.tmpdir() });

  /** An action that runs `node -e <script>` — a real process that behaves the same on Windows and Linux. */
  function nodeAction(name: string, script: string, extra: Partial<ActionInput> = {}) {
    return actions.create(project.id, {
      name,
      category: "custom",
      command: process.execPath,
      arguments: ["-e", script],
      ...extra,
    });
  }

  async function waitForTerminal(executionId: number, timeoutMs = 10_000): Promise<Execution> {
    await waitFor(() => isTerminalState(executions.get(executionId).state), timeoutMs, `execution ${executionId}`);
    return executions.get(executionId);
  }

  return { db, config, projects, environments, actions, executions, engine, events, project, nodeAction, waitForTerminal };
}

/** A ProcessHost whose processes exit only when the test says so. */
export class FakeProcessHost implements ProcessHost {
  private nextPid = 1000;
  readonly processes = new Map<
    number,
    { command: string; args: string[]; startedAt: number; alive: boolean; exit: (code: number | null) => void }
  >();
  readonly terminated: number[] = [];
  readonly forced: number[] = [];

  findExecutable(command: string): string {
    return command;
  }

  spawn(command: string, args: string[]): ProcessHandle {
    const pid = this.nextPid++;
    const exitListeners: Array<(code: number | null, signal: string | null) => void> = [];
    const entry = {
      command,
      args,
      startedAt: Date.now(),
      alive: true,
      exit: (code: number | null) => {
        if (!entry.alive) return;
        entry.alive = false;
        // Exit is asynchronous for real processes too.
        setTimeout(() => exitListeners.forEach((listener) => listener(code, null)), 0);
      },
    };
    this.processes.set(pid, entry);
    return {
      pid,
      onStdout: () => {},
      onStderr: () => {},
      onExit: (listener) => exitListeners.push(listener),
      onSpawnError: () => {},
    };
  }

  async terminate(pid: number, options: { force?: boolean } = {}): Promise<void> {
    this.terminated.push(pid);
    if (options.force) this.forced.push(pid);
    this.processes.get(pid)?.exit(null);
  }

  async terminateProcesses(pids: number[], options: { force?: boolean } = {}): Promise<number[]> {
    for (const pid of pids) await this.terminate(pid, options);
    return [];
  }

  isAlive(pid: number): boolean {
    return this.processes.get(pid)?.alive ?? false;
  }

  async snapshot(): Promise<ProcessInfo[]> {
    return [...this.processes.entries()]
      .filter(([, p]) => p.alive)
      .map(([pid, p]) => ({
        pid,
        ppid: 1,
        pgid: null,
        name: p.command,
        commandLine: [p.command, ...p.args].join(" "),
        startedAt: p.startedAt,
        cpuTimeMs: 0,
        memoryBytes: 0,
      }));
  }

  dispose(): void {}

  /** PIDs of live processes whose first argument (the `-e` script marker, by convention) is `marker`. */
  livePids(): number[] {
    return [...this.processes.entries()].filter(([, p]) => p.alive).map(([pid]) => pid);
  }

  pidRunning(marker: string): number | undefined {
    for (const [pid, p] of this.processes) if (p.alive && p.args.includes(marker)) return pid;
    return undefined;
  }

  finish(marker: string, code = 0): void {
    const pid = this.pidRunning(marker);
    if (pid === undefined) throw new Error(`No live fake process for ${marker}`);
    this.processes.get(pid)!.exit(code);
  }
}
