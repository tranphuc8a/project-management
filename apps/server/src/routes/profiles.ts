import {
  CreateAppProfileSchema,
  CreateEditorConfigSchema,
  EditorIdParamSchema,
  AppProfileIdParamSchema,
  UpdateAppProfileSchema,
  UpdateEditorConfigSchema,
  type AppProfileDto,
  type AppProfileSettingsDto,
  type EditorCheckDto,
  type EditorConfigDto,
  type ProfileActivationDto,
} from '@dwp/contracts';
import type { EditorCheck, ProfileActivation } from '@dwp/modules';
import {
  EditorNotFoundError,
  type AppProfileRecord,
  type ExternalEditorRecord,
} from '@dwp/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendApiError } from '../http/errors';
import { sendProfileOperationError } from '../http/profile-errors';
import { parseRequest } from '../http/validation';

const EditorCheckBodySchema = z.object({ editorId: z.string().min(1).optional() }).optional();

/** Drops `undefined` members so zod output satisfies `exactOptionalPropertyTypes`. */
function defined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, member]) => member !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}

function toProfileDto(record: AppProfileRecord): AppProfileDto {
  return {
    id: record.id,
    name: record.name,
    settings: record.settings as AppProfileSettingsDto,
    isActive: record.isActive,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toEditorDto(record: ExternalEditorRecord): EditorConfigDto {
  return {
    id: record.id,
    name: record.name,
    executable: record.executable,
    argsTemplate: [...record.argsTemplate],
    available: record.available,
    unavailableReason: record.unavailableReason,
    availableCheckedAt: record.availableCheckedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toActivationDto(activation: ProfileActivation): ProfileActivationDto {
  return {
    profile: toProfileDto(activation.profile),
    applied: [...activation.applied],
    unavailable: activation.unavailable.map((tool) => ({
      kind: tool.kind,
      ref: tool.ref,
      name: tool.name,
      reason: tool.reason,
    })),
  };
}

function toCheckDto(check: EditorCheck): EditorCheckDto {
  return { ...check };
}

/** Application profiles (one active at a time) and external editor configuration. */
export function registerProfileRoutes(server: FastifyInstance): void {
  const { profiles } = server.projectsRuntime;

  async function respond(
    request: FastifyRequest,
    reply: FastifyReply,
    work: () => Promise<unknown> | unknown,
    successCode = 200,
  ): Promise<FastifyReply> {
    try {
      return reply.code(successCode).send({ data: await work() });
    } catch (error) {
      if (sendProfileOperationError(reply, request, error)) return reply;
      throw error;
    }
  }

  // --- application profiles (fixed `/active` before `/:profileId`) ----------------------------

  server.get('/api/v1/profiles', (request, reply) =>
    respond(request, reply, () => ({ profiles: profiles.listProfiles().map(toProfileDto) })),
  );

  server.get('/api/v1/profiles/active', (request, reply) =>
    respond(request, reply, () => {
      const active = profiles.getActiveProfile();
      return { profile: active === null ? null : toProfileDto(active) };
    }),
  );

  server.post('/api/v1/profiles', (request, reply) => {
    const body = parseRequest(CreateAppProfileSchema, request.body, reply, request);
    if (!body) return reply;
    return respond(request, reply, () => toProfileDto(profiles.createProfile(defined(body))), 201);
  });

  server.patch('/api/v1/profiles/:profileId', (request, reply) => {
    const params = parseRequest(AppProfileIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(UpdateAppProfileSchema, request.body, reply, request);
    if (!body) return reply;
    return respond(request, reply, () =>
      toProfileDto(profiles.updateProfile(params.profileId, defined(body))),
    );
  });

  server.delete('/api/v1/profiles/:profileId', (request, reply) => {
    const params = parseRequest(AppProfileIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    if (!profiles.deleteProfile(params.profileId)) {
      return sendApiError(reply, request, 404, 'NOT_FOUND', 'The profile was not found.', {
        errorCode: 'PROFILE_NOT_FOUND',
      });
    }
    return reply.code(204).send();
  });

  server.post('/api/v1/profiles/:profileId/activate', (request, reply) => {
    const params = parseRequest(AppProfileIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    return respond(request, reply, async () =>
      toActivationDto(await profiles.activateProfile(params.profileId)),
    );
  });

  // --- external editors -----------------------------------------------------------------------

  server.get('/api/v1/editors/config', (request, reply) =>
    respond(request, reply, () => ({ editors: profiles.listEditors().map(toEditorDto) })),
  );

  server.post('/api/v1/editors/config', (request, reply) => {
    const body = parseRequest(CreateEditorConfigSchema, request.body, reply, request);
    if (!body) return reply;
    return respond(request, reply, () => toEditorDto(profiles.createEditor(defined(body))), 201);
  });

  server.patch('/api/v1/editors/config/:editorId', (request, reply) => {
    const params = parseRequest(EditorIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(UpdateEditorConfigSchema, request.body, reply, request);
    if (!body) return reply;
    return respond(request, reply, () =>
      toEditorDto(profiles.updateEditor(params.editorId, defined(body))),
    );
  });

  server.delete('/api/v1/editors/config/:editorId', (request, reply) => {
    const params = parseRequest(EditorIdParamSchema, request.params, reply, request);
    if (!params) return reply;
    if (!profiles.deleteEditor(params.editorId)) {
      return sendApiError(reply, request, 404, 'NOT_FOUND', 'The editor was not found.', {
        errorCode: 'EDITOR_NOT_FOUND',
      });
    }
    return reply.code(204).send();
  });

  server.post('/api/v1/editors/check', (request, reply) => {
    const body = parseRequest(EditorCheckBodySchema, request.body, reply, request);
    if (body === null) return reply;
    return respond(request, reply, async () => {
      if (body?.editorId === undefined) {
        return { checks: (await profiles.checkEditors()).map(toCheckDto) };
      }
      const check = await profiles.checkEditor(body.editorId);
      if (check === null) throw new EditorNotFoundError(body.editorId);
      return { checks: [toCheckDto(check)] };
    });
  });
}
