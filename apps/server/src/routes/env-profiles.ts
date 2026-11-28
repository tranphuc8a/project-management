import {
  CreateEnvProfileSchema,
  EnvActionPreviewBodySchema,
  EnvActionPreviewQuerySchema,
  EnvExportQuerySchema,
  EnvHistoryQuerySchema,
  EnvProfileIdParamSchema,
  EnvScopedParamSchema,
  EnvSecretAuditQuerySchema,
  EnvVariableParamSchema,
  ImportEnvProfileSchema,
  ReplaceEnvVariablesSchema,
  RevealSecretConfirmSchema,
  SelectActionEnvProfileSchema,
  SetEnvVariableBodySchema,
  UpdateEnvProfileSchema,
  type EnvProfileDetailDto,
  type EnvProfileDto,
  type EnvVariableDto,
} from '@dwp/contracts';
import type { EnvProfileDetail } from '@dwp/modules';
import type {
  CreateEnvProfileInput,
  EnvProfileRecord,
  EnvVariableInput,
  EnvVariableRecord,
  UpdateEnvProfileInput,
} from '@dwp/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendEnvironmentOperationError, sendSecretConfirmationRequired } from '../http/env-errors';
import { sendApiError } from '../http/errors';
import { parseRequest } from '../http/validation';

const ActionIdParamsSchema = z.object({ actionId: z.string().min(1) });
const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) });
const RevealParamsSchema = EnvVariableParamSchema;

/** Drops `undefined` members so zod output satisfies `exactOptionalPropertyTypes`. */
function defined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, member]) => member !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}

function toProfileDto(record: EnvProfileRecord): EnvProfileDto {
  return {
    id: record.id,
    name: record.name,
    kind: record.kind,
    parentId: record.parentId,
    scope: record.scope,
    scopeId: record.scopeId,
    description: record.description,
    envFiles: [...record.envFiles],
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/** `value` is already null for secrets in the storage read model; it is forced here as well. */
function toVariableDto(record: EnvVariableRecord): EnvVariableDto {
  return {
    key: record.key,
    value: record.secret ? null : record.value,
    secret: record.secret,
    required: record.required,
    hasValue: record.hasValue,
    updatedAt: record.updatedAt,
  };
}

function toDetailDto(detail: EnvProfileDetail): EnvProfileDetailDto {
  return {
    ...toProfileDto(detail.profile),
    variables: detail.variables.map(toVariableDto),
    chain: detail.chain,
  };
}

function noStore(reply: FastifyReply): FastifyReply {
  return reply.header('cache-control', 'no-store').header('pragma', 'no-cache');
}

export function registerEnvProfileRoutes(server: FastifyInstance): void {
  const { environments, repository } = server.projectsRuntime;

  function guard<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    work: () => T,
  ): { ok: true; value: T } | { ok: false } {
    try {
      return { ok: true, value: work() };
    } catch (error) {
      if (sendEnvironmentOperationError(reply, request, error)) return { ok: false };
      throw error;
    }
  }

  const missing = (
    reply: FastifyReply,
    request: FastifyRequest,
    what: 'action' | 'project',
  ): FastifyReply => sendApiError(reply, request, 404, 'NOT_FOUND', `The ${what} was not found.`);

  // --- profiles (fixed segments first) --------------------------------------------------------

  server.get('/api/v1/env-profiles', async (_request, reply) =>
    reply.send({ data: environments.listProfiles().map(toProfileDto) }),
  );

  server.post('/api/v1/env-profiles', async (request, reply) => {
    const body = parseRequest(CreateEnvProfileSchema, request.body, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () =>
      environments.createProfile(defined(body) as CreateEnvProfileInput),
    );
    if (!result.ok) return reply;
    return reply.code(201).send({ data: toProfileDto(result.value) });
  });

  server.get('/api/v1/env-profiles/secret-audit', async (request, reply) => {
    const query = parseRequest(EnvSecretAuditQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return reply.send({ data: environments.auditLog(query.profileId, query.limit) });
  });

  server.post('/api/v1/env-profiles/import', async (request, reply) => {
    const body = parseRequest(ImportEnvProfileSchema, request.body, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () =>
      environments.importProfile(body.data, { onConflict: body.onConflict }),
    );
    if (!result.ok) return reply;
    return reply.code(201).send({ data: toProfileDto(result.value) });
  });

  server.get('/api/v1/env-profiles/:profileId', async (request, reply) => {
    const params = parseRequest(EnvProfileIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => environments.getProfile(params.profileId));
    if (!result.ok) return reply;
    return reply.send({ data: toDetailDto(result.value) });
  });

  server.patch('/api/v1/env-profiles/:profileId', async (request, reply) => {
    const params = parseRequest(EnvProfileIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(UpdateEnvProfileSchema, request.body, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () =>
      environments.updateProfile(params.profileId, defined(body) as UpdateEnvProfileInput),
    );
    if (!result.ok) return reply;
    return reply.send({ data: toProfileDto(result.value) });
  });

  server.delete('/api/v1/env-profiles/:profileId', async (request, reply) => {
    const params = parseRequest(EnvProfileIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () => environments.deleteProfile(params.profileId));
    if (!result.ok) return reply;
    if (!result.value) {
      return sendApiError(
        reply,
        request,
        404,
        'NOT_FOUND',
        'The environment profile was not found.',
        {
          errorCode: 'ENV_PROFILE_NOT_FOUND',
        },
      );
    }
    return reply.code(204).send();
  });

  // --- variables ------------------------------------------------------------------------------

  server.put('/api/v1/env-profiles/:profileId/variables', async (request, reply) => {
    const params = parseRequest(EnvProfileIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(ReplaceEnvVariablesSchema, request.body, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () =>
      environments.replaceVariables(
        params.profileId,
        body.variables.map((variable) => defined(variable) as EnvVariableInput),
      ),
    );
    if (!result.ok) return reply;
    return reply.send({ data: result.value.map(toVariableDto) });
  });

  server.put('/api/v1/env-profiles/:profileId/variables/:key', async (request, reply) => {
    const params = parseRequest(EnvVariableParamSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(SetEnvVariableBodySchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    const result = guard(request, reply, () =>
      environments.setVariable(params.profileId, {
        ...(defined(body) as Omit<EnvVariableInput, 'key'>),
        key: params.key,
      }),
    );
    if (!result.ok) return reply;
    return reply.send({ data: toVariableDto(result.value) });
  });

  server.delete('/api/v1/env-profiles/:profileId/variables/:key', async (request, reply) => {
    const params = parseRequest(EnvVariableParamSchema, request.params, reply, request);
    if (!params) return reply;
    const result = guard(request, reply, () =>
      environments.removeVariable(params.profileId, params.key),
    );
    if (!result.ok) return reply;
    if (!result.value) {
      return sendApiError(reply, request, 404, 'NOT_FOUND', 'The variable was not found.', {
        errorCode: 'ENV_VARIABLE_NOT_FOUND',
      });
    }
    return reply.code(204).send();
  });

  server.get('/api/v1/env-profiles/:profileId/history', async (request, reply) => {
    const params = parseRequest(EnvProfileIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    const query = parseRequest(EnvHistoryQuerySchema, request.query, reply, request);
    if (!query) return reply;
    const result = guard(request, reply, () => {
      environments.getProfile(params.profileId);
      return environments.history(params.profileId, query.limit);
    });
    if (!result.ok) return reply;
    return reply.send({ data: result.value });
  });

  // --- secrets: the only places where plaintext leaves the portal -----------------------------

  server.post('/api/v1/env-profiles/:profileId/secrets/:key/reveal', async (request, reply) => {
    const params = parseRequest(RevealParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(RevealSecretConfirmSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    noStore(reply);
    if (body.confirm !== true) {
      sendSecretConfirmationRequired(reply, request, 'reveal');
      return reply;
    }
    const result = guard(request, reply, () =>
      environments.revealSecret(params.profileId, params.key),
    );
    if (!result.ok) return reply;
    return reply.send({ data: { key: params.key, value: result.value } });
  });

  server.get('/api/v1/env-profiles/:profileId/export', async (request, reply) => {
    const params = parseRequest(EnvProfileIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    const query = parseRequest(EnvExportQuerySchema, request.query, reply, request);
    if (!query) return reply;
    if (query.includeSecrets) {
      noStore(reply);
      if (!query.confirm) {
        sendSecretConfirmationRequired(reply, request, 'export');
        return reply;
      }
    }
    const result = guard(request, reply, () =>
      environments.exportProfile(params.profileId, { includeSecrets: query.includeSecrets }),
    );
    if (!result.ok) return reply;
    return reply.send({ data: result.value });
  });

  // --- selection, preview and scoped variables ------------------------------------------------

  server.get('/api/v1/actions/:actionId/env-profile', async (request, reply) => {
    const params = parseRequest(ActionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    if (!repository.getAction(params.actionId)) return missing(reply, request, 'action');
    return reply.send({
      data: {
        actionId: params.actionId,
        profileId: environments.selectedProfileId(params.actionId),
      },
    });
  });

  server.put('/api/v1/actions/:actionId/env-profile', async (request, reply) => {
    const params = parseRequest(ActionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(SelectActionEnvProfileSchema, request.body, reply, request);
    if (!body) return reply;
    if (!repository.getAction(params.actionId)) return missing(reply, request, 'action');
    const result = guard(request, reply, () =>
      environments.selectProfileForAction(params.actionId, body.profileId),
    );
    if (!result.ok) return reply;
    return reply.send({ data: { actionId: params.actionId, profileId: body.profileId } });
  });

  const preview = (
    request: FastifyRequest,
    reply: FastifyReply,
    actionId: string,
    input: { workspaceId?: string | undefined; overrides?: Record<string, string> | undefined },
  ): FastifyReply => {
    const action = repository.getAction(actionId);
    if (!action) return missing(reply, request, 'action');
    const result = guard(request, reply, () =>
      environments.previewForAction({
        actionId: action.id,
        projectId: action.projectId,
        workingDirectory: action.workingDirectory,
        ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }),
        ...(input.overrides === undefined ? {} : { overrides: input.overrides }),
      }),
    );
    if (!result.ok) return reply;
    return noStore(reply).send({ data: result.value });
  };

  server.get('/api/v1/actions/:actionId/env-preview', async (request, reply) => {
    const params = parseRequest(ActionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const query = parseRequest(EnvActionPreviewQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return preview(request, reply, params.actionId, query);
  });

  server.post('/api/v1/actions/:actionId/env-preview', async (request, reply) => {
    const params = parseRequest(ActionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(EnvActionPreviewBodySchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    return preview(request, reply, params.actionId, body);
  });

  /** GET/PUT the variables of the profile scoped to a project or an action. */
  const registerScoped = (
    path: string,
    scope: z.infer<typeof EnvScopedParamSchema>['scope'],
    paramName: 'projectId' | 'actionId',
    exists: (id: string) => boolean,
    what: 'action' | 'project',
  ): void => {
    const idOf = (params: unknown): string | null => {
      const schema = paramName === 'projectId' ? ProjectIdParamsSchema : ActionIdParamsSchema;
      const parsed = schema.safeParse(params);
      return parsed.success ? (Object.values(parsed.data)[0] ?? null) : null;
    };
    server.get(path, async (request, reply) => {
      const id = idOf(request.params);
      if (id === null)
        return sendApiError(reply, request, 400, 'VALIDATION_FAILED', 'Request validation failed.');
      if (!exists(id)) return missing(reply, request, what);
      const result = guard(request, reply, () =>
        environments.getProfile(environments.scopedProfile(scope, id).id),
      );
      if (!result.ok) return reply;
      return reply.send({ data: toDetailDto(result.value) });
    });
    server.put(path, async (request, reply) => {
      const id = idOf(request.params);
      if (id === null)
        return sendApiError(reply, request, 400, 'VALIDATION_FAILED', 'Request validation failed.');
      const body = parseRequest(ReplaceEnvVariablesSchema, request.body, reply, request);
      if (!body) return reply;
      if (!exists(id)) return missing(reply, request, what);
      const result = guard(request, reply, () => {
        const profile = environments.scopedProfile(scope, id);
        environments.replaceVariables(
          profile.id,
          body.variables.map((variable) => defined(variable) as EnvVariableInput),
        );
        return environments.getProfile(profile.id);
      });
      if (!result.ok) return reply;
      return reply.send({ data: toDetailDto(result.value) });
    });
  };

  registerScoped(
    '/api/v1/projects/:projectId/env',
    'project',
    'projectId',
    (id) => repository.getProject(id) !== null,
    'project',
  );
  registerScoped(
    '/api/v1/actions/:actionId/env',
    'action',
    'actionId',
    (id) => repository.getAction(id) !== null,
    'action',
  );
}
