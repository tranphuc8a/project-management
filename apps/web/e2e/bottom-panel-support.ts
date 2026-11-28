import type { Route } from '@playwright/test';
import type { WorkflowDefinitionDto, WorkspaceRunDto, WorkspaceRunMemberDto } from '@dwp/contracts';
import {
  WorkspacesWorkflowsApi,
  memberLabels,
  type ServiceKey,
} from './workspaces-workflows-support';

// Mock of the bottom tool panel's data: executions, workspace runs and workflow runs come from the
// existing mocks; this adds `GET /terminals` (absent by default, like a backend without US3) and
// helpers that seed runs that are in progress.

export type MockTerminalSession = {
  id: string;
  profileId: string | null;
  projectId: string | null;
  name: string;
  cwd: string;
  state: 'running' | 'exited' | 'closed' | 'lost';
  cols: number | null;
  rows: number | null;
  lastSeq: number;
  exitCode: number | null;
  exitSignal: string | null;
  recoverable: boolean;
  lostReason: null;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
};

export function terminalSession(
  id: string,
  name: string,
  patch: Partial<MockTerminalSession> = {},
): MockTerminalSession {
  return {
    id,
    profileId: null,
    projectId: null,
    name,
    cwd: '/work/alpha-web',
    state: 'running',
    cols: 80,
    rows: 24,
    lastSeq: 0,
    exitCode: null,
    exitSignal: null,
    recoverable: true,
    lostReason: null,
    createdAt: 1,
    updatedAt: 1,
    closedAt: null,
    ...patch,
  };
}

export class BottomPanelApi extends WorkspacesWorkflowsApi {
  /** `'absent'`: the route does not exist (404). `'error'`: 500. Otherwise the sessions listed. */
  terminals: 'absent' | 'error' | MockTerminalSession[] = 'absent';

  override async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    // A panel that is open at load opens the socket before any REST answer has marked the local
    // session as known, so the client asks for one first (the real server creates the cookie).
    if (request.method() === 'POST' && path === '/session') {
      return route.fulfill({ status: 204 });
    }
    if (request.method() === 'GET' && path === '/terminals') {
      this.requests.push({ method: 'GET', path, search: url.search, body: null });
      const json = (status: number, payload: unknown) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
      if (this.terminals === 'absent') {
        return json(404, {
          error: { code: 'NOT_FOUND', message: 'Route not found.', requestId: 'req-mock' },
        });
      }
      if (this.terminals === 'error') {
        return json(500, {
          error: {
            code: 'INTERNAL_ERROR',
            message: 'Không đọc được danh sách terminal.',
            requestId: 'req-mock',
          },
        });
      }
      return json(200, { data: { sessions: this.terminals } });
    }
    return super.handle(route);
  }

  /** Requests the panel's tabs make (executions, workspaces, workflow runs, terminals). */
  panelRequests() {
    return this.requests.filter((request) =>
      /^\/(executions|workspaces|workflow-runs|workflows|terminals)(\/|$)/.test(request.path),
    );
  }

  /** A workspace run in progress: members `running`/`starting`/`pending` in the given order. */
  seedWorkspaceRun(
    workspaceId: string,
    runId: string,
    members: Array<[ServiceKey, WorkspaceRunMemberDto['state']]>,
    patch: Partial<WorkspaceRunDto> = {},
  ): WorkspaceRunDto {
    const run: WorkspaceRunDto = {
      id: runId,
      workspaceId,
      operation: 'start',
      status: 'in_progress',
      startedAt: Date.now() - 5000,
      finishedAt: null,
      members: members.map(([key, state], layer) => ({
        memberId: `m-${key}`,
        projectId: `p-${key === 'db' ? 'db' : key}`,
        projectName: memberLabels[key].split(' · ')[0] as string,
        actionId: `a-${key}-run`,
        actionName: 'Run',
        layer,
        state,
        executionId: null,
        blockedBy: [],
        reason: null,
        updatedAt: Date.now(),
      })),
      ...patch,
    };
    this.workspace(workspaceId).runs.unshift(run);
    return run;
  }
}

export const ciDefinition: WorkflowDefinitionDto = {
  nodes: [
    { id: 'build', name: 'Build', type: 'action', actionId: 'a-api-build' },
    {
      id: 'test',
      name: 'Test',
      type: 'script',
      script: { executable: 'node', args: ['test.js'] },
      condition: 'success',
    },
    {
      id: 'notify',
      type: 'script',
      script: { executable: 'echo', args: ['failed'] },
      condition: 'failure',
    },
  ],
  edges: [
    { from: 'build', to: 'test' },
    { from: 'build', to: 'notify' },
  ],
} as WorkflowDefinitionDto;
