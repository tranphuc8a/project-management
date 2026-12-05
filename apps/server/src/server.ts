import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  NOTIFICATION_CREATED_EVENT,
  NOTIFICATIONS_CHANGED_EVENT,
  NOTIFICATIONS_TOPIC,
  TERMINALS_CHANGED_EVENT,
  TERMINALS_TOPIC,
  WORKFLOW_NODE_STATE_EVENT,
  WORKFLOW_RUN_STATE_EVENT,
  WORKFLOWS_CHANGED_EVENT,
  WORKFLOWS_TOPIC,
  WORKSPACE_MEMBER_LIVE_EVENT,
  WORKSPACE_NODE_STATE_EVENT,
  WORKSPACE_RUN_EVENT,
  WORKSPACE_RUN_STATE_EVENT,
  WORKSPACES_CHANGED_EVENT,
  WORKSPACES_TOPIC,
  workflowRunTopic,
  workspaceTopic,
  type NotificationCreatedEventData,
  type NotificationsChangedEventData,
  type TerminalsChangedEventData,
  type WorkflowNodeStateEventData,
  type WorkflowRunStateEventData,
  type WorkflowsChangedEventData,
  type WorkspaceMemberLiveEventData,
  type WorkspaceNodeStateEventData,
  type WorkspaceRunEventData,
  type WorkspaceRunStateEventData,
  type WorkspacesChangedEventData,
} from '@dwp/contracts';
import {
  createProjectsRuntime,
  type ExecutionEvent,
  type NotificationEvent,
  type ProjectsRuntime,
  type TerminalServiceEvent,
  type WorkflowEvent,
  type WorkspaceDeltaEvent,
  type WorkspaceEvent,
} from '@dwp/modules';
import { RealtimeHub } from './realtime/hub';
import { registerRealtimeRoutes } from './realtime/routes';
import { loadServerConfig, type ServerConfig } from './config';
import { registerSessionRoutes } from './auth/session';
import { sendApiError } from './http/errors';
import { toExecutionDto, toOutputEntryDto } from './http/execution-dto';
import { toNodeRunDto, toWorkflowRunDto } from './http/workflow-dto';
import {
  toMemberLiveDto,
  toRunDto as toWorkspaceRunDto,
  toRunHeaderDto,
  toRunMemberDto,
} from './http/workspace-dto';
import { registerHealthRoutes } from './routes/health';
import { registerAnalyticsRoutes } from './routes/analytics';
import { registerConfigBackupRoutes } from './routes/config-backup';
import { registerFileRoutes } from './routes/files';
import { registerNotificationRoutes } from './routes/notifications';
import { registerProfileRoutes } from './routes/profiles';
import { registerProjectRoutes } from './routes/projects';
import { registerProjectDetectionRoutes } from './routes/detect';
import { registerActionRoutes } from './routes/actions';
import { registerExecutionRoutes } from './routes/executions';
import { registerEnvProfileRoutes } from './routes/env-profiles';
import { registerGitRoutes } from './routes/git';
import { registerGitAdvancedRoutes } from './routes/git-advanced';
import { registerRepoRoutes } from './routes/repos';
import { registerPortRoutes } from './routes/ports';
import { registerProcessRoutes } from './routes/processes';
import { registerWorkflowRoutes } from './routes/workflows';
import { registerTerminalRoutes } from './routes/terminals';
import { registerWorkspaceRoutes } from './routes/workspaces';
import { registerLocalSecurity } from './plugins/security';

/** Bytes one WebSocket message may carry (larger ones close the socket with 1009). */
const TERMINAL_SOCKET_MAX_PAYLOAD = 512 * 1024;

function hasValidationError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'validation' in error &&
    error.validation !== undefined
  );
}

function getErrorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}

function getErrorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined;
}

declare module 'fastify' {
  interface FastifyInstance {
    bootId: string;
    realtimeHub: RealtimeHub;
    projectsRuntime: ProjectsRuntime;
  }
}

export async function buildServer(overrides: Partial<ServerConfig> = {}): Promise<FastifyInstance> {
  const config = { ...loadServerConfig(), ...overrides };
  const server = Fastify({
    logger: { level: process.env.DWP_LOG_LEVEL ?? 'info' },
    genReqId: () => randomUUID(),
  });
  const realtimeHub = new RealtimeHub();
  const publishExecutionEvent = (event: ExecutionEvent): void => {
    try {
      if (event.type === 'state') {
        const execution = toExecutionDto(event.execution);
        realtimeHub.publish(`execution:${execution.id}`, 'execution.state', { execution });
        realtimeHub.publish('executions', 'executions.changed', {
          id: execution.id,
          projectId: execution.projectId,
          state: execution.state,
        });
      } else {
        realtimeHub.publish(`execution:${event.executionId}`, 'execution.output', {
          executionId: event.executionId,
          entries: event.entries.map(toOutputEntryDto),
        });
      }
    } catch (error) {
      // A failing realtime listener must never break execution bookkeeping.
      server.log.warn({ errorName: getErrorName(error) }, 'Publishing an execution event failed.');
    }
  };
  /** A failing realtime listener must never break workspace/workflow orchestration. */
  const safely = (what: string, publish: () => void): void => {
    try {
      publish();
    } catch (error) {
      server.log.warn({ errorName: getErrorName(error) }, `Publishing a ${what} event failed.`);
    }
  };
  /**
   * The aggregated `workspace.run` snapshot goes out at most 4 times a second per workspace: the
   * first change at once, later ones once per interval (the latest wins), and a new run or a
   * change of status (including its end) immediately. Fine-grained changes use the delta events.
   */
  const RUN_SNAPSHOT_INTERVAL_MS = 250;
  const runSnapshots = new Map<
    string,
    {
      lastAt: number;
      runId: string;
      status: string;
      pending: WorkspaceEvent['run'] | null;
      timer: ReturnType<typeof setTimeout> | undefined;
    }
  >();
  const sendRunSnapshot = (source: WorkspaceEvent['run']): void =>
    safely('workspace', () => {
      const run = toWorkspaceRunDto(source);
      const snapshot: WorkspaceRunEventData = { run };
      realtimeHub.publish(workspaceTopic(run.workspaceId), WORKSPACE_RUN_EVENT, snapshot);
      const changed: WorkspacesChangedEventData = {
        id: run.workspaceId,
        change: 'run',
        runId: run.id,
        operation: run.operation,
        status: run.status,
      };
      realtimeHub.publish(WORKSPACES_TOPIC, WORKSPACES_CHANGED_EVENT, changed);
    });
  const publishWorkspaceEvent = (event: WorkspaceEvent): void => {
    const run = event.run;
    const now = Date.now();
    let state = runSnapshots.get(run.workspaceId);
    if (!state) {
      state = { lastAt: 0, runId: '', status: '', pending: null, timer: undefined };
      runSnapshots.set(run.workspaceId, state);
    }
    const urgent =
      run.id !== state.runId ||
      run.status !== state.status ||
      now - state.lastAt >= RUN_SNAPSHOT_INTERVAL_MS;
    if (urgent) {
      if (state.timer) clearTimeout(state.timer);
      state.timer = undefined;
      state.pending = null;
      state.lastAt = now;
      state.runId = run.id;
      state.status = run.status;
      sendRunSnapshot(run);
      return;
    }
    state.pending = run;
    state.timer ??= setTimeout(
      () => {
        const current = state;
        current.timer = undefined;
        const pending = current.pending;
        current.pending = null;
        current.lastAt = Date.now();
        if (pending) sendRunSnapshot(pending);
      },
      RUN_SNAPSHOT_INTERVAL_MS - (now - state.lastAt),
    );
  };
  const publishWorkspaceDelta = (event: WorkspaceDeltaEvent): void =>
    safely('workspace', () => {
      if (event.type === 'node') {
        const data: WorkspaceNodeStateEventData = {
          runId: event.runId,
          node: toRunMemberDto(event.node),
        };
        realtimeHub.publish(workspaceTopic(event.workspaceId), WORKSPACE_NODE_STATE_EVENT, data);
      } else if (event.type === 'run-state') {
        const data: WorkspaceRunStateEventData = { run: toRunHeaderDto(event.run) };
        realtimeHub.publish(workspaceTopic(event.run.workspaceId), WORKSPACE_RUN_STATE_EVENT, data);
      } else {
        const data: WorkspaceMemberLiveEventData = {
          members: event.members.map(toMemberLiveDto),
        };
        realtimeHub.publish(workspaceTopic(event.workspaceId), WORKSPACE_MEMBER_LIVE_EVENT, data);
      }
    });
  const publishWorkflowEvent = (event: WorkflowEvent): void =>
    safely('workflow', () => {
      if (event.type === 'run') {
        const run = toWorkflowRunDto(event.run);
        const data: WorkflowRunStateEventData = { run };
        realtimeHub.publish(workflowRunTopic(run.id), WORKFLOW_RUN_STATE_EVENT, data);
        const changed: WorkflowsChangedEventData = {
          id: run.workflowId,
          runId: run.id,
          state: run.state,
        };
        realtimeHub.publish(WORKFLOWS_TOPIC, WORKFLOWS_CHANGED_EVENT, changed);
      } else {
        const data: WorkflowNodeStateEventData = {
          runId: event.runId,
          node: toNodeRunDto(event.node),
        };
        realtimeHub.publish(workflowRunTopic(event.runId), WORKFLOW_NODE_STATE_EVENT, data);
      }
    });
  const publishNotificationEvent = (event: NotificationEvent): void =>
    safely('notification', () => {
      if (event.type === 'created') {
        const data: NotificationCreatedEventData = {
          notification: event.notification,
          unread: event.unread,
        };
        realtimeHub.publish(NOTIFICATIONS_TOPIC, NOTIFICATION_CREATED_EVENT, data);
      } else {
        const data: NotificationsChangedEventData = { unread: event.unread, ids: event.ids };
        realtimeHub.publish(NOTIFICATIONS_TOPIC, NOTIFICATIONS_CHANGED_EVENT, data);
      }
    });
  /**
   * Terminal output and per-session state reach clients through the WebSocket channel of each
   * socket (`realtime/terminal-socket.ts`), which follows the session's own scrollback: output is
   * high-rate and must not fill the hub's retained events. The hub only carries the low-rate
   * "the list changed" hint on topic `terminals`.
   */
  const publishTerminalEvent = (event: TerminalServiceEvent): void =>
    safely('terminal', () => {
      if (event.type !== 'state') return;
      const data: TerminalsChangedEventData = {
        id: event.session.id,
        projectId: event.session.projectId,
        state: event.session.state,
      };
      realtimeHub.publish(TERMINALS_TOPIC, TERMINALS_CHANGED_EVENT, data);
    });
  const projectsRuntime = createProjectsRuntime(join(config.dataDirectory, 'app.db'), {
    logDirectory: join(config.dataDirectory, 'logs'),
    maxConcurrentExecutions: config.maxConcurrentExecutions,
    ttyEnabled: config.execTty !== false,
    publish: publishExecutionEvent,
    publishWorkspace: publishWorkspaceEvent,
    publishWorkspaceDelta,
    publishWorkflow: publishWorkflowEvent,
    publishNotification: publishNotificationEvent,
    publishTerminal: publishTerminalEvent,
    ...(config.maxTerminalSessions === undefined
      ? {}
      : { maxTerminalSessions: config.maxTerminalSessions }),
    monitoring: {
      onError: (error) =>
        server.log.warn({ errorName: getErrorName(error) }, 'Metric sampling failed.'),
    },
  });

  // Classify processes left by an earlier backend (orphan / lost) before any request is served.
  // A platform without process inspection must not stop the rest of the portal from starting.
  try {
    await projectsRuntime.reconcile();
  } catch (error) {
    server.log.warn({ errorName: getErrorName(error) }, 'Process reconciliation was skipped.');
  }

  await server.register(cookie);
  // Largest legitimate message is a 64 KiB terminal input whose JSON escaping can grow it ~6x.
  await server.register(websocket, { options: { maxPayload: TERMINAL_SOCKET_MAX_PAYLOAD } });
  server.decorate('bootId', randomUUID());
  server.decorate('realtimeHub', realtimeHub);
  server.decorate('projectsRuntime', projectsRuntime);
  if (config.metricsIntervalMs > 0) projectsRuntime.monitoring.start(config.metricsIntervalMs);
  server.addHook('onClose', async () => {
    // The sampler reads executions and processes and writes to the database: stop it first.
    projectsRuntime.monitoring.stop();
    await projectsRuntime.monitoring.whenIdle();
    for (const state of runSnapshots.values()) if (state.timer) clearTimeout(state.timer);
    runSnapshots.clear();
    // Orchestrators first: they cancel their runs through the executions they started.
    // Terminals hold shells and pseudo-terminals (and the sessions' rows stay `running`, so the
    // next backend reports them as lost): stop them before the database goes away.
    await projectsRuntime.terminals.close();
    await projectsRuntime.repos.close();
    await projectsRuntime.workspaces.close();
    await projectsRuntime.workflows.close();
    // Stop running processes and flush logs before the database they report to goes away.
    await projectsRuntime.executions.close();
    projectsRuntime.database.close();
  });

  registerLocalSecurity(server, config);
  registerHealthRoutes(server, config);
  registerProjectRoutes(server);
  registerProjectDetectionRoutes(server);
  registerActionRoutes(server);
  registerExecutionRoutes(server);
  registerProcessRoutes(server);
  registerPortRoutes(server);
  registerEnvProfileRoutes(server);
  registerGitRoutes(server);
  registerGitAdvancedRoutes(server);
  registerRepoRoutes(server);
  registerWorkspaceRoutes(server);
  registerWorkflowRoutes(server);
  registerAnalyticsRoutes(server);
  registerNotificationRoutes(server);
  registerFileRoutes(server);
  registerTerminalRoutes(server);
  registerConfigBackupRoutes(server);
  registerProfileRoutes(server);
  await registerSessionRoutes(server);
  registerRealtimeRoutes(server);

  server.setNotFoundHandler((request, reply) =>
    sendApiError(reply, request, 404, 'NOT_FOUND', 'The requested resource was not found.'),
  );
  server.setErrorHandler((error, request, reply) => {
    const validationError = hasValidationError(error);
    request.log.error({ errorName: getErrorName(error), requestId: request.id }, 'Request failed.');
    if (getErrorCode(error) === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return sendApiError(
        reply,
        request,
        413,
        'VALIDATION_FAILED',
        'The request body is larger than this route accepts.',
        { errorCode: 'PAYLOAD_TOO_LARGE' },
      );
    }
    const statusCode = validationError ? 400 : 500;
    const code = validationError ? 'VALIDATION_FAILED' : 'INTERNAL_ERROR';
    const message = validationError ? 'Request validation failed.' : 'An internal error occurred.';
    return sendApiError(reply, request, statusCode, code, message);
  });

  return server;
}
