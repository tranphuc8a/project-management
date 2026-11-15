import type { ProcessHost } from "../host/types.js";
import type { ExecutionEngine } from "../executions/engine.js";
import type { TerminalSessionRegistry } from "../terminals/sessions.js";
import type { ProcessService } from "./service.js";
import { flatten, identityKey, type ManagedNode } from "./tree.js";

export class ProcessGoneError extends Error {
  constructor() {
    super("That process has already exited");
  }
}

export class NotManagedError extends Error {
  constructor() {
    super("The portal did not start that process");
  }
}

export class TerminateFailedError extends Error {
  constructor(readonly remaining: number[]) {
    super(
      `Could not terminate PID ${remaining.join(", ")} — it may belong to another user or need administrator rights`,
    );
  }
}

export interface ProcessTarget {
  pid: number;
  startedAt: number;
}

export interface ProcessControlDependencies {
  processes: Pick<ProcessService, "inspect">;
  processHost: Pick<ProcessHost, "terminateProcesses">;
  engine: Pick<ExecutionEngine, "cancel">;
  terminals: Pick<TerminalSessionRegistry, "terminate">;
}

/**
 * Stop and Kill from the process and port views (FR-005, FR-006, FR-008, FR-013).
 * The target is re-checked against a fresh snapshot right before acting — PID
 * *and* start time — so a process that exited, or a reused PID, is never hit.
 */
export class ProcessControl {
  constructor(private readonly deps: ProcessControlDependencies) {}

  /** Resolves to how many processes the target's subtree had. */
  async stop(target: ProcessTarget, options: { force: boolean }): Promise<{ terminated: number }> {
    const node = await this.findManaged(target);
    const subtree = flatten(node);

    if (node.status === "running" && node.role === "execution-root" && node.owner.kind === "execution") {
      // Through the engine, so the execution ends Cancelled like any other cancel (FR-008).
      this.deps.engine.cancel(node.owner.executionId, { force: options.force });
      return { terminated: subtree.length };
    }
    if (node.status === "running" && node.role === "terminal-shell" && node.owner.kind === "terminal") {
      this.deps.terminals.terminate(node.owner.sessionId);
      await this.terminate(subtree.slice(1).map((n) => n.info.pid), options.force);
      return { terminated: subtree.length };
    }
    await this.terminate(subtree.map((n) => n.info.pid), options.force);
    return { terminated: subtree.length };
  }

  /**
   * A process the portal did not start — only from the port view, after the
   * developer explicitly authorized it by name (FR-020). Exactly that process:
   * the authorization never extends to processes nobody named.
   */
  async terminateUnmanaged(target: ProcessTarget): Promise<{ terminated: number }> {
    const view = await this.deps.processes.inspect();
    if (view.managed.has(identityKey(target))) return this.stop(target, { force: false });
    if (!view.snapshot.some((p) => p.pid === target.pid && p.startedAt === target.startedAt)) {
      throw new ProcessGoneError();
    }
    await this.terminate([target.pid], false);
    return { terminated: 1 };
  }

  /** Throws ProcessGoneError / NotManagedError unless the target is alive and the portal's. */
  async findManaged(target: ProcessTarget): Promise<ManagedNode> {
    const view = await this.deps.processes.inspect();
    const node = view.managed.get(identityKey(target));
    if (node) return node;
    const alive = view.snapshot.some((p) => p.pid === target.pid && p.startedAt === target.startedAt);
    throw alive ? new NotManagedError() : new ProcessGoneError();
  }

  private async terminate(pids: number[], force: boolean): Promise<void> {
    if (pids.length === 0) return;
    const remaining = await this.deps.processHost.terminateProcesses(pids, { force });
    if (remaining.length > 0) throw new TerminateFailedError(remaining);
  }
}
