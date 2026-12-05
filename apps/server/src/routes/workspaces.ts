import {
  AddWorkspaceMemberSchema,
  CancelWorkspaceRunRequestSchema,
  CreateWorkspaceSchema,
  ImportWorkspaceRequestSchema,
  ReplaceWorkspaceGraphSchema,
  RetryWorkspaceRunRequestSchema,
  RunWorkspaceMemberRequestSchema,
  StartWorkspaceRequestSchema,
  StopWorkspaceMemberRequestSchema,
  StopWorkspaceRequestSchema,
  UpdateWorkspaceDependencySchema,
  UpdateWorkspaceMemberSchema,
  UpdateWorkspaceSchema,
  ValidateWorkspaceGraphSchema,
  WorkspacePlanRequestSchema,
  WorkspaceDependencySchema,
  WorkspaceNodeActionRequestSchema,
  WorkspaceRunListQuerySchema,
  WORKSPACE_ERROR_API_CODE,
  WORKSPACES_CHANGED_EVENT,
  WORKSPACES_TOPIC,
  type WorkspacesChangedEventData,
} from '@dwp/contracts';
import { WorkspaceRunNotFoundError } from '@dwp/modules';
import type {
  CreateWorkspaceInput,
  ReplaceWorkspaceGraphInput,
  UpdateWorkspaceInput,
  UpdateWorkspaceMemberInput,
  WorkspaceMemberInput,
} from '@dwp/storage';
import { WorkspaceMemberNotFoundError, WorkspaceNotFoundError } from '@dwp/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendApiError } from '../http/errors';
import { parseRequest } from '../http/validation';
import {
  toDependencyDto,
  toDetailDto,
  toGraphDto,
  toGraphValidationDto,
  toMemberDto,
  toNodeDetailDto,
  toReadinessDto,
  toRunDto,
  toRunMemberDto,
  toStatusDto,
  toWorkspaceDto,
} from '../http/workspace-dto';
import { sendWorkspaceOperationError } from '../http/workspace-errors';

const IdParamsSchema = z.object({ id: z.string().min(1).max(200) });
const MemberParamsSchema = IdParamsSchema.extend({ memberId: z.string().min(1).max(200) });
const RunParamsSchema = IdParamsSchema.extend({ runId: z.string().min(1).max(200) });
const RunMemberParamsSchema = RunParamsSchema.extend({ memberId: z.string().min(1).max(200) });
const DependencyParamsSchema = IdParamsSchema.extend({
  memberId: z.string().min(1).max(200),
  dependsOnMemberId: z.string().min(1).max(200),
});

/** Drops `undefined` members so zod output satisfies `exactOptionalPropertyTypes`. */
function defined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, member]) => member !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}

export function registerWorkspaceRoutes(server: FastifyInstance): void {
  const { workspaces, environmentsRepository } = server.projectsRuntime;

  const changed = (data: WorkspacesChangedEventData): void => {
    try {
      server.realtimeHub.publish(WORKSPACES_TOPIC, WORKSPACES_CHANGED_EVENT, data);
    } catch (error) {
      server.log.warn(
        { errorName: error instanceof Error ? error.name : 'UnknownError' },
        'Publishing a workspace change failed.',
      );
    }
  };

  /** Runs `work`; a workspace-domain error becomes its API error and `ok` is false. */
  function guard<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    work: () => T,
  ): { ok: true; value: T } | { ok: false } {
    try {
      return { ok: true, value: work() };
    } catch (error) {
      if (sendWorkspaceOperationError(reply, request, error)) return { ok: false };
      throw error;
    }
  }

  /** An unknown shared profile would otherwise surface as a database constraint failure. */
  function sharedProfileExists(
    request: FastifyRequest,
    reply: FastifyReply,
    profileId: string | null | undefined,
  ): boolean {
    if (profileId === undefined || profileId === null) return true;
    if (environmentsRepository.getProfile(profileId)) return true;
    sendApiError(
      reply,
      request,
      422,
      WORKSPACE_ERROR_API_CODE.WORKSPACE_REFERENCE_INVALID,
      `Environment profile not found: ${profileId}`,
      { errorCode: 'WORKSPACE_REFERENCE_INVALID', sharedEnvProfileId: profileId },
    );
    return false;
  }

  /** The member must belong to the workspace named in the URL. */
  function requireMember(workspaceId: string, memberId: string): void {
    const detail = workspaces.getDetail(workspaceId);
    if (!detail) throw new WorkspaceNotFoundError(workspaceId);
    if (!detail.members.some((member) => member.id === memberId)) {
      throw new WorkspaceMemberNotFoundError(memberId);
    }
  }

  // --- workspaces (fixed segments are registered before `/:id`) -------------------------------

  server.get('/api/v1/workspaces', async (_request, reply) =>
    reply.send({ data: workspaces.listWorkspaces().map(toWorkspaceDto) }),
  );

  server.post('/api/v1/workspaces', async (request, reply) => {
    const body = parseRequest(CreateWorkspaceSchema, request.body, reply, request);
    if (!body) return reply;
    if (!sharedProfileExists(request, reply, body.sharedEnvProfileId)) return reply;
    const result = guard(request, reply, () =>
      workspaces.createWorkspace(defined(body) as CreateWorkspaceInput),
    );
    if (!result.ok) return reply;
    changed({ id: result.value.id, change: 'created' });
    return reply.code(201).send({ data: toWorkspaceDto(result.value) });
  });

  // Import makes a NEW workspace from a file (never overwrites); `check` only reports.
  server.post('/api/v1/workspaces/import', async (request, reply) => {
    const body = parseRequest(ImportWorkspaceRequestSchema, request.body, reply, request);
    if (!body) return reply;
    const input = defined(body);
    if (body.mode === 'check') {
      const result = guard(request, reply, () => workspaces.checkImport(input));
      if (!result.ok) return reply;
      return reply.send({ data: result.value.report });
    }
    const result = guard(request, reply, () => workspaces.importWorkspace(input));
    if (!result.ok) return reply;
    if (!result.value.created) {
      return sendApiError(
        reply,
        request,
        422,
        WORKSPACE_ERROR_API_CODE.WORKSPACE_GRAPH_INVALID,
        'The file cannot be imported as it is: settle the reported problems first.',
        {
          errorCode: 'WORKSPACE_GRAPH_INVALID',
          reason: 'import_blocked',
          report: result.value.report,
        },
      );
    }
    changed({ id: result.value.created.workspace.id, change: 'created' });
    return reply
      .code(201)
      .send({
        data: { workspace: toDetailDto(result.value.created), report: result.value.report },
      });
  });

  server.get('/api/v1/workspaces/:id/export', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => workspaces.exportWorkspace(params.id));
    if (!result.ok) return reply;
    return reply.send({ data: result.value });
  });

  // Dry-run: what a start/stop would do. Nothing is started or written.
  server.post('/api/v1/workspaces/:id/plan', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(WorkspacePlanRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () => workspaces.plan(params.id, defined(body)));
    if (!result.ok) return reply;
    return reply.send({ data: result.value });
  });

  server.get('/api/v1/workspaces/:id', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => {
      const detail = workspaces.getDetail(params.id);
      if (!detail) throw new WorkspaceNotFoundError(params.id);
      return detail;
    });
    if (!result.ok) return reply;
    return reply.send({ data: toDetailDto(result.value) });
  });

  server.patch('/api/v1/workspaces/:id', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(UpdateWorkspaceSchema, request.body, reply, request);
    if (!body) return reply;
    if (!sharedProfileExists(request, reply, body.sharedEnvProfileId)) return reply;
    const result = guard(request, reply, () =>
      workspaces.updateWorkspace(params.id, defined(body) as UpdateWorkspaceInput),
    );
    if (!result.ok) return reply;
    changed({ id: params.id, change: 'updated' });
    return reply.send({ data: toWorkspaceDto(result.value) });
  });

  server.delete('/api/v1/workspaces/:id', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => {
      if (!workspaces.deleteWorkspace(params.id)) throw new WorkspaceNotFoundError(params.id);
    });
    if (!result.ok) return reply;
    changed({ id: params.id, change: 'deleted' });
    return reply.code(204).send();
  });

  // --- graph, members, dependencies -----------------------------------------------------------

  server.put('/api/v1/workspaces/:id/graph', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(ReplaceWorkspaceGraphSchema, request.body, reply, request);
    if (!body) return reply;
    const input: ReplaceWorkspaceGraphInput = {
      members: body.members.map((member) => defined(member) as WorkspaceMemberInput),
      dependencies: body.dependencies.map((edge) => defined(edge)),
      ...(body.settings ? { settings: defined(body.settings) } : {}),
      ...(body.baseRevision === undefined ? {} : { baseRevision: body.baseRevision }),
    };
    const result = guard(request, reply, () => workspaces.replaceGraph(params.id, input));
    if (!result.ok) return reply;
    changed({ id: params.id, change: 'graph' });
    return reply.send({ data: toDetailDto(result.value) });
  });

  server.post('/api/v1/workspaces/:id/graph/validate', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(ValidateWorkspaceGraphSchema, request.body, reply, request);
    if (!body) return reply;
    const input: ReplaceWorkspaceGraphInput = {
      members: body.members.map((member) => defined(member) as WorkspaceMemberInput),
      dependencies: body.dependencies.map((edge) => defined(edge)),
    };
    const result = guard(request, reply, () => workspaces.validateGraph(params.id, input));
    if (!result.ok) return reply;
    return reply.send({ data: toGraphValidationDto(result.value) });
  });

  server.get('/api/v1/workspaces/:id/graph', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => workspaces.graph(params.id));
    if (!result.ok) return reply;
    return reply.send({ data: toGraphDto(result.value) });
  });

  server.post('/api/v1/workspaces/:id/members', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(AddWorkspaceMemberSchema, request.body, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () =>
      workspaces.addMember(params.id, defined(body) as WorkspaceMemberInput),
    );
    if (!result.ok) return reply;
    changed({ id: params.id, change: 'graph' });
    return reply.code(201).send({ data: toMemberDto(result.value) });
  });

  server.patch('/api/v1/workspaces/:id/members/:memberId', async (request, reply) => {
    const params = parseRequest(MemberParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(UpdateWorkspaceMemberSchema, request.body, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () => {
      requireMember(params.id, params.memberId);
      return workspaces.updateMember(params.memberId, defined(body) as UpdateWorkspaceMemberInput);
    });
    if (!result.ok) return reply;
    changed({ id: params.id, change: 'graph' });
    return reply.send({ data: toMemberDto(result.value) });
  });

  server.delete('/api/v1/workspaces/:id/members/:memberId', async (request, reply) => {
    const params = parseRequest(MemberParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => {
      requireMember(params.id, params.memberId);
      workspaces.removeMember(params.memberId);
    });
    if (!result.ok) return reply;
    changed({ id: params.id, change: 'graph' });
    return reply.code(204).send();
  });

  server.post('/api/v1/workspaces/:id/dependencies', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(WorkspaceDependencySchema, request.body, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () =>
      workspaces.addDependency(params.id, body.memberId, body.dependsOnMemberId, body.condition),
    );
    if (!result.ok) return reply;
    changed({ id: params.id, change: 'graph' });
    return reply.code(201).send({ data: toDependencyDto(result.value) });
  });

  server.patch(
    '/api/v1/workspaces/:id/dependencies/:memberId/:dependsOnMemberId',
    async (request, reply) => {
      const params = parseRequest(DependencyParamsSchema, request.params, reply, request);
      if (!params) return reply;
      const body = parseRequest(UpdateWorkspaceDependencySchema, request.body, reply, request);
      if (!body) return reply;
      const result = guard(request, reply, () =>
        workspaces.setDependencyCondition(
          params.id,
          params.memberId,
          params.dependsOnMemberId,
          body.condition,
        ),
      );
      if (!result.ok) return reply;
      if (!result.value) {
        return sendApiError(
          reply,
          request,
          404,
          'NOT_FOUND',
          'The dependency was not found in this workspace.',
        );
      }
      changed({ id: params.id, change: 'graph' });
      return reply.send({ data: toDependencyDto(result.value) });
    },
  );

  server.delete(
    '/api/v1/workspaces/:id/dependencies/:memberId/:dependsOnMemberId',
    async (request, reply) => {
      const params = parseRequest(DependencyParamsSchema, request.params, reply, request);
      if (!params) return reply;
      const result = guard(request, reply, () => {
        if (!workspaces.getWorkspace(params.id)) throw new WorkspaceNotFoundError(params.id);
        return workspaces.removeDependency(params.id, params.memberId, params.dependsOnMemberId);
      });
      if (!result.ok) return reply;
      if (!result.value) {
        return sendApiError(
          reply,
          request,
          404,
          'NOT_FOUND',
          'The dependency was not found in this workspace.',
        );
      }
      changed({ id: params.id, change: 'graph' });
      return reply.code(204).send();
    },
  );

  // --- readiness, status ----------------------------------------------------------------------

  server.get('/api/v1/workspaces/:id/readiness', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => workspaces.readiness(params.id));
    if (!result.ok) return reply;
    return reply.send({ data: toReadinessDto(result.value) });
  });

  server.get('/api/v1/workspaces/:id/status', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => workspaces.status(params.id));
    if (!result.ok) return reply;
    return reply.send({ data: toStatusDto(result.value) });
  });

  // --- runs: start/stop answer at once (202); progress follows over realtime ------------------

  server.post('/api/v1/workspaces/:id/start', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(StartWorkspaceRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () => workspaces.start(params.id, defined(body)));
    if (!result.ok) return reply;
    return reply.code(202).send({ data: toRunDto(result.value) });
  });

  server.post('/api/v1/workspaces/:id/stop', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(StopWorkspaceRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () => workspaces.stop(params.id, defined(body)));
    if (!result.ok) return reply;
    return reply.code(202).send({ data: toRunDto(result.value) });
  });

  server.get('/api/v1/workspaces/:id/runs', async (request, reply) => {
    const params = parseRequest(IdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const query = parseRequest(WorkspaceRunListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    const result = guard(request, reply, () => {
      if (!workspaces.getWorkspace(params.id)) throw new WorkspaceNotFoundError(params.id);
      return workspaces.listRuns(params.id, defined(query));
    });
    if (!result.ok) return reply;
    return reply.send({ data: result.value.map(toRunDto) });
  });

  /** The run must belong to the workspace named in the URL (another one's is "not found"). */
  function requireRun(workspaceId: string, runId: string): void {
    if (!workspaces.getWorkspace(workspaceId)) throw new WorkspaceNotFoundError(workspaceId);
    if (workspaces.getRun(runId).workspaceId !== workspaceId) {
      throw new WorkspaceRunNotFoundError(runId);
    }
  }

  server.get('/api/v1/workspaces/:id/runs/:runId', async (request, reply) => {
    const params = parseRequest(RunParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => {
      requireRun(params.id, params.runId);
      return workspaces.getRun(params.runId);
    });
    if (!result.ok) return reply;
    return reply.send({ data: toRunDto(result.value) });
  });

  server.post('/api/v1/workspaces/:id/runs/:runId/cancel', async (request, reply) => {
    const params = parseRequest(RunParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(CancelWorkspaceRunRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    try {
      requireRun(params.id, params.runId);
      const run = await workspaces.cancelRun(params.runId, defined(body));
      return reply.send({ data: toRunDto(run) });
    } catch (error) {
      if (sendWorkspaceOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.post('/api/v1/workspaces/:id/runs/:runId/retry', async (request, reply) => {
    const params = parseRequest(RunParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(RetryWorkspaceRunRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () => {
      requireRun(params.id, params.runId);
      return workspaces.retryRun(params.runId, defined(body));
    });
    if (!result.ok) return reply;
    return reply.code(202).send({ data: toRunDto(result.value) });
  });

  server.get('/api/v1/workspaces/:id/runs/:runId/nodes/:memberId', async (request, reply) => {
    const params = parseRequest(RunMemberParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => {
      requireRun(params.id, params.runId);
      return workspaces.getNode(params.runId, params.memberId);
    });
    if (!result.ok) return reply;
    return reply.send({ data: toNodeDetailDto(result.value) });
  });

  server.post(
    '/api/v1/workspaces/:id/runs/:runId/nodes/:memberId/actions',
    async (request, reply) => {
      const params = parseRequest(RunMemberParamsSchema, request.params, reply, request);
      if (!params) return reply;
      const body = parseRequest(WorkspaceNodeActionRequestSchema, request.body, reply, request);
      if (!body) return reply;
      const result = guard(request, reply, () => {
        requireRun(params.id, params.runId);
        return workspaces.nodeAction(params.runId, params.memberId, body.action, body.reason);
      });
      if (!result.ok) return reply;
      return reply.send({ data: toRunMemberDto(result.value) });
    },
  );

  // --- one member: run it (alone or with its neighbours), stop it ------------------------------

  server.post('/api/v1/workspaces/:id/members/:memberId/run', async (request, reply) => {
    const params = parseRequest(MemberParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(RunWorkspaceMemberRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () => {
      requireMember(params.id, params.memberId);
      return workspaces.runMember(params.id, params.memberId, defined(body));
    });
    if (!result.ok) return reply;
    const { run, adHoc } = result.value;
    return reply
      .code(202)
      .send({ data: { run: run ? toRunDto(run) : null, adHoc: adHoc ? { ...adHoc } : null } });
  });

  server.post('/api/v1/workspaces/:id/members/:memberId/stop', async (request, reply) => {
    const params = parseRequest(MemberParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(StopWorkspaceMemberRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () => {
      requireMember(params.id, params.memberId);
      return workspaces.stopMember(params.id, params.memberId, defined(body));
    });
    if (!result.ok) return reply;
    return reply.code(202).send({ data: toRunDto(result.value) });
  });
}
