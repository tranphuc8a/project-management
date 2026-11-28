import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  validateWorkflowGraph,
  WorkflowEngine,
  WorkflowValidationError,
  type EngineTimers,
  type NodeExecutionContext,
  type NodeOutcome,
  type NodeRequest,
  type NodeResult,
  type WorkflowGraph,
} from '@dwp/core';
import {
  WorkflowNotFoundError,
  WorkflowRunNotFoundError,
  type CreateWorkflowInput,
  type ExecutionRecord,
  type ProjectRecord,
  type UpdateWorkflowInput,
  type WorkflowListOptions,
  type WorkflowNodeRunRecord,
  type WorkflowRecord,
  type WorkflowRunListOptions,
  type WorkflowRunRecord,
  type WorkflowsRepository,
} from '@dwp/storage';
import type { ExecutionRunner } from '../executions/execution-runner';
import type { StartActionOptions } from '../executions/service';
import type { LogReadResult } from '../executions/log-store';

export { WorkflowNotFoundError, WorkflowRunNotFoundError, WorkflowValidationError };

/** The part of `ExecutionService` the workflow module needs (action nodes run through it). */
export interface WorkflowExecutionsPort {
  startAction(actionId: string, options?: StartActionOptions): ExecutionRecord;
  get(executionId: string): ExecutionRecord | null;
  cancel(executionId: string): Promise<ExecutionRecord>;
  readOutput(
    executionId: string,
    options?: { afterSeq?: number; stream?: 'stdout' | 'stderr'; limit?: number },
  ): Promise<LogReadResult>;
}

export interface WorkflowProjectsPort {
  getProject(id: string): ProjectRecord | null;
  listProjectPaths(): string[];
}

export type WorkflowEvent =
  | { type: 'run'; run: WorkflowRunRecord }
  | { type: 'node'; runId: string; node: WorkflowNodeRunRecord };

export interface WorkflowsServiceDeps {
  repository: WorkflowsRepository;
  executions: WorkflowExecutionsPort;
  /** Runs script nodes (executable + arguments, never a shell). */
  runner: ExecutionRunner;
  projects: WorkflowProjectsPort;
  /** Base environment of script nodes (an allowlist of the backend's own variables). */
  environment: () => Record<string, string>;
  publish?: (event: WorkflowEvent) => void;
  /** Nodes running at once inside one run. Default 4. */
  maxConcurrency?: number;
  /** How often action executions are polled for completion, in ms. Default 25. */
  pollIntervalMs?: number;
  /** Deterministic timers for node timeouts and retry delays (tests). */
  timers?: EngineTimers;
  newId?: () => string;
}

export type WorkflowDefinitionInput = unknown;

export interface CreateWorkflowRequest {
  name: string;
  description?: string;
  projectId?: string | null;
  isTemplate?: boolean;
  definition: WorkflowDefinitionInput;
}

export interface UpdateWorkflowRequest {
  name?: string;
  description?: string;
  projectId?: string | null;
  isTemplate?: boolean;
  definition?: WorkflowDefinitionInput;
}

export interface WorkflowRunDetail {
  run: WorkflowRunRecord;
  nodes: WorkflowNodeRunRecord[];
}

export interface NodeOutputView {
  runId: string;
  nodeId: string;
  executionId: string | null;
  state: WorkflowNodeRunRecord['state'];
  exitCode: number | null;
  /** Captured stdout of the last attempt (tail, capped). */
  output: string;
}

export class WorkflowRunNotActiveError extends Error {
  constructor(runId: string) {
    super(`Workflow run is not active: ${runId}`);
    this.name = 'WorkflowRunNotActiveError';
  }
}

/** Environment names that load code into a process; never settable from a workflow. */
const FORBIDDEN_ENV_KEYS: ReadonlySet<string> = new Set([
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'NODE_OPTIONS',
]);

/** Longest stdout/stderr text kept per node. */
export const MAX_NODE_OUTPUT_CHARS = 64 * 1024;
const MAX_ERROR_CHARS = 2048;

const SAFE_RUN_ID = /[^A-Za-z0-9_-]/g;

interface ActiveRun {
  controller: AbortController;
  completion: Promise<void>;
}

function tail(text: string, max: number): string {
  return text.length > max ? text.slice(text.length - max) : text;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolveSleep) => {
    if (signal.aborted) return resolveSleep();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolveSleep();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

const isInside = (root: string, candidate: string): boolean => {
  const rel = relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/**
 * Saved local workflows and their runs. Action nodes are real executions (history, logs, the
 * usual safety rules); script nodes run through the same process runner without a shell, with a
 * working directory confined to project directories and an allowlisted environment.
 */
export class WorkflowsService {
  private readonly deps: WorkflowsServiceDeps;
  private readonly engine: WorkflowEngine;
  private readonly active = new Map<string, ActiveRun>();
  private closed = false;

  constructor(deps: WorkflowsServiceDeps) {
    this.deps = deps;
    this.engine = new WorkflowEngine({
      maxConcurrency: deps.maxConcurrency ?? 4,
      maxPassedOutputChars: 8192,
      ...(deps.timers === undefined ? {} : { timers: deps.timers }),
    });
  }

  /** Closes runs a previous backend left running. Call once at startup. */
  recoverOnStartup(): number {
    return this.deps.repository.failInterruptedRuns();
  }

  // ---- definitions ----------------------------------------------------------------------

  /** Validates a definition; throws `WorkflowValidationError` listing every problem. */
  validate(definition: WorkflowDefinitionInput): WorkflowGraph {
    const graph = validateWorkflowGraph(definition);
    const issues = graph.nodes.flatMap((node, index) =>
      Object.keys(node.env ?? {})
        .filter((key) => FORBIDDEN_ENV_KEYS.has(key.toUpperCase()))
        .map((key) => ({
          path: `nodes[${index}].env.${key}`,
          message: `"${key}" cannot be set by a workflow (it loads code into the process).`,
        })),
    );
    if (issues.length > 0) throw new WorkflowValidationError(issues);
    return graph;
  }

  list(options: WorkflowListOptions = {}): WorkflowRecord[] {
    return this.deps.repository.listWorkflows(options);
  }

  get(id: string): WorkflowRecord | null {
    return this.deps.repository.getWorkflow(id);
  }

  create(request: CreateWorkflowRequest): WorkflowRecord {
    const definition = this.validate(request.definition);
    this.checkProject(request.projectId);
    const input: CreateWorkflowInput = { ...request, definition };
    return this.deps.repository.createWorkflow(input);
  }

  update(id: string, request: UpdateWorkflowRequest): WorkflowRecord {
    const update: UpdateWorkflowInput = { ...request };
    if (request.definition !== undefined) update.definition = this.validate(request.definition);
    this.checkProject(request.projectId);
    return this.deps.repository.updateWorkflow(id, update);
  }

  /** Removes the definition; finished and running runs of it are kept. */
  delete(id: string): boolean {
    return this.deps.repository.deleteWorkflow(id);
  }

  private checkProject(projectId: string | null | undefined): void {
    if (projectId && !this.deps.projects.getProject(projectId)) {
      throw new WorkflowValidationError([
        { path: 'projectId', message: `Project not found: ${projectId}` },
      ]);
    }
  }

  // ---- runs -----------------------------------------------------------------------------

  /** Starts a run without waiting for it; returns the queued run (follow it by id or events). */
  run(workflowId: string, options: { trigger?: string } = {}): WorkflowRunRecord {
    if (this.closed) throw new Error('The workflow service is shutting down.');
    const workflow = this.deps.repository.getWorkflow(workflowId);
    if (!workflow) throw new WorkflowNotFoundError(workflowId);
    const graph = this.validate(workflow.definition);
    const id = (this.deps.newId ?? randomUUID)();
    const run = this.deps.repository.createRun({
      id,
      workflow: { ...workflow, definition: graph },
      nodeIds: graph.nodes.map((node) => node.id),
      ...(options.trigger === undefined ? {} : { trigger: options.trigger }),
    });
    this.emitRun(run);

    const controller = new AbortController();
    const completion = this.execute(run, graph, controller.signal).finally(() => {
      this.active.delete(run.id);
    });
    this.active.set(run.id, { controller, completion });
    return run;
  }

  /**
   * Cancels a run: running nodes are stopped (whole process tree), nodes not started are
   * skipped. Resolves with the final run once everything has settled.
   */
  async cancelRun(runId: string): Promise<WorkflowRunRecord> {
    const run = this.requireRun(runId);
    const active = this.active.get(runId);
    if (active) {
      active.controller.abort();
      await active.completion;
    }
    return this.requireRun(run.id);
  }

  /** Resolves when the run is finished (immediately for a finished or unknown run). */
  async waitForRun(runId: string): Promise<WorkflowRunRecord> {
    await this.active.get(runId)?.completion;
    return this.requireRun(runId);
  }

  getRun(runId: string): WorkflowRunDetail | null {
    const run = this.deps.repository.getRun(runId);
    return run ? { run, nodes: this.deps.repository.listNodeRuns(runId) } : null;
  }

  listRuns(options: WorkflowRunListOptions = {}): WorkflowRunRecord[] {
    return this.deps.repository.listRuns(options);
  }

  listNodeRuns(runId: string): WorkflowNodeRunRecord[] {
    this.requireRun(runId);
    return this.deps.repository.listNodeRuns(runId);
  }

  /** Output of one node run. Full structured logs of action nodes: `ExecutionService.readOutput`. */
  nodeOutput(runId: string, nodeId: string): NodeOutputView {
    const node = this.deps.repository.getNodeRun(runId, nodeId);
    if (!node) throw new WorkflowRunNotFoundError(`${runId}/${nodeId}`);
    return {
      runId,
      nodeId,
      executionId: node.executionId,
      state: node.state,
      exitCode: node.exitCode,
      output: node.output,
    };
  }

  /** Stops every active run and waits for them; used on backend shutdown. */
  async close(): Promise<void> {
    this.closed = true;
    const runs = [...this.active.values()];
    for (const run of runs) run.controller.abort();
    await Promise.all(runs.map((run) => run.completion));
  }

  // ---------------------------------------------------------------------------------------

  private async execute(
    initial: WorkflowRunRecord,
    graph: WorkflowGraph,
    signal: AbortSignal,
  ): Promise<void> {
    const { repository } = this.deps;
    // Let the caller of `run` receive the queued record before anything starts.
    await Promise.resolve();
    try {
      this.emitRun(repository.updateRun(initial.id, { state: 'running', startedAt: Date.now() }));
      const result = await this.engine.run(
        graph,
        (request, context) => this.executeNode(initial, request, context),
        {
          signal,
          onNodeUpdate: (node) => this.persistNode(initial.id, node),
        },
      );
      this.emitRun(
        repository.updateRun(initial.id, { state: result.status, endedAt: result.endedAt }),
      );
    } catch (error) {
      this.emitRun(
        repository.updateRun(initial.id, {
          state: 'failed',
          error: error instanceof Error ? error.message : String(error),
          endedAt: Date.now(),
        }),
      );
    }
  }

  private persistNode(runId: string, node: NodeResult): void {
    try {
      const saved = this.deps.repository.updateNodeRun(runId, node.nodeId, {
        state: node.status,
        attempts: node.attempts,
        exitCode: node.exitCode,
        executionId: node.executionId,
        output: tail(node.output, MAX_NODE_OUTPUT_CHARS),
        error: node.error,
        reason: node.reason,
        startedAt: node.startedAt,
        endedAt: node.endedAt,
      });
      this.deps.publish?.({ type: 'node', runId, node: saved });
    } catch {
      // bookkeeping must never break a run (for example the database was closed on shutdown)
    }
  }

  private emitRun(run: WorkflowRunRecord): void {
    try {
      this.deps.publish?.({ type: 'run', run });
    } catch {
      // a failing subscriber must not break the run
    }
  }

  private requireRun(runId: string): WorkflowRunRecord {
    const run = this.deps.repository.getRun(runId);
    if (!run) throw new WorkflowRunNotFoundError(runId);
    return run;
  }

  private executeNode(
    run: WorkflowRunRecord,
    request: NodeRequest,
    context: NodeExecutionContext,
  ): Promise<NodeOutcome> {
    return request.type === 'action'
      ? this.executeAction(request, context)
      : this.executeScript(run, request, context);
  }

  // ---- action nodes ---------------------------------------------------------------------

  private async executeAction(
    request: NodeRequest,
    { signal, setExecutionId }: NodeExecutionContext,
  ): Promise<NodeOutcome> {
    const { executions } = this.deps;
    let record: ExecutionRecord;
    try {
      record = executions.startAction(request.actionId as string, {
        mode: 'concurrent',
        ...(Object.keys(request.env).length > 0 ? { envOverrides: request.env } : {}),
      });
    } catch (error) {
      return {
        status: 'failed',
        exitCode: null,
        output: '',
        error: error instanceof Error ? error.message : String(error),
      };
    }
    setExecutionId(record.id);

    const pollMs = this.deps.pollIntervalMs ?? 25;
    let cancelRequested = false;
    for (;;) {
      const current = executions.get(record.id) ?? record;
      if (
        current.state === 'succeeded' ||
        current.state === 'failed' ||
        current.state === 'cancelled' ||
        current.state === 'timed_out'
      ) {
        return this.actionOutcome(current);
      }
      if (signal.aborted && !cancelRequested) {
        cancelRequested = true;
        await executions.cancel(record.id).catch(() => undefined);
        continue;
      }
      await sleep(pollMs, cancelRequested ? new AbortController().signal : signal);
    }
  }

  private async actionOutcome(record: ExecutionRecord): Promise<NodeOutcome> {
    let output = '';
    try {
      const log = await this.deps.executions.readOutput(record.id, {
        stream: 'stdout',
        limit: 5000,
      });
      output = tail(log.entries.map((entry) => entry.text).join(''), MAX_NODE_OUTPUT_CHARS);
    } catch {
      // output is best effort: the execution record is the source of truth
    }
    const status = record.state as NodeOutcome['status'];
    return {
      status,
      exitCode: record.exitCode,
      output,
      executionId: record.id,
      ...(status === 'succeeded'
        ? {}
        : {
            error:
              record.exitCode === null
                ? `Execution ${record.state}`
                : `Execution ${record.state} (exit code ${record.exitCode})`,
          }),
    };
  }

  // ---- script nodes ---------------------------------------------------------------------

  private async executeScript(
    run: WorkflowRunRecord,
    request: NodeRequest,
    { signal }: NodeExecutionContext,
  ): Promise<NodeOutcome> {
    const script = request.script as NonNullable<NodeRequest['script']>;
    let cwd: string;
    try {
      cwd = await this.resolveWorkingDirectory(run.projectId, script.workingDirectory);
    } catch (error) {
      return {
        status: 'failed',
        exitCode: null,
        output: '',
        error: error instanceof Error ? error.message : String(error),
      };
    }

    const executionId = `wf-${randomUUID()}`.replace(SAFE_RUN_ID, '');
    let stdout = '';
    let stderr = '';
    const append = (current: string, text: string) => {
      const next = current + text;
      return next.length > MAX_NODE_OUTPUT_CHARS * 2 ? tail(next, MAX_NODE_OUTPUT_CHARS) : next;
    };
    try {
      const handle = await this.deps.runner.start(
        {
          executable: script.executable,
          args: script.args,
          cwd,
          env: { ...this.deps.environment(), ...request.env },
          useShell: false,
        },
        {
          executionId,
          ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
          onEntry: (entry) => {
            if (entry.stream === 'stderr') stderr = append(stderr, entry.text);
            else stdout = append(stdout, entry.text);
          },
        },
      );
      const stop = () => void this.deps.runner.stop(executionId).catch(() => false);
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
      let result;
      try {
        result = await handle.completion;
      } finally {
        signal.removeEventListener('abort', stop);
      }
      const failed = result.state !== 'succeeded';
      return {
        status: result.state,
        exitCode: result.exitCode,
        output: tail(stdout, MAX_NODE_OUTPUT_CHARS),
        ...(failed
          ? { error: tail(stderr.trim(), MAX_ERROR_CHARS) || `Script ${result.state}` }
          : {}),
      };
    } catch (error) {
      return {
        status: 'failed',
        exitCode: null,
        output: tail(stdout, MAX_NODE_OUTPUT_CHARS),
        error: `Failed to start script: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  /**
   * The directory must exist and sit inside the workflow's project (or, for a workflow without a
   * project, inside any registered project). Symlinks are resolved before the check.
   */
  private async resolveWorkingDirectory(
    projectId: string | null,
    requested: string | undefined,
  ): Promise<string> {
    const project = projectId ? this.deps.projects.getProject(projectId) : null;
    if (projectId && !project) throw new Error(`Project not found: ${projectId}`);
    const roots = project ? [project.path] : this.deps.projects.listProjectPaths();
    if (roots.length === 0) throw new Error('No project directory is available for this script.');

    let candidate: string;
    if (requested === undefined || requested === '') {
      if (!project) throw new Error('A script needs a working directory (or a workflow project).');
      candidate = project.path;
    } else if (isAbsolute(requested)) {
      candidate = resolve(requested);
    } else {
      if (!project) throw new Error('A relative working directory needs a workflow project.');
      candidate = resolve(join(project.path, requested));
    }

    let real: string;
    try {
      real = await realpath(candidate);
    } catch {
      throw new Error(`Working directory does not exist: ${candidate}`);
    }
    for (const root of roots) {
      const realRoot = await realpath(root).catch(() => resolve(root));
      if (isInside(realRoot, real)) return real;
    }
    throw new Error(`Working directory is outside the project directories: ${candidate}`);
  }
}
