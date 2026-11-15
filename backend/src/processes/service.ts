import type { ProcessHost, ProcessInfo } from "../host/types.js";
import type { ExecutionEngine } from "../executions/engine.js";
import type { ExecutionRepository } from "../executions/repository.js";
import type { ActionRepository } from "../actions/repository.js";
import type { ProjectRepository } from "../projects/repository.js";
import type { TerminalSessionRegistry } from "../terminals/sessions.js";
import { redactSecrets } from "../security/redact.js";
import {
  buildManagedTrees,
  flatten,
  identityKey,
  type ManagedNode,
  type ManagedRoot,
  type OrphanCandidate,
  type ProcessOwner,
} from "./tree.js";

export interface ProcessServiceDependencies {
  processHost: Pick<ProcessHost, "snapshot">;
  engine: Pick<ExecutionEngine, "runningProcesses">;
  terminals: Pick<TerminalSessionRegistry, "runningShells">;
  executions: ExecutionRepository;
  actions: ActionRepository;
  projects: ProjectRepository;
}

/** One look at the OS, and which of what it showed is the portal's. */
export interface ProcessView {
  sampledAt: number;
  snapshot: ProcessInfo[];
  trees: ManagedNode[];
  /** Every managed process, by `pid:startedAt`. */
  managed: Map<string, ManagedNode>;
}

/**
 * Builds the managed process trees from a fresh snapshot, the engine's and the
 * terminal registry's live processes, and the executions awaiting an orphan
 * check (spec.md US1/US2). Executions shown to have left nothing running are
 * cleared from the check.
 */
export class ProcessService {
  /** Owners of processes seen in earlier snapshots, kept while those processes live. */
  private lineage = new Map<string, ProcessOwner>();
  private lastLook = 0;
  private looking = false;

  constructor(private readonly deps: ProcessServiceDependencies) {}

  /**
   * One look in the background — when someone opens the portal — so the first
   * process view does not wait for the OS's process information to start up
   * (several seconds on Windows). A single look, never repeated on its own.
   */
  warmUp(): void {
    if (this.looking || Date.now() - this.lastLook < 60_000) return;
    void this.inspect().catch(() => {
      // The view itself reports problems when someone opens it.
    });
  }

  async inspect(): Promise<ProcessView> {
    this.looking = true;
    try {
      return await this.look();
    } finally {
      this.looking = false;
      this.lastLook = Date.now();
    }
  }

  private async look(): Promise<ProcessView> {
    const takenAt = Date.now();
    const snapshot = await this.deps.processHost.snapshot();
    const { trees, settled } = buildManagedTrees(
      snapshot,
      this.roots(),
      this.orphanCandidates(),
      takenAt,
      this.lineage,
    );
    this.deps.executions.clearOrphanCheck(settled);

    const managed = new Map<string, ManagedNode>();
    for (const node of trees.flatMap(flatten)) managed.set(identityKey(node.info), node);
    this.lineage = new Map([...managed].map(([key, node]) => [key, node.owner]));
    return { sampledAt: Date.now(), snapshot, trees, managed };
  }

  private roots(): ManagedRoot[] {
    const roots: ManagedRoot[] = [];
    for (const running of this.deps.engine.runningProcesses()) {
      const owner = this.executionOwner(running.executionId);
      if (owner) roots.push({ pid: running.pid, spawnedAt: running.spawnedAt, role: "execution-root", owner });
    }
    for (const shell of this.deps.terminals.runningShells()) {
      roots.push({
        pid: shell.pid,
        spawnedAt: shell.spawnedAt,
        role: "terminal-shell",
        owner: { kind: "terminal", sessionId: shell.sessionId, profileName: shell.profileName, projectId: shell.projectId },
      });
    }
    return roots;
  }

  private orphanCandidates(): OrphanCandidate[] {
    return this.deps.executions.listOrphanCandidates().map((c) => ({
      executionId: c.executionId,
      processPid: c.processPid,
      processStartedAt: Date.parse(c.processStartedAt),
      endedAt: c.endedAt ? Date.parse(c.endedAt) : Date.now(),
      owner: {
        kind: "execution",
        executionId: c.executionId,
        actionId: c.actionId,
        actionName: c.actionName,
        projectId: c.projectId,
        projectName: c.projectName,
      },
    }));
  }

  private executionOwner(executionId: number): ProcessOwner | null {
    const execution = this.deps.executions.find(executionId);
    const action = execution ? this.deps.actions.find(execution.actionId) : null;
    if (!execution || !action) return null;
    let projectName = "";
    try {
      projectName = this.deps.projects.get(action.projectId).name;
    } catch {
      // Deleted meanwhile; the process is still shown.
    }
    return {
      kind: "execution",
      executionId,
      actionId: action.id,
      actionName: action.name,
      projectId: action.projectId,
      projectName,
    };
  }
}

export interface ManagedProcessDto {
  pid: number;
  ppid: number;
  name: string;
  commandLine: string | null;
  startedAt: number;
  cpuPercent: number | null;
  memoryBytes: number;
  role: ManagedNode["role"];
  status: ManagedNode["status"];
  owner: ProcessOwner;
  children: ManagedProcessDto[];
}

export function toDto(node: ManagedNode, cpu?: Map<string, number | null>): ManagedProcessDto {
  return {
    pid: node.info.pid,
    ppid: node.info.ppid,
    name: node.info.name,
    // Command lines often carry passwords and tokens (Constitution V).
    commandLine: node.info.commandLine === null ? null : redactSecrets(node.info.commandLine),
    startedAt: node.info.startedAt,
    cpuPercent: cpu?.get(identityKey(node.info)) ?? null,
    memoryBytes: node.info.memoryBytes,
    role: node.role,
    status: node.status,
    owner: node.owner,
    children: node.children.map((child) => toDto(child, cpu)),
  };
}
