/**
 * Workflow engine (pure and deterministic: time, timers and the process layer are injected).
 *
 * Runs a validated graph: a node starts once every dependency is finished and its condition
 * holds; independent nodes run side by side up to a concurrency limit; nodes retry and time out
 * individually; cancelling the run stops running nodes and skips the rest.
 */

import {
  evaluateCondition,
  parseCondition,
  resolveTemplate,
  type NodeRefField,
  type NodeValue,
} from './expression';
import {
  validateWorkflowGraph,
  type NodeConditionKeyword,
  type WorkflowGraph,
  type WorkflowNode,
} from './graph';
import { nodeReasonText } from './reasons';

export type NodeStatus =
  'pending' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled' | 'timed_out';

export type WorkflowRunStatus = 'succeeded' | 'failed' | 'cancelled';

const TERMINAL_NODE_STATUSES: ReadonlySet<NodeStatus> = new Set([
  'succeeded',
  'failed',
  'skipped',
  'cancelled',
  'timed_out',
]);

export const isTerminalNodeStatus = (status: NodeStatus): boolean =>
  TERMINAL_NODE_STATUSES.has(status);

/** What the engine asks the executor to run, with every template already substituted. */
export interface NodeRequest {
  nodeId: string;
  type: 'action' | 'script';
  actionId?: string;
  script?: { executable: string; args: string[]; workingDirectory?: string };
  /** Extra environment values (substituted); the executor adds its own base environment. */
  env: Record<string, string>;
  /** 1-based attempt number. */
  attempt: number;
  timeoutMs?: number;
}

export interface NodeExecutionContext {
  /** Aborted on cancellation or timeout; the executor must stop the work and settle promptly. */
  signal: AbortSignal;
  /** Lets the executor tell which execution record belongs to this attempt. */
  setExecutionId(executionId: string): void;
}

export interface NodeOutcome {
  status: 'succeeded' | 'failed' | 'cancelled' | 'timed_out';
  exitCode: number | null;
  /** Captured output (stdout); handed to dependants via `${nodes.<id>.output}`. */
  output: string;
  executionId?: string;
  error?: string;
}

export type NodeExecutor = (
  request: NodeRequest,
  context: NodeExecutionContext,
) => Promise<NodeOutcome>;

export interface NodeResult {
  nodeId: string;
  status: NodeStatus;
  attempts: number;
  exitCode: number | null;
  output: string;
  executionId: string | null;
  error: string | null;
  /** Why a node was skipped. */
  reason: string | null;
  startedAt: number | null;
  endedAt: number | null;
}

export interface WorkflowRunResult {
  status: WorkflowRunStatus;
  startedAt: number;
  endedAt: number;
  nodes: Record<string, NodeResult>;
}

export interface EngineTimers {
  /** Calls `callback` after `ms` milliseconds; the returned function cancels it. */
  after(ms: number, callback: () => void): () => void;
}

export interface WorkflowEngineOptions {
  clock?: () => number;
  timers?: EngineTimers;
  /** Nodes running at the same time. Default 4. */
  maxConcurrency?: number;
  /** Longest output text handed to a dependant (the tail is kept). Default 8192. */
  maxPassedOutputChars?: number;
}

export interface WorkflowRunOptions {
  signal?: AbortSignal;
  /** Called with a snapshot after every node state change (running, retry, finished, skipped). */
  onNodeUpdate?: (result: NodeResult) => void;
}

const realTimers: EngineTimers = {
  after(ms, callback) {
    const handle = setTimeout(callback, ms);
    return () => clearTimeout(handle);
  },
};

interface NodeState {
  node: WorkflowNode;
  result: NodeResult;
  predecessors: string[];
  controller?: AbortController;
}

export class WorkflowEngine {
  private readonly clock: () => number;
  private readonly timers: EngineTimers;
  private readonly maxConcurrency: number;
  private readonly maxPassedOutputChars: number;

  constructor(options: WorkflowEngineOptions = {}) {
    this.clock = options.clock ?? Date.now;
    this.timers = options.timers ?? realTimers;
    this.maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency ?? 4));
    this.maxPassedOutputChars = Math.max(0, options.maxPassedOutputChars ?? 8192);
  }

  /**
   * Runs the graph to completion. Never rejects for node failures (they are results); throws
   * `WorkflowValidationError` for an invalid graph before anything runs.
   */
  async run(
    definition: WorkflowGraph,
    executor: NodeExecutor,
    options: WorkflowRunOptions = {},
  ): Promise<WorkflowRunResult> {
    const graph = validateWorkflowGraph(definition);
    const startedAt = this.clock();
    const states = new Map<string, NodeState>();
    for (const node of graph.nodes) {
      states.set(node.id, {
        node,
        predecessors: graph.edges.filter((edge) => edge.to === node.id).map((edge) => edge.from),
        result: {
          nodeId: node.id,
          status: 'pending',
          attempts: 0,
          exitCode: null,
          output: '',
          executionId: null,
          error: null,
          reason: null,
          startedAt: null,
          endedAt: null,
        },
      });
    }
    const notify = (state: NodeState) => {
      try {
        options.onNodeUpdate?.({ ...state.result });
      } catch {
        // a failing observer must not break the run
      }
    };
    const stateOf = (id: string): NodeState => states.get(id) as NodeState;
    const signal = options.signal;
    const cancelled = () => signal?.aborted === true;

    return new Promise<WorkflowRunResult>((resolve) => {
      let running = 0;
      let finished = false;

      const skip = (state: NodeState, reason: string) => {
        state.result.status = 'skipped';
        state.result.reason = reason;
        state.result.endedAt = this.clock();
        notify(state);
      };

      const lookup = (nodeId: string, field: NodeRefField): NodeValue => {
        const result = stateOf(nodeId).result;
        if (field === 'status') return result.status;
        if (field === 'exitCode') return result.exitCode;
        return this.passedOutput(result.output);
      };

      /** Decides whether a node whose dependencies are all finished should run. */
      const decide = (state: NodeState): { run: true } | { run: false; reason: string } => {
        const preds = state.predecessors.map((id) => stateOf(id).result.status);
        const condition = state.node.condition ?? 'success';
        if (typeof condition === 'object') {
          return evaluateCondition(parseCondition(condition.expression), lookup)
            ? { run: true }
            : { run: false, reason: nodeReasonText('condition_false') };
        }
        const keyword: NodeConditionKeyword = condition;
        if (keyword === 'always') return { run: true };
        if (keyword === 'success') {
          return preds.every((status) => status === 'succeeded')
            ? { run: true }
            : { run: false, reason: nodeReasonText('dependency_not_succeeded') };
        }
        return preds.some((status) => status === 'failed' || status === 'timed_out')
          ? { run: true }
          : { run: false, reason: nodeReasonText('no_dependency_failed') };
      };

      const settle = () => {
        if (finished) return;
        const all = [...states.values()];
        if (running > 0 || !all.every((state) => isTerminalNodeStatus(state.result.status))) {
          return;
        }
        finished = true;
        signal?.removeEventListener('abort', onAbort);
        const nodes: Record<string, NodeResult> = {};
        for (const state of all) nodes[state.node.id] = { ...state.result };
        const failed = all.some(
          (state) =>
            (state.result.status === 'failed' ||
              state.result.status === 'timed_out' ||
              state.result.status === 'cancelled') &&
            state.node.allowFailure !== true,
        );
        resolve({
          status: cancelled() ? 'cancelled' : failed ? 'failed' : 'succeeded',
          startedAt,
          endedAt: this.clock(),
          nodes,
        });
      };

      const pump = () => {
        let progressed = true;
        while (progressed) {
          progressed = false;
          for (const state of states.values()) {
            if (state.result.status !== 'pending') continue;
            if (cancelled()) {
              skip(state, nodeReasonText('run_cancelled'));
              progressed = true;
              continue;
            }
            const ready = state.predecessors.every((id) =>
              isTerminalNodeStatus(stateOf(id).result.status),
            );
            if (!ready) continue;
            let decision: { run: true } | { run: false; reason: string };
            try {
              decision = decide(state);
            } catch (error) {
              decision = {
                run: false,
                reason: nodeReasonText('condition_error', { detail: errorText(error) }),
              };
            }
            if (!decision.run) {
              skip(state, decision.reason);
              progressed = true;
              continue;
            }
            if (running >= this.maxConcurrency) continue;
            running += 1;
            state.result.status = 'running';
            state.result.startedAt = this.clock();
            notify(state);
            void this.runNode(state, executor, lookup, signal, notify).finally(() => {
              running -= 1;
              pump();
            });
            progressed = true;
          }
        }
        settle();
      };

      const onAbort = () => {
        for (const state of states.values()) state.controller?.abort();
        pump();
      };
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
      pump();
    });
  }

  private passedOutput(output: string): string {
    const text = output.replace(/\0/g, '').replace(/\r?\n$/, '');
    return text.length > this.maxPassedOutputChars
      ? text.slice(text.length - this.maxPassedOutputChars)
      : text;
  }

  private buildRequest(
    node: WorkflowNode,
    attempt: number,
    lookup: (nodeId: string, field: NodeRefField) => NodeValue,
  ): NodeRequest {
    const substitute = (text: string) => resolveTemplate(text, lookup);
    const env = Object.fromEntries(
      Object.entries(node.env ?? {}).map(([key, value]) => [key, substitute(value)]),
    );
    const request: NodeRequest = {
      nodeId: node.id,
      type: node.type,
      env,
      attempt,
      ...(node.timeoutMs === undefined ? {} : { timeoutMs: node.timeoutMs }),
    };
    if (node.type === 'action') {
      request.actionId = node.actionId as string;
    } else {
      const script = node.script as NonNullable<WorkflowNode['script']>;
      request.script = {
        executable: script.executable,
        args: (script.args ?? []).map(substitute),
        ...(script.workingDirectory === undefined
          ? {}
          : { workingDirectory: substitute(script.workingDirectory) }),
      };
    }
    return request;
  }

  private async runNode(
    state: NodeState,
    executor: NodeExecutor,
    lookup: (nodeId: string, field: NodeRefField) => NodeValue,
    runSignal: AbortSignal | undefined,
    notify: (state: NodeState) => void,
  ): Promise<void> {
    const { node, result } = state;
    const maxAttempts = node.retry?.maxAttempts ?? 1;
    const finish = (status: NodeStatus) => {
      result.status = status;
      result.endedAt = this.clock();
      notify(state);
    };

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (runSignal?.aborted) return finish('cancelled');
      result.attempts = attempt;
      result.executionId = null;
      if (attempt > 1) notify(state);

      const controller = new AbortController();
      state.controller = controller;
      let timedOut = false;
      const cancelTimer =
        node.timeoutMs === undefined
          ? undefined
          : this.timers.after(node.timeoutMs, () => {
              timedOut = true;
              controller.abort();
            });

      let outcome: NodeOutcome;
      try {
        const request = this.buildRequest(node, attempt, lookup);
        outcome = await executor(request, {
          signal: controller.signal,
          setExecutionId: (executionId) => {
            result.executionId = executionId;
            notify(state);
          },
        });
      } catch (error) {
        outcome = { status: 'failed', exitCode: null, output: '', error: errorText(error) };
      } finally {
        cancelTimer?.();
      }

      result.exitCode = outcome.exitCode;
      result.output = outcome.output;
      result.error = outcome.error ?? null;
      if (outcome.executionId !== undefined) result.executionId = outcome.executionId;

      let status: NodeOutcome['status'] = outcome.status;
      if (status !== 'succeeded') {
        if (runSignal?.aborted) status = 'cancelled';
        else if (timedOut) status = 'timed_out';
      }
      if (status === 'succeeded' || status === 'cancelled') return finish(status);
      if (attempt === maxAttempts) return finish(status);

      // Failed or timed out with attempts left: wait (abortably) and try again.
      const delay = node.retry?.delayMs ?? 0;
      if (delay > 0 && !runSignal?.aborted) {
        await new Promise<void>((resolve) => {
          const stopTimer = this.timers.after(delay, finishWait);
          const onAbort = () => finishWait();
          function finishWait() {
            stopTimer();
            runSignal?.removeEventListener('abort', onAbort);
            resolve();
          }
          runSignal?.addEventListener('abort', onAbort, { once: true });
        });
      }
    }
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
