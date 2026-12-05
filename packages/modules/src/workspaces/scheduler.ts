import {
  decideNode,
  DuplicateStartError,
  isFinalNodeState,
  maxAttemptsOf,
  retryDelayMs,
  shouldRetry,
  summarizeStates,
  type DagEdgeCondition,
  type EdgeSource,
  type IncomingEdge,
  type WorkspaceGraph,
} from '@dwp/core';
import type { WorkspaceFailurePolicy } from '@dwp/contracts';
import type { ExecutionRecord } from '@dwp/storage';
import { WorkspaceNodeActionInvalidError, WorkspaceRunMemberNotFoundError } from './errors';
import { applyReason, errorMessage, exitReason, reasonOf } from './reasons';
import type {
  WorkspaceMemberState,
  WorkspaceNodeAction,
  WorkspaceNodePolicy,
  WorkspaceRun,
  WorkspaceRunAttempt,
  WorkspaceRunMember,
  WorkspaceRunReason,
  WorkspaceRunStatus,
} from './types';

/** What the scheduler needs to know to start one member. */
export interface NodeSpec {
  memberId: string;
  actionId: string | null;
  envOverrides: Record<string, string>;
  /** When dependents may start: `running` (service settled) or `succeeded` (one-shot finished). */
  readiness: 'running' | 'succeeded';
  policy: WorkspaceNodePolicy;
}

export interface SchedulerOptions {
  /** How long an execution must stay `running` to count as ready. */
  settleMs: number;
  /** Limit of one attempt's startup phase when the node has no `timeoutMs`. */
  readyTimeoutMs: number;
  /** Nodes in their startup phase at once; null = unlimited. */
  maxConcurrency: number | null;
  failurePolicy: WorkspaceFailurePolicy;
  /**
   * Base interval of the safety re-check of executions in their startup phase. Events drive the
   * run; this only guards against a missed one, and backs off exponentially (to 5 s) while quiet.
   */
  recheckMs: number;
}

/** Everything the scheduler asks of its surroundings (kept narrow so tests can fake it). */
export interface SchedulerPorts {
  now(): number;
  /** [0, 1) for the retry jitter. */
  random(): number;
  /** Starts the member's action; throws `DuplicateStartError` when it is already active. */
  startAction(spec: NodeSpec): ExecutionRecord;
  getExecution(executionId: string): ExecutionRecord | null;
  cancelExecution(executionId: string): Promise<unknown>;
  /** State of a member outside the run's scope, derived from its live execution. */
  liveSource(memberId: string): EdgeSource;
  nameOf(memberId: string): string;
  /** The service routes this execution's events to `onExecution` from now on. */
  track(executionId: string, memberId: string): void;
  /** One call per batch of changes: the members that changed and whether the run header did. */
  changed(change: { members: readonly string[]; header: boolean }): void;
  /** The run reached its end; called after the last `changed`. */
  finished(): void;
}

/** A member carried over from the run this one continues. */
export interface CarriedNode {
  member: Partial<WorkspaceRunMember>;
  attempts: WorkspaceRunAttempt[];
}

export interface SchedulerInit {
  /** The run's live view; the scheduler mutates its members and header. */
  view: WorkspaceRun;
  /** The whole workspace graph (edges to members outside the view are evaluated live). */
  graph: WorkspaceGraph;
  specs: ReadonlyMap<string, NodeSpec>;
  options: SchedulerOptions;
  ports: SchedulerPorts;
  carry?: ReadonlyMap<string, CarriedNode>;
}

/**
 *  - idle: no attempt in flight (waiting, or concluded);
 *  - startup: the current attempt's execution is followed through its startup phase;
 *  - follow: the member only mirrors its execution (settled service, abandoned, late events);
 *  - frozen: a decision was taken (failed, skipped, ...): events of its execution are ignored.
 */
type Phase = 'idle' | 'startup' | 'follow' | 'frozen';

type Timer = ReturnType<typeof setTimeout>;

interface Node {
  spec: NodeSpec;
  member: WorkspaceRunMember;
  /** Position in the view: the tie-break inside a layer. */
  order: number;
  incoming: { sourceId: string; condition?: DagEdgeCondition }[];
  dependents: string[];
  phase: Phase;
  ready: boolean;
  slot: boolean;
  /** Attempts allowed now (a manual retry of a failed member grants a fresh budget). */
  maxAttempts: number;
  attempts: WorkspaceRunAttempt[];
  settleTimer: Timer | undefined;
  deadlineTimer: Timer | undefined;
  retryTimer: Timer | undefined;
  /** The previous attempt's execution is being cancelled; the next attempt waits for it. */
  pendingCancel: Promise<unknown> | null;
}

const ACTIVE_EXECUTION = new Set(['queued', 'starting', 'running']);
const MAX_RECHECK_MS = 5000;

/** Allowed actions per state (`docs/design/15-workspace-dag.md`, 3.3), without the `running` case. */
const ALLOWED: Partial<Record<WorkspaceMemberState, readonly WorkspaceNodeAction[]>> = {
  pending: ['skip'],
  queued: ['skip', 'cancel'],
  starting: ['cancel'],
  retrying: ['retry_now', 'skip', 'cancel', 'mark_success'],
  failed: ['retry', 'retry_now', 'skip', 'mark_success'],
  blocked: ['skip'],
};

export function memberStateOf(record: ExecutionRecord): WorkspaceMemberState {
  switch (record.state) {
    case 'running':
      return 'running';
    case 'succeeded':
      return 'succeeded';
    case 'failed':
    case 'timed_out':
      return 'failed';
    case 'cancelled':
      return 'stopped';
    default:
      return 'starting';
  }
}

/**
 * Event-driven engine of ONE start run (`docs/design/15-workspace-dag.md`, 2.5).
 *
 * A member is eligible as soon as all its incoming edges are satisfied; the eligible ones wait
 * in a queue ordered by (layer, position) and start while a slot is free (`maxConcurrency`
 * counts only the startup phase: a service that is ready frees its slot). Executions report
 * through `onExecution`; settle, timeout and retry use one timer per member, so nothing polls
 * except a backing-off safety re-check. Every entry point runs as one batch: the changes made
 * on the way are announced once, at its end.
 */
export class RunScheduler {
  private readonly view: WorkspaceRun;
  private readonly options: SchedulerOptions;
  private readonly ports: SchedulerPorts;
  private readonly nodes = new Map<string, Node>();
  /** Edge sources outside the run's scope, read once from live state. */
  private readonly outside = new Map<string, EdgeSource>();
  private readonly dirty = new Set<string>();
  private readonly queue: Node[] = [];
  private readonly changedMembers = new Set<string>();
  private headerChanged = false;
  private depth = 0;
  private pumping = false;
  private slots = 0;
  private begun = false;
  private finished = false;
  private finishPending = false;
  private cancelled = false;
  private recheckTimer: Timer | undefined;
  private recheckDelay: number;
  private resolveDone: () => void = () => undefined;

  /** Resolves when the run has finished orchestrating (a reopened run gets a new one). */
  done: Promise<void>;

  constructor(init: SchedulerInit) {
    this.view = init.view;
    this.options = init.options;
    this.ports = init.ports;
    this.recheckDelay = init.options.recheckMs;
    this.done = this.newDone();

    init.view.members.forEach((member, order) => {
      const spec = init.specs.get(member.memberId);
      if (!spec) throw new Error(`No spec for member ${member.memberId}.`);
      const carried = init.carry?.get(member.memberId);
      if (carried) Object.assign(member, carried.member);
      const maxAttempts = maxAttemptsOf(spec.policy.retry);
      member.maxAttempts = maxAttempts;
      this.nodes.set(member.memberId, {
        spec,
        member,
        order,
        incoming: [],
        dependents: [],
        phase: carried ? 'follow' : 'idle',
        ready: carried !== undefined,
        slot: false,
        maxAttempts,
        attempts: carried ? carried.attempts.map((attempt) => ({ ...attempt })) : [],
        settleTimer: undefined,
        deadlineTimer: undefined,
        retryTimer: undefined,
        pendingCancel: null,
      });
      if (carried?.member.executionId) {
        this.ports.track(carried.member.executionId, member.memberId);
      }
    });
    for (const edge of init.graph.dependencies) {
      const node = this.nodes.get(edge.memberId);
      if (!node) continue;
      node.incoming.push({
        sourceId: edge.dependsOnMemberId,
        ...(edge.condition ? { condition: edge.condition } : {}),
      });
      this.nodes.get(edge.dependsOnMemberId)?.dependents.push(edge.memberId);
      if (!this.nodes.has(edge.dependsOnMemberId) && !this.outside.has(edge.dependsOnMemberId)) {
        this.outside.set(edge.dependsOnMemberId, this.ports.liveSource(edge.dependsOnMemberId));
      }
    }
  }

  get isFinished(): boolean {
    return this.finished;
  }

  get cancelRequested(): boolean {
    return this.cancelled;
  }

  attemptsOf(memberId: string): WorkspaceRunAttempt[] {
    return (this.nodes.get(memberId)?.attempts ?? []).map((attempt) => ({ ...attempt }));
  }

  /** Starts the run: every member is evaluated once. A cancel that came first wins. */
  begin(): void {
    if (this.begun) return;
    this.begun = true;
    this.run(() => {
      for (const id of this.nodes.keys()) this.dirty.add(id);
    });
  }

  /** An execution of one of the run's members changed (the execution service's events). */
  onExecution(memberId: string, record: ExecutionRecord): void {
    this.recheckDelay = this.options.recheckMs;
    this.run(() => {
      const node = this.nodes.get(memberId);
      if (node) this.reconcile(node, record);
    });
  }

  /**
   * Cancels what has not started (waiting members are skipped); members already starting keep
   * their execution (`stopStarted` stops them too). A finished run is left alone.
   */
  async cancel(stopStarted: boolean): Promise<void> {
    const cancels: Promise<unknown>[] = [];
    this.run(() => {
      if (this.finished) return;
      this.cancelled = true;
      for (const node of this.nodes.values()) {
        const { state, executionId } = node.member;
        if (state === 'pending' || state === 'queued' || state === 'retrying') {
          this.drop(node);
          node.phase = 'frozen';
          this.transition(node, 'skipped', reasonOf('start_cancelled'));
          continue;
        }
        if (node.phase === 'startup') {
          this.clearTimers(node);
          this.release(node);
          node.phase = 'follow';
        }
        if (stopStarted && executionId && (state === 'starting' || state === 'running')) {
          cancels.push(this.ports.cancelExecution(executionId).catch(() => undefined));
        }
      }
      this.finish();
    });
    await Promise.all(cancels);
  }

  /** The actions the member's current state allows (empty once the run was cancelled). */
  allowedActions(memberId: string): readonly WorkspaceNodeAction[] {
    const node = this.nodes.get(memberId);
    if (!node || this.cancelled) return [];
    if (node.member.state === 'running') return node.ready ? [] : ['cancel'];
    return ALLOWED[node.member.state] ?? [];
  }

  /**
   * Applies a manual action. A finished run is reopened first (its graph is locked again until it
   * finishes anew). `mark_success` and `skip` mark the member `overridden`.
   * @throws WorkspaceNodeActionInvalidError when the member's state does not allow the action
   */
  perform(memberId: string, action: WorkspaceNodeAction): WorkspaceRunMember {
    const node = this.nodes.get(memberId);
    if (!node) throw new WorkspaceRunMemberNotFoundError(memberId);
    const allowed = this.allowedActions(memberId);
    if (!allowed.includes(action)) {
      throw new WorkspaceNodeActionInvalidError(
        this.view.id,
        memberId,
        action,
        node.member.state,
        allowed,
      );
    }
    this.run(() => {
      this.reopen();
      switch (action) {
        case 'skip':
          this.drop(node);
          node.phase = 'frozen';
          node.member.overridden = true;
          node.member.tolerated = false;
          node.member.nextRetryAt = null;
          this.transition(node, 'skipped', reasonOf('manually_skipped'));
          this.unblock(node);
          break;
        case 'mark_success':
          this.drop(node);
          node.phase = 'frozen';
          node.ready = true;
          node.member.overridden = true;
          node.member.tolerated = false;
          node.member.nextRetryAt = null;
          this.transition(node, 'succeeded', reasonOf('marked_success', { by: 'user' }));
          this.unblock(node);
          break;
        case 'retry':
        case 'retry_now':
          this.retryNow(node);
          break;
        case 'cancel':
          this.cancelNode(node);
          break;
      }
    });
    return node.member;
  }

  /** Stops every timer (the backend is shutting down); the run's state is left as it is. */
  dispose(): void {
    for (const node of this.nodes.values()) this.clearTimers(node);
    if (this.recheckTimer) clearTimeout(this.recheckTimer);
    this.recheckTimer = undefined;
  }

  // --- entry points and batching -------------------------------------------------------------

  /** Runs `work`, settles everything it made eligible, and announces the changes once. */
  private run(work: () => void): void {
    this.depth += 1;
    try {
      work();
      // A nested entry (an execution reporting back while this run is mid-change) leaves the
      // settling to the outermost one, so nothing is decided on a half-finished change.
      if (this.depth === 1) this.pump();
    } finally {
      this.depth -= 1;
      if (this.depth === 0) this.flush();
    }
  }

  private flush(): void {
    const members = [...this.changedMembers];
    const header = this.headerChanged;
    this.changedMembers.clear();
    this.headerChanged = false;
    if (members.length > 0 || header) {
      this.view.summary = summarizeStates(this.view.members);
      try {
        this.ports.changed({ members, header });
      } catch {
        // A failing listener must never break orchestration.
      }
    }
    if (this.finishPending) {
      this.finishPending = false;
      this.resolveDone();
      try {
        this.ports.finished();
      } catch {
        // Same: the run is over whatever the listener does.
      }
    }
  }

  private pump(): void {
    if (this.pumping) return;
    this.pumping = true;
    try {
      do {
        for (const id of this.dirty) {
          this.dirty.delete(id);
          const node = this.nodes.get(id);
          if (node) this.evaluate(node);
        }
        this.drain();
      } while (this.dirty.size > 0);
      this.checkFinished();
    } finally {
      this.pumping = false;
    }
  }

  // --- deciding who may start ----------------------------------------------------------------

  private evaluate(node: Node): void {
    if (node.member.state !== 'pending' || this.cancelled || this.finished) return;
    const edges: IncomingEdge[] = node.incoming.map((edge) => ({
      sourceId: edge.sourceId,
      ...(edge.condition ? { condition: edge.condition } : {}),
      source: this.sourceOf(edge.sourceId),
    }));
    const decision = decideNode(edges, (id) => this.nodes.get(id)?.member.blockedBy ?? [id]);
    switch (decision.kind) {
      case 'wait':
        return;
      case 'blocked': {
        const names = decision.blockedBy.map((id) => this.ports.nameOf(id)).join(', ');
        node.phase = 'frozen';
        this.transition(node, 'blocked', {
          blockedBy: decision.blockedBy,
          ...reasonOf('dependency_blocked', { names }),
        });
        return;
      }
      case 'skip':
        node.phase = 'frozen';
        this.transition(node, 'skipped', reasonOf('condition_not_met'));
        return;
      case 'ready':
        if (!node.spec.policy.enabled) {
          node.phase = 'frozen';
          this.transition(node, 'skipped', reasonOf('disabled'));
        } else if (node.spec.actionId === null) {
          node.phase = 'frozen';
          this.transition(node, 'skipped', reasonOf('no_start_action'));
        } else if (!this.queue.includes(node)) {
          this.queue.push(node);
        }
    }
  }

  private sourceOf(sourceId: string): EdgeSource {
    const node = this.nodes.get(sourceId);
    if (node) {
      return { state: node.member.state, ready: node.ready, tolerated: node.member.tolerated };
    }
    return this.outside.get(sourceId) ?? { state: 'stopped', ready: false, tolerated: false };
  }

  private slotFree(): boolean {
    return this.options.maxConcurrency === null || this.slots < this.options.maxConcurrency;
  }

  /** Starts queued members while slots are free; the rest are marked as waiting for a slot. */
  private drain(): void {
    if (this.cancelled || this.finished) return;
    this.queue.sort((a, b) => a.member.layer - b.member.layer || a.order - b.order);
    for (let index = 0; index < this.queue.length && this.slotFree();) {
      const node = this.queue[index] as Node;
      if (node.pendingCancel) {
        index += 1; // the previous attempt is still being cancelled; it re-pumps when done
        continue;
      }
      this.queue.splice(index, 1);
      this.startAttempt(node);
    }
    if (!this.slotFree()) {
      for (const node of this.queue) {
        if (node.member.state !== 'queued') this.transition(node, 'queued', reasonOf('slot_wait'));
      }
    }
  }

  // --- one attempt ---------------------------------------------------------------------------

  private startAttempt(node: Node): void {
    const { member } = node;
    this.acquire(node);
    member.attempt += 1;
    node.ready = false;
    node.phase = 'startup';
    member.nextRetryAt = null;
    const now = this.ports.now();
    let execution: ExecutionRecord;
    try {
      execution = this.ports.startAction(node.spec);
    } catch (error) {
      const adopted =
        error instanceof DuplicateStartError
          ? this.ports.getExecution(error.activeExecutionId)
          : null;
      if (!adopted) {
        member.startedAt ??= now;
        node.attempts.push({
          attempt: member.attempt,
          executionId: null,
          state: 'running',
          exitCode: null,
          startedAt: now,
          endedAt: null,
        });
        this.attemptFailed(node, 'failed', { reason: errorMessage(error) }, null);
        return;
      }
      execution = adopted;
    }
    member.startedAt ??= now;
    node.attempts.push({
      attempt: member.attempt,
      executionId: execution.id,
      state: 'running',
      exitCode: null,
      startedAt: now,
      endedAt: null,
    });
    this.ports.track(execution.id, member.memberId);
    this.transition(node, 'starting', { executionId: execution.id });
    this.armDeadline(node);
    this.armRecheck();
    this.reconcile(node, this.ports.getExecution(execution.id) ?? execution);
  }

  private reconcile(node: Node, record: ExecutionRecord): void {
    if (record.id !== node.member.executionId) return;
    if (node.phase === 'startup') this.reconcileStartup(node, record);
    else if (node.phase === 'follow') this.mirror(node, record);
  }

  private reconcileStartup(node: Node, record: ExecutionRecord): void {
    switch (record.state) {
      case 'queued':
      case 'starting':
        this.setActive(node, 'starting');
        break;
      case 'running':
        this.setActive(node, 'running');
        if (node.spec.readiness === 'running') this.armSettle(node);
        break;
      case 'succeeded':
        this.becomeReady(node, record);
        break;
      case 'failed':
        this.attemptFailed(node, 'failed', exitReason(record.exitCode), record.exitCode);
        break;
      case 'timed_out':
        this.attemptFailed(node, 'timed_out', reasonOf('process_timed_out'), record.exitCode);
        break;
      case 'cancelled':
        this.attemptFailed(node, 'cancelled', reasonOf('cancelled_before_ready'), record.exitCode);
        break;
    }
  }

  private setActive(node: Node, state: WorkspaceMemberState): void {
    if (node.member.state !== state) this.transition(node, state, {});
  }

  private armSettle(node: Node): void {
    if (node.settleTimer) return;
    if (this.options.settleMs <= 0) {
      this.becomeReady(node, null);
      return;
    }
    node.settleTimer = setTimeout(() => {
      node.settleTimer = undefined;
      this.run(() => {
        if (node.phase !== 'startup' || !node.member.executionId) return;
        const record = this.ports.getExecution(node.member.executionId);
        if (!record) this.attemptFailed(node, 'failed', reasonOf('execution_record_missing'), null);
        else if (record.state === 'running') this.becomeReady(node, null);
        else this.reconcile(node, record);
      });
    }, this.options.settleMs);
  }

  private armDeadline(node: Node): void {
    const ms = node.spec.policy.timeoutMs ?? this.options.readyTimeoutMs;
    node.deadlineTimer = setTimeout(() => {
      node.deadlineTimer = undefined;
      this.run(() => this.timeOut(node, ms));
    }, ms);
  }

  private timeOut(node: Node, ms: number): void {
    if (node.phase !== 'startup' || !node.member.executionId) return;
    node.phase = 'frozen'; // see `stopAttempt`
    const record = this.ports.getExecution(node.member.executionId);
    const reason =
      node.spec.readiness === 'succeeded' && record?.state === 'running'
        ? reasonOf('finish_timeout', { ms })
        : reasonOf('ready_timeout', { ms });
    const willRetry =
      !this.cancelled &&
      shouldRetry(node.spec.policy.retry, node.member.attempt, 'timed_out', node.maxAttempts);
    // Not running yet: do not leave a stray job that would start after its dependents gave up.
    // A running one is left alone (nothing is rolled back), unless another attempt follows.
    if (
      record &&
      (record.state === 'queued' ||
        record.state === 'starting' ||
        (willRetry && record.state === 'running'))
    ) {
      this.cancelAndWait(node, record.id);
    }
    this.attemptFailed(node, 'timed_out', reason, null);
  }

  private becomeReady(node: Node, record: ExecutionRecord | null): void {
    node.ready = true;
    this.clearTimers(node);
    this.release(node);
    node.phase = 'follow';
    if (record?.state === 'succeeded') {
      this.closeAttempt(node, 'succeeded', record.exitCode);
      this.transition(node, 'succeeded', {});
    } else {
      this.markDependents(node); // `running` was already announced; its edges are satisfied now
    }
  }

  /** The attempt ended badly: retry it after the backoff, or fail the member for good. */
  private attemptFailed(
    node: Node,
    outcome: 'failed' | 'timed_out' | 'cancelled',
    reason: WorkspaceRunReason,
    exitCode: number | null,
  ): void {
    this.clearTimers(node);
    this.release(node);
    node.phase = 'frozen';
    this.closeAttempt(node, outcome, exitCode, reason.reasonCode);
    const { member } = node;
    const retry =
      !this.cancelled &&
      shouldRetry(node.spec.policy.retry, member.attempt, outcome, node.maxAttempts);
    if (retry) {
      const next = member.attempt + 1;
      const delay = retryDelayMs(node.spec.policy.retry, next, () => this.ports.random());
      member.nextRetryAt = this.ports.now() + delay;
      this.transition(
        node,
        'retrying',
        reasonOf('retry_scheduled', {
          attempt: next,
          delayMs: delay,
          detail: reason.reason ?? '',
        }),
      );
      node.retryTimer = setTimeout(() => {
        node.retryTimer = undefined;
        this.run(() => this.enqueueRetry(node));
      }, delay);
      return;
    }
    const exhausted = outcome !== 'cancelled' && member.attempt > 1;
    member.tolerated = node.spec.policy.onError === 'continue';
    member.nextRetryAt = null;
    this.transition(
      node,
      'failed',
      exhausted
        ? reasonOf('retries_exhausted', { attempts: member.attempt, detail: reason.reason ?? '' })
        : reason,
    );
    if (!member.tolerated && this.options.failurePolicy === 'fail_fast') this.failFast(node);
  }

  private enqueueRetry(node: Node): void {
    if (node.member.state !== 'retrying' || this.cancelled) return;
    node.member.nextRetryAt = null;
    if (!this.queue.includes(node)) this.queue.push(node);
    this.markChanged(node);
  }

  /** `fail_fast`: nothing new starts after a failure; whatever is starting is cancelled. */
  private failFast(origin: Node): void {
    const starting: Node[] = [];
    for (const node of this.nodes.values()) {
      if (node === origin) continue;
      const { state } = node.member;
      if (state === 'pending' || state === 'queued' || state === 'retrying') {
        this.drop(node);
        node.phase = 'frozen';
        this.transition(node, 'skipped', reasonOf('fail_fast'));
      } else if (node.phase === 'startup') {
        starting.push(node);
      }
    }
    for (const node of starting) this.stopAttempt(node, reasonOf('fail_fast'));
  }

  /** Cancels the execution of the node's attempt in its startup phase; the member is `stopped`. */
  private stopAttempt(node: Node, reason: Partial<WorkspaceRunReason>): void {
    // Frozen first: the cancel may report back synchronously, and that is not a failure.
    node.phase = 'frozen';
    this.clearTimers(node);
    this.release(node);
    this.closeAttempt(node, 'cancelled', null);
    this.transition(node, 'stopped', reason);
    const { executionId } = node.member;
    if (executionId) this.cancelAndWait(node, executionId);
  }

  private cancelAndWait(node: Node, executionId: string): void {
    const pending = this.ports
      .cancelExecution(executionId)
      .catch(() => undefined)
      .finally(() => {
        if (node.pendingCancel === pending) node.pendingCancel = null;
        this.run(() => undefined); // the node may be waiting in the queue for this
      });
    node.pendingCancel = pending;
  }

  // --- late events: a member mirrors its execution -------------------------------------------

  /**
   * Follows an execution's state into the member after its startup phase (a settled service that
   * dies or is stopped, an abandoned start). Decisions the scheduler took are final: they are
   * `frozen` and a later cancel of the same execution cannot hide them.
   */
  private mirror(node: Node, record: ExecutionRecord): void {
    const next = memberStateOf(record);
    if (next === node.member.state) return;
    if (next === 'failed') {
      node.member.tolerated = node.spec.policy.onError === 'continue';
      this.closeAttempt(
        node,
        record.state === 'timed_out' ? 'timed_out' : 'failed',
        record.exitCode,
      );
      this.transition(node, 'failed', exitReason(record.exitCode));
      return;
    }
    if (next === 'stopped') this.closeAttempt(node, 'cancelled', record.exitCode);
    if (next === 'succeeded') this.closeAttempt(node, 'succeeded', record.exitCode);
    this.transition(node, next, {});
  }

  // --- manual actions ------------------------------------------------------------------------

  private retryNow(node: Node): void {
    const { member } = node;
    if (member.state === 'retrying') {
      if (node.retryTimer) clearTimeout(node.retryTimer);
      node.retryTimer = undefined;
      this.enqueueRetry(node);
      return;
    }
    // A failed member: a fresh attempt budget, and whatever it left running is stopped first.
    const { executionId } = member;
    const record = executionId ? this.ports.getExecution(executionId) : null;
    if (executionId && record && ACTIVE_EXECUTION.has(record.state)) {
      this.cancelAndWait(node, executionId);
    }
    this.drop(node);
    node.maxAttempts = member.attempt + maxAttemptsOf(node.spec.policy.retry);
    member.maxAttempts = node.maxAttempts;
    member.tolerated = false;
    member.overridden = false;
    node.ready = false;
    node.phase = 'idle';
    this.transition(node, 'pending', {});
    this.unblock(node);
    this.queue.push(node);
  }

  private cancelNode(node: Node): void {
    const { state } = node.member;
    if (state === 'queued') {
      this.drop(node);
      node.phase = 'frozen';
      this.transition(node, 'skipped', reasonOf('start_cancelled'));
    } else if (state === 'retrying') {
      this.drop(node);
      node.phase = 'frozen';
      node.member.nextRetryAt = null;
      this.transition(node, 'stopped', reasonOf('start_cancelled'));
    } else {
      this.stopAttempt(node, {});
    }
  }

  /** Members blocked by this one get another chance now that it is resolved. */
  private unblock(node: Node): void {
    for (const other of this.nodes.values()) {
      if (
        other.member.state === 'blocked' &&
        other.member.blockedBy.includes(node.member.memberId)
      ) {
        other.phase = 'idle';
        this.transition(other, 'pending', { blockedBy: [] });
      }
    }
  }

  /** A finished run takes up orchestrating again (a manual action on one of its members). */
  private reopen(): void {
    if (!this.finished) return;
    this.finished = false;
    this.view.status = 'in_progress';
    this.view.finishedAt = null;
    this.headerChanged = true;
    this.done = this.newDone();
    for (const node of this.nodes.values()) this.dirty.add(node.member.memberId);
  }

  // --- finishing -----------------------------------------------------------------------------

  private checkFinished(): void {
    if (this.finished || !this.begun) return;
    for (const node of this.nodes.values()) {
      const { state } = node.member;
      if (!isFinalNodeState(state) && !(state === 'running' && node.ready)) return;
    }
    this.finish();
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.finishPending = true;
    for (const node of this.nodes.values()) {
      this.clearTimers(node);
      if (node.phase === 'startup') node.phase = 'follow';
    }
    this.queue.length = 0;
    if (this.recheckTimer) clearTimeout(this.recheckTimer);
    this.recheckTimer = undefined;
    this.view.status = this.finalStatus();
    this.view.finishedAt = this.ports.now();
    this.headerChanged = true;
  }

  private finalStatus(): WorkspaceRunStatus {
    if (this.cancelled) return 'cancelled';
    const members = this.view.members;
    const bad = members.filter(
      (member) => (member.state === 'failed' && !member.tolerated) || member.state === 'blocked',
    ).length;
    if (bad === 0) return 'completed';
    return bad === members.length ? 'failed' : 'partial';
  }

  // --- safety re-check -----------------------------------------------------------------------

  private armRecheck(): void {
    if (this.recheckTimer || this.finished) return;
    this.recheckTimer = setTimeout(() => {
      this.recheckTimer = undefined;
      this.run(() => {
        let waiting = false;
        for (const node of this.nodes.values()) {
          if (node.phase !== 'startup' || !node.member.executionId) continue;
          waiting = true;
          const record = this.ports.getExecution(node.member.executionId);
          if (!record)
            this.attemptFailed(node, 'failed', reasonOf('execution_record_missing'), null);
          else this.reconcile(node, record);
        }
        this.recheckDelay = Math.min(MAX_RECHECK_MS, this.recheckDelay * 2);
        if (waiting) this.armRecheck();
      });
    }, this.recheckDelay);
  }

  // --- small helpers -------------------------------------------------------------------------

  private newDone(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.resolveDone = resolve;
    });
  }

  private acquire(node: Node): void {
    if (!node.slot) {
      node.slot = true;
      this.slots += 1;
    }
  }

  private release(node: Node): void {
    if (node.slot) {
      node.slot = false;
      this.slots -= 1;
    }
  }

  private clearTimers(node: Node): void {
    if (node.settleTimer) clearTimeout(node.settleTimer);
    if (node.deadlineTimer) clearTimeout(node.deadlineTimer);
    if (node.retryTimer) clearTimeout(node.retryTimer);
    node.settleTimer = undefined;
    node.deadlineTimer = undefined;
    node.retryTimer = undefined;
  }

  /** Takes the node out of the waiting machinery (queue, slot, timers). */
  private drop(node: Node): void {
    this.clearTimers(node);
    this.release(node);
    const index = this.queue.indexOf(node);
    if (index >= 0) this.queue.splice(index, 1);
  }

  private closeAttempt(
    node: Node,
    state: WorkspaceRunAttempt['state'],
    exitCode: number | null,
    reasonCode?: WorkspaceRunReason['reasonCode'],
  ): void {
    const attempt = node.attempts.find(
      (entry) => entry.attempt === node.member.attempt && entry.state === 'running',
    );
    if (!attempt) return;
    attempt.state = state;
    attempt.exitCode = exitCode;
    attempt.endedAt = this.ports.now();
    if (reasonCode) attempt.reasonCode = reasonCode;
  }

  private transition(
    node: Node,
    state: WorkspaceMemberState,
    patch: { executionId?: string; blockedBy?: string[] } & Partial<WorkspaceRunReason>,
  ): void {
    const { member } = node;
    member.state = state;
    if (patch.executionId !== undefined) member.executionId = patch.executionId;
    if (patch.blockedBy !== undefined) member.blockedBy = patch.blockedBy;
    applyReason(member, patch);
    member.endedAt = isFinalNodeState(state) ? this.ports.now() : null;
    this.markChanged(node);
  }

  private markChanged(node: Node): void {
    node.member.updatedAt = this.ports.now();
    this.changedMembers.add(node.member.memberId);
    this.markDependents(node);
  }

  private markDependents(node: Node): void {
    for (const id of node.dependents) this.dirty.add(id);
  }
}
