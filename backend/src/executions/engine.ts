import fs from "node:fs";
import type { ProcessHandle, ProcessHost, SpawnOptions } from "../host/types.js";
import type { Action, ActionRepository } from "../actions/repository.js";
import type { ProjectRepository } from "../projects/repository.js";
import type { EnvironmentRepository } from "../environments/repository.js";
import { resolveEnvironment } from "../environments/resolve.js";
import type { ConfigRepository } from "../config/repository.js";
import type { ServerEvent } from "../ws/hub.js";
import { LineSplitter } from "./line-splitter.js";
import {
  isTerminalState,
  type Execution,
  type ExecutionPatch,
  type ExecutionRepository,
  type ExecutionState,
  type OutputStream,
} from "./repository.js";

export interface EngineDependencies {
  actions: ActionRepository;
  executions: ExecutionRepository;
  projects: ProjectRepository;
  environments: EnvironmentRepository;
  config: ConfigRepository;
  processHost: ProcessHost;
  emit: (event: ServerEvent) => void;
  directoryExists?: (path: string) => boolean;
}

type TerminationReason = "cancel" | "timeout";

/** How one process (or one step pipeline) ended — mapped to a terminal state by `finalize`. */
type Outcome =
  | { kind: "exited"; exitCode: number | null; success: boolean }
  | { kind: "failed"; message: string }
  | { kind: "terminated"; reason: TerminationReason };

/**
 * The live, in-memory side of an execution (data-model.md "Process Handle").
 * Never persisted — after a restart these are simply gone, which is why
 * startup reconciliation exists.
 */
interface Run {
  executionId: number;
  /** Top-level runs hold a concurrency slot; pre/post-action steps run inside their parent's. */
  topLevel: boolean;
  exclusive: boolean;
  handle: ProcessHandle | null;
  /** Epoch ms just before the current process was spawned. */
  spawnedAt: number | null;
  terminationReason: TerminationReason | null;
  timeoutTimer: ReturnType<typeof setTimeout> | null;
  activeChildId: number | null;
}

export class DuplicateInProgressError extends Error {
  constructor(
    readonly conflictingExecutionId: number,
    actionName: string,
  ) {
    super(`${actionName} is already running`);
  }
}

export type CancelResult = { cancelled: true } | { cancelled: false; reason: "already-terminal" };

/** A process this engine is running right now (the process view's managed roots). */
export interface RunningProcess {
  executionId: number;
  pid: number;
  /** Epoch ms just before spawning — the OS start time is within moments of it. */
  spawnedAt: number;
}

export class ExecutionEngine {
  private readonly queue: number[] = [];
  private readonly runs = new Map<number, Run>();
  private readonly triggerOverrides = new Map<number, Record<string, string>>();
  private readonly retryTimers = new Set<ReturnType<typeof setTimeout>>();
  private stopped = false;

  constructor(private readonly deps: EngineDependencies) {}

  /** Starts a new execution of an action, or queues it if no concurrency slot is free (FR-008). */
  trigger(actionId: number, overrides: Record<string, string> = {}): Execution {
    const action = this.deps.actions.get(actionId);
    const active = this.deps.executions.findActiveForAction(actionId);
    if (active) throw new DuplicateInProgressError(active.id, action.name);
    return this.schedule(this.deps.executions.create({ actionId }), action, overrides);
  }

  /** Re-runs with the action's *current* configuration, not a frozen copy of the original. */
  rerun(executionId: number): Execution {
    return this.trigger(this.deps.executions.get(executionId).actionId);
  }

  /** `force` kills at once instead of first asking the process to exit (the process view's Kill). */
  cancel(executionId: number, options: { force?: boolean } = {}): CancelResult {
    const execution = this.deps.executions.get(executionId);
    if (isTerminalState(execution.state)) return { cancelled: false, reason: "already-terminal" };

    const queuedIndex = this.queue.indexOf(executionId);
    if (queuedIndex !== -1) {
      this.queue.splice(queuedIndex, 1);
      this.triggerOverrides.delete(executionId);
      this.finalize(executionId, { kind: "terminated", reason: "cancel" });
      this.pump();
      return { cancelled: true };
    }

    const run = this.runs.get(executionId);
    if (run) {
      this.requestTermination(run, "cancel", options.force ?? false);
    } else {
      // Active in the database but unknown to this engine — nothing to terminate.
      this.finalize(executionId, { kind: "terminated", reason: "cancel" });
    }
    return { cancelled: true };
  }

  /**
   * Graceful backend shutdown: terminates every process this engine started, so
   * none is left running untracked. Their rows stay active and are reconciled
   * to `failed` on the next start.
   */
  async shutdown(): Promise<void> {
    this.stopped = true;
    for (const timer of this.retryTimers) clearTimeout(timer);
    this.retryTimers.clear();
    this.queue.length = 0;
    const terminations: Array<Promise<void>> = [];
    for (const run of this.runs.values()) {
      if (run.timeoutTimer) clearTimeout(run.timeoutTimer);
      const pid = run.handle?.pid;
      if (pid !== undefined) terminations.push(this.deps.processHost.terminate(pid));
    }
    await Promise.all(terminations);
  }

  /** Every process this engine has running now, including pre/post-action steps. */
  runningProcesses(): RunningProcess[] {
    const running: RunningProcess[] = [];
    for (const run of this.runs.values()) {
      const pid = run.handle?.pid;
      if (pid !== undefined && run.spawnedAt !== null) {
        running.push({ executionId: run.executionId, pid, spawnedAt: run.spawnedAt });
      }
    }
    return running;
  }

  // ---------------------------------------------------------------- scheduling

  private schedule(execution: Execution, action: Action, overrides: Record<string, string>): Execution {
    this.triggerOverrides.set(execution.id, overrides);
    this.emitState(execution);
    // FIFO: a new trigger never jumps ahead of anything already queued.
    if (this.queue.length === 0 && this.hasSlotFor(action)) {
      this.startTopLevel(execution.id, action);
    } else {
      this.transition(execution.id, "queued");
      this.queue.push(execution.id);
    }
    return this.deps.executions.get(execution.id);
  }

  private hasSlotFor(action: Action): boolean {
    const holders = [...this.runs.values()].filter((run) => run.topLevel);
    if (holders.length >= this.deps.config.get().maxConcurrentExecutions) return false;
    if (holders.some((run) => run.exclusive)) return false;
    if (!action.allowConcurrent && holders.length > 0) return false;
    return true;
  }

  private pump(): void {
    while (!this.stopped && this.queue.length > 0) {
      const executionId = this.queue[0];
      const execution = this.deps.executions.find(executionId);
      const action = execution ? this.deps.actions.find(execution.actionId) : null;
      if (!execution || !action) {
        // Deleted while queued (deleting an action cascades to its executions).
        this.queue.shift();
        continue;
      }
      if (!this.hasSlotFor(action)) return; // Head-of-line blocking keeps the order predictable.
      this.queue.shift();
      this.startTopLevel(executionId, action);
    }
  }

  private startTopLevel(executionId: number, action: Action): void {
    const run = this.createRun(executionId, true, !action.allowConcurrent);
    const overrides = this.triggerOverrides.get(executionId) ?? {};

    this.runTopLevel(run, action, overrides)
      .catch((error: Error) => {
        // An unexpected engine bug must never leave an execution stuck active.
        this.appendSystemLine(executionId, `Internal error: ${error.message}`);
        this.finalize(executionId, { kind: "failed", message: error.message });
      })
      .finally(() => {
        this.runs.delete(executionId);
        this.triggerOverrides.delete(executionId);
        this.pump();
      });
  }

  private async runTopLevel(run: Run, action: Action, overrides: Record<string, string>): Promise<void> {
    let outcome: Outcome;
    if (action.preActionIds.length === 0 && action.postActionIds.length === 0) {
      this.transition(run.executionId, "starting");
      outcome = await this.runProcess(run, action, overrides);
    } else {
      outcome = await this.runWithSteps(run, action, overrides);
    }
    const finished = this.finalize(run.executionId, outcome);
    if (finished) this.scheduleRetryIfNeeded(finished, action, overrides);
  }

  // ------------------------------------------------------------ pre/post steps

  /** Pre-actions, then the action's own command, then post-actions — each step its own child execution. */
  private async runWithSteps(parent: Run, action: Action, overrides: Record<string, string>): Promise<Outcome> {
    this.transition(parent.executionId, "starting");
    this.transition(parent.executionId, "running", { startedAt: new Date().toISOString() });

    for (const stepId of action.preActionIds) {
      const failure = await this.runStep(parent, stepId, "Pre-action");
      if (failure) return failure;
    }
    if (parent.terminationReason) return { kind: "terminated", reason: parent.terminationReason };

    const own = await this.runProcess(parent, action, overrides);
    if (!(own.kind === "exited" && own.success)) return own;

    for (const stepId of action.postActionIds) {
      const failure = await this.runStep(parent, stepId, "Post-action");
      if (failure) return failure;
    }
    return own;
  }

  /** Returns null when the step succeeded (or was skipped), otherwise the outcome that ends the parent. */
  private async runStep(parent: Run, stepActionId: number, label: string): Promise<Outcome | null> {
    if (parent.terminationReason) return { kind: "terminated", reason: parent.terminationReason };

    const parentId = parent.executionId;
    const step = this.deps.actions.find(stepActionId);
    if (!step) {
      this.appendSystemLine(parentId, `${label} #${stepActionId} no longer exists — skipped`);
      return null;
    }
    const active = this.deps.executions.findActiveForAction(step.id);
    if (active) {
      const message = `${label} "${step.name}" is already running (execution #${active.id})`;
      this.appendSystemLine(parentId, message);
      return { kind: "failed", message };
    }

    const child = this.deps.executions.create({ actionId: step.id, parentExecutionId: parentId });
    this.emitState(child);
    const childRun = this.createRun(child.id, false, false);
    parent.activeChildId = child.id;
    try {
      this.transition(child.id, "starting");
      const finished = this.finalize(child.id, await this.runProcess(childRun, step, {}));
      if (finished?.state === "succeeded") {
        this.appendSystemLine(parentId, `${label} "${step.name}" succeeded`);
        return null;
      }
      if (parent.terminationReason) return { kind: "terminated", reason: parent.terminationReason };
      const message = `${label} "${step.name}" ended ${finished?.state ?? "unexpectedly"} — remaining steps skipped`;
      this.appendSystemLine(parentId, message);
      return { kind: "failed", message };
    } finally {
      parent.activeChildId = null;
      this.runs.delete(child.id);
    }
  }

  // ------------------------------------------------------------------- process

  private async runProcess(run: Run, action: Action, overrides: Record<string, string>): Promise<Outcome> {
    const executionId = run.executionId;
    if (run.terminationReason) return { kind: "terminated", reason: run.terminationReason };

    const prepared = this.prepare(action, overrides);
    if ("error" in prepared) {
      this.appendSystemLine(executionId, prepared.error);
      return { kind: "failed", message: prepared.error };
    }

    return new Promise<Outcome>((resolve) => {
      let settled = false;
      const stdout = new LineSplitter((line) => this.appendOutput(executionId, "stdout", line));
      const stderr = new LineSplitter((line) => this.appendOutput(executionId, "stderr", line));

      // Spawn failures can report both an error and a close event; only the first counts.
      const settle = (outcome: Outcome) => {
        if (settled) return;
        settled = true;
        if (run.timeoutTimer) clearTimeout(run.timeoutTimer);
        run.timeoutTimer = null;
        run.handle = null;
        run.spawnedAt = null;
        stdout.flush();
        stderr.flush();
        resolve(outcome);
      };

      const spawnedAt = Date.now();
      const handle = this.deps.processHost.spawn(action.command, action.arguments, prepared);
      run.handle = handle;
      run.spawnedAt = spawnedAt;
      handle.onStdout((chunk) => stdout.push(chunk));
      handle.onStderr((chunk) => stderr.push(chunk));
      handle.onSpawnError((error) => {
        const message = describeSpawnError(action.command, error);
        this.appendSystemLine(executionId, message);
        settle({ kind: "failed", message });
      });
      handle.onExit((code) => {
        stdout.flush();
        stderr.flush();
        if (run.terminationReason) {
          settle({ kind: "terminated", reason: run.terminationReason });
        } else {
          settle({ kind: "exited", exitCode: code, success: code !== null && action.successExitCodes.includes(code) });
        }
      });

      const pid = handle.pid;
      if (pid === undefined) return; // Spawn failed; the spawn-error listener settles it.

      const current = this.deps.executions.get(executionId);
      this.transition(executionId, "running", {
        pid,
        processPid: pid,
        processStartedAt: new Date(spawnedAt).toISOString(),
        startedAt: current.startedAt ?? new Date().toISOString(),
      });
      if (action.timeoutMs) {
        run.timeoutTimer = setTimeout(() => this.requestTermination(run, "timeout"), action.timeoutMs);
      }
      // A cancel that arrived while the process was being spawned.
      if (run.terminationReason) void this.deps.processHost.terminate(pid);
    });
  }

  private prepare(action: Action, overrides: Record<string, string>): SpawnOptions | { error: string } {
    const project = this.deps.projects.get(action.projectId);
    const cwd = action.workingDirectory || project.workingDirectory;
    if (!cwd) return { error: "No working directory — set one on the action or on the project" };
    const exists = this.deps.directoryExists ?? ((path: string) => fs.existsSync(path));
    if (!exists(cwd)) return { error: `Working directory not found: ${cwd}` };

    const resolved = resolveEnvironment(
      this.deps.environments,
      project.id,
      { ...action.envOverrides, ...overrides },
      action.environmentProfileId,
    );
    if (resolved.missingRequired.length > 0) {
      return { error: `Missing required environment variables: ${resolved.missingRequired.join(", ")}` };
    }
    const options: SpawnOptions = { cwd, env: Object.fromEntries(resolved.effective.map((v) => [v.key, v.value])) };
    // Resolved up front so a missing command fails before anything starts, on
    // every platform (on Windows, cross-spawn would otherwise start cmd.exe first).
    if (!this.deps.processHost.findExecutable(action.command, options)) {
      return { error: `Command not found: "${action.command}" — check that it is installed and on PATH` };
    }
    return options;
  }

  private requestTermination(run: Run, reason: TerminationReason, force = false): void {
    if (run.terminationReason) return;
    run.terminationReason = reason;
    this.update(run.executionId, { cancelRequested: true });
    // Only ever a PID this engine spawned itself (Constitution I).
    const pid = run.handle?.pid;
    if (pid !== undefined) void this.deps.processHost.terminate(pid, { force });
    const child = run.activeChildId !== null ? this.runs.get(run.activeChildId) : undefined;
    if (child) this.requestTermination(child, reason, force);
  }

  private createRun(executionId: number, topLevel: boolean, exclusive: boolean): Run {
    const run: Run = {
      executionId,
      topLevel,
      exclusive,
      handle: null,
      spawnedAt: null,
      terminationReason: null,
      timeoutTimer: null,
      activeChildId: null,
    };
    this.runs.set(executionId, run);
    return run;
  }

  // --------------------------------------------------------------------- retry

  /** Retries genuine failures only — never a cancellation or a timeout (FR-023). */
  private scheduleRetryIfNeeded(finished: Execution, action: Action, overrides: Record<string, string>): void {
    if (finished.state !== "failed" || finished.attemptNumber > action.retryCount) return;

    const timer = setTimeout(() => {
      this.retryTimers.delete(timer);
      if (this.stopped) return;
      const latest = this.deps.actions.find(action.id);
      // Gone, or the developer already started another run of it in the meantime.
      if (!latest || this.deps.executions.findActiveForAction(action.id)) return;
      const retry = this.deps.executions.create({
        actionId: action.id,
        retryOfExecutionId: finished.id,
        attemptNumber: finished.attemptNumber + 1,
      });
      this.appendSystemLine(retry.id, `Retry attempt ${retry.attemptNumber} of ${latest.retryCount + 1}`);
      this.schedule(retry, latest, overrides);
    }, action.retryDelayMs);
    this.retryTimers.add(timer);
  }

  // ----------------------------------------------------------- state & output

  private finalize(executionId: number, outcome: Outcome): Execution | null {
    if (this.stopped) return null;
    const state: ExecutionState =
      outcome.kind === "exited"
        ? outcome.success
          ? "succeeded"
          : "failed"
        : outcome.kind === "failed"
          ? "failed"
          : outcome.reason === "timeout"
            ? "timed_out"
            : "cancelled";
    const patch: ExecutionPatch = { state, pid: null, endedAt: new Date().toISOString() };
    if (outcome.kind === "exited") patch.exitCode = outcome.exitCode;
    // Anything it started may outlive it; the next process snapshot checks (data-model.md).
    if (this.deps.executions.find(executionId)?.processPid != null) patch.orphanCheck = true;
    const finished = this.update(executionId, patch);
    this.deps.executions.forgetSeq(executionId);
    if (finished) this.emitState(finished);
    return finished;
  }

  private transition(executionId: number, state: ExecutionState, extra: ExecutionPatch = {}): void {
    const updated = this.update(executionId, { ...extra, state });
    if (updated) this.emitState(updated);
  }

  private update(executionId: number, patch: ExecutionPatch): Execution | null {
    if (this.stopped) return null;
    return this.deps.executions.update(executionId, patch);
  }

  private appendOutput(executionId: number, stream: OutputStream, text: string): void {
    if (this.stopped) return;
    const line = this.deps.executions.appendOutput(executionId, stream, text);
    this.deps.emit({ type: "execution.output", executionId, seq: line.seq, stream, text });
  }

  /** Engine-authored lines (failure reasons, step progress), marked so they never look like process output. */
  private appendSystemLine(executionId: number, text: string): void {
    this.appendOutput(executionId, "stderr", `[portal] ${text}`);
  }

  private emitState(execution: Execution): void {
    if (this.stopped) return;
    this.deps.emit({ type: "execution.state", ...execution, executionId: execution.id });
  }
}

function describeSpawnError(command: string, error: Error): string {
  if ((error as NodeJS.ErrnoException).code === "ENOENT") {
    return `Command not found: "${command}" — check that it is installed and on PATH`;
  }
  return `Could not start "${command}": ${error.message}`;
}
