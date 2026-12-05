import type { Page, Route } from '@playwright/test';
import type {
  WorkspaceAttemptStateDto,
  WorkspaceMemberStateDto,
  WorkspaceNodeActionRequest,
  WorkspaceRunAttemptDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
} from '@dwp/contracts';
import {
  DAG_WS,
  openCanvas,
  pushNode,
  pushRunState,
  seedRun,
  smallGraph,
} from './workspace-dag-support';
import { WorkspacesWorkflowsApi } from './workspaces-workflows-support';

// Mock of the node-action routes of FB-D2 for the node panel and menu e2e (FB-D5): the shared
// workspaces mock does not serve them, so this subclass answers them like the scheduler does
// (the `ALLOWED` matrix, 409 with `state` and `allowed`, a NEW run for a retry) and keeps every body
// it received. It only uses the public surface of the shared mock.

const ALLOWED: Record<string, readonly WorkspaceMemberStateDto[]> = {
  retry: ['failed'],
  retry_now: ['retrying'],
  skip: ['pending', 'queued', 'retrying', 'failed', 'blocked'],
  cancel: ['queued', 'starting', 'running', 'retrying'],
  mark_success: ['failed', 'retrying'],
};

type Json = Record<string, unknown>;

export type RecordedCall = { method: string; path: string; body: Json };

export class DagActionApi extends WorkspacesWorkflowsApi {
  /** Every call to the node-action routes, in order. */
  calls: RecordedCall[] = [];
  /** The next node action answers 409 `WORKSPACE_NODE_ACTION_INVALID` with this state. */
  invalidNext: { state: WorkspaceMemberStateDto; allowed: string[] } | null = null;
  private retryCount = 0;

  private run(runId: string): WorkspaceRunDto | undefined {
    return this.workspace(DAG_WS).runs.find((item) => item.id === runId);
  }

  /** Failed attempts up to `attempt - 1`; the last one is running, or has the member's outcome. */
  private attempts(member: WorkspaceRunMemberDto): WorkspaceRunAttemptDto[] {
    const list: WorkspaceRunAttemptDto[] = [];
    for (let n = 1; n <= member.attempt; n += 1) {
      const last = n === member.attempt;
      const state: WorkspaceAttemptStateDto = !last
        ? 'failed'
        : member.state === 'running'
          ? 'running'
          : member.state === 'succeeded'
            ? 'succeeded'
            : 'failed';
      list.push({
        attempt: n,
        executionId: `exec-${member.memberId}-${n}`,
        state,
        exitCode: state === 'running' ? null : state === 'succeeded' ? 0 : 1,
        ...(state === 'failed' ? { reasonCode: 'process_exit_code' } : {}),
        startedAt: 1_700_000_000_000 + n * 60_000,
        endedAt: state === 'running' ? null : 1_700_000_000_000 + n * 60_000 + 9_000,
      });
    }
    return list;
  }

  override async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    const match = new RegExp(
      `^/workspaces/${DAG_WS}/runs/([^/]+)/(?:(cancel|retry)|nodes/([^/]+)(/actions)?)$`,
    ).exec(path);
    if (!match) return super.handle(route);

    const method = request.method();
    const body = (request.postData() ? JSON.parse(request.postData() as string) : {}) as Json;
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const failure = (status: number, code: string, errorCode: string, details: Json = {}) =>
      json(status, {
        error: {
          code,
          message: errorCode,
          details: { errorCode, ...details },
          requestId: 'req-mock',
        },
      });
    const [, runId = '', runVerb, memberId = '', isAction] = match;
    const run = this.run(runId);
    if (!run) return failure(404, 'NOT_FOUND', 'WORKSPACE_RUN_NOT_FOUND');
    if (method !== 'GET') this.calls.push({ method, path, body });

    if (runVerb === 'cancel') {
      for (const member of run.members) {
        if (['pending', 'queued', 'retrying'].includes(member.state)) member.state = 'skipped';
        else if (body.stopStarted && ['starting', 'running'].includes(member.state)) {
          member.state = 'stopped';
        }
        member.updatedAt = Date.now();
      }
      run.status = 'cancelled';
      run.finishedAt = Date.now();
      this.publish(`workspace:${DAG_WS}`, 'workspace.run', { run: structuredClone(run) });
      return json(200, { data: structuredClone(run) });
    }

    if (runVerb === 'retry') {
      if (this.workspace(DAG_WS).runs.some((item) => item.status === 'in_progress')) {
        return failure(409, 'CONFLICT', 'WORKSPACE_BUSY', { runId });
      }
      this.retryCount += 1;
      const mode = body.mode as string;
      const again = (member: WorkspaceRunMemberDto) =>
        mode === 'all' ||
        member.state === 'failed' ||
        member.state === 'blocked' ||
        (mode === 'branch' && member.state === 'skipped');
      const next: WorkspaceRunDto = {
        ...structuredClone(run),
        id: `run-retry-${this.retryCount}`,
        status: 'in_progress',
        startedAt: Date.now(),
        finishedAt: null,
        resumeOf: run.id,
        members: run.members.map((member) => {
          const copy = structuredClone(member);
          if (!again(member)) return copy;
          delete copy.reasonCode;
          delete copy.reasonParams;
          return {
            ...copy,
            state: 'pending',
            executionId: null,
            attempt: 0,
            reason: null,
            blockedBy: [],
            startedAt: null,
            endedAt: null,
            updatedAt: Date.now(),
          };
        }),
      };
      this.workspace(DAG_WS).runs.unshift(next);
      this.publish(`workspace:${DAG_WS}`, 'workspace.run', { run: structuredClone(next) });
      return json(202, { data: structuredClone(next) });
    }

    const member = run.members.find((item) => item.memberId === memberId);
    if (!member) return failure(404, 'NOT_FOUND', 'WORKSPACE_MEMBER_NOT_FOUND');
    if (!isAction) {
      return json(200, {
        data: {
          runId,
          member: structuredClone(member),
          attempts: this.attempts(member),
          adHoc: [],
        },
      });
    }

    const { action, reason } = body as unknown as WorkspaceNodeActionRequest;
    const allowed = Object.entries(ALLOWED)
      .filter(([, states]) => states.includes(member.state))
      .map(([name]) => name);
    if (this.invalidNext) {
      const { state, allowed: list } = this.invalidNext;
      this.invalidNext = null;
      return failure(409, 'CONFLICT', 'WORKSPACE_NODE_ACTION_INVALID', { state, allowed: list });
    }
    if (!allowed.includes(action)) {
      return failure(409, 'CONFLICT', 'WORKSPACE_NODE_ACTION_INVALID', {
        state: member.state,
        allowed,
      });
    }
    const patch: Partial<WorkspaceRunMemberDto> =
      action === 'retry' || action === 'retry_now'
        ? { attempt: member.attempt + 1, reason: null }
        : action === 'skip'
          ? { reasonCode: 'manually_skipped', reason: reason ?? null }
          : action === 'mark_success'
            ? { overridden: true, reason: reason ?? null }
            : {};
    const state: WorkspaceMemberStateDto =
      action === 'retry' || action === 'retry_now'
        ? 'running'
        : action === 'skip'
          ? 'skipped'
          : action === 'mark_success'
            ? 'succeeded'
            : 'stopped';
    this.advance(DAG_WS, runId, memberId, state, patch);
    return json(200, {
      data: structuredClone(this.run(runId)?.members.find((item) => item.memberId === memberId)),
    });
  }
}

/** The small graph with a run in which `api` failed three times and what needs it is blocked. */
export function failedApi(): { api: DagActionApi; runId: string } {
  const seed = smallGraph();
  const api = new DagActionApi(seed.projects);
  api.seedWorkspace(DAG_WS, 'dag-demo', seed.members, seed.dependencies, 'Workspace de thu.');
  const runId = seedRun(api, {
    db: 'succeeded',
    cache: 'succeeded',
    worker: 'succeeded',
    api: 'failed',
    web: 'blocked',
    alert: 'pending',
  });
  pushNode(api, runId, 'api', 'failed', {
    attempt: 3,
    maxAttempts: 3,
    executionId: 'exec-api',
    reasonCode: 'process_exit_code',
  });
  pushRunState(api, runId, 'partial');
  return { api, runId };
}

/** Opens the canvas and waits until the failed node is drawn as such. */
export async function openFailed(page: Page, api: DagActionApi) {
  await openCanvas(page, api);
  await page.getByTestId('dag-node-api').waitFor();
}
