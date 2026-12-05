import { CreateActionSchema, RunActionRequestSchema, UpdateActionSchema } from '@dwp/contracts';
import type { CreateActionInput, UpdateActionInput } from '@dwp/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { resolve } from 'node:path';
import { z } from 'zod';
import { toExecutionDto } from '../http/execution-dto';
import { sendExecutionOperationError } from '../http/execution-errors';
import { sendApiError } from '../http/errors';
import { sendProjectOperationError } from '../http/project-errors';
import { normalizeProjectDirectory } from '../http/project-path';
import { parseRequest } from '../http/validation';

const ActionIdParamsSchema = z.object({ actionId: z.string().min(1) });
const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) });

function sendMissingAction(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return sendApiError(reply, request, 404, 'NOT_FOUND', 'The action was not found.');
}

function sendMissingProject(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return sendApiError(reply, request, 404, 'NOT_FOUND', 'The project was not found.');
}

function sendPathNotAllowed(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return sendApiError(
    reply,
    request,
    403,
    'PATH_NOT_ALLOWED',
    'Working directory must be an existing directory inside the project.',
  );
}

export function registerActionRoutes(server: FastifyInstance): void {
  const { repository, executions } = server.projectsRuntime;

  /** The working directory of an action must be an existing directory inside its project. */
  async function resolveWorkingDirectory(
    projectPath: string,
    workingDirectory: string,
  ): Promise<string | null> {
    const relativePath = await normalizeProjectDirectory(projectPath, workingDirectory);
    return relativePath === null ? null : resolve(projectPath, relativePath);
  }

  /** A module reference must exist and belong to the action's project. */
  function isValidModule(projectId: string, moduleId: string): boolean {
    const module = repository.getModule(moduleId);
    return module !== null && module.projectId === projectId;
  }

  function sendInvalidModule(reply: FastifyReply, request: FastifyRequest): FastifyReply {
    return sendApiError(reply, request, 400, 'VALIDATION_FAILED', 'Request validation failed.', {
      issues: [
        { code: 'custom', path: ['moduleId'], message: 'Module must belong to the same project.' },
      ],
    });
  }

  server.get('/api/v1/projects/:projectId/actions', async (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    if (!repository.getProject(params.projectId)) return sendMissingProject(reply, request);
    return reply.send({ data: repository.listActions(params.projectId) });
  });

  server.post('/api/v1/projects/:projectId/actions', async (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(CreateActionSchema, request.body, reply, request);
    if (!body) return reply;
    const project = repository.getProject(params.projectId);
    if (!project) return sendMissingProject(reply, request);
    if (body.moduleId && !isValidModule(project.id, body.moduleId)) {
      return sendInvalidModule(reply, request);
    }
    try {
      const workingDirectory =
        body.workingDirectory === undefined
          ? project.workingDirectory
          : await resolveWorkingDirectory(project.path, body.workingDirectory);
      if (workingDirectory === null) return sendPathNotAllowed(reply, request);
      const input: CreateActionInput = {
        projectId: project.id,
        category: body.category,
        name: body.name,
        executable: body.executable,
        workingDirectory,
        ...(body.description === undefined ? {} : { description: body.description }),
        ...(body.args === undefined ? {} : { args: body.args }),
        ...(body.useShell === undefined ? {} : { useShell: body.useShell }),
        ...(body.moduleId === undefined ? {} : { moduleId: body.moduleId }),
        ...(body.timeoutMs === undefined ? {} : { timeoutMs: body.timeoutMs }),
        ...(body.maxAttempts === undefined ? {} : { maxAttempts: body.maxAttempts }),
        ...(body.port === undefined ? {} : { port: body.port }),
      };
      return reply.code(201).send({ data: repository.createAction(input) });
    } catch (error) {
      if (sendProjectOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.patch('/api/v1/actions/:actionId', async (request, reply) => {
    const params = parseRequest(ActionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(UpdateActionSchema, request.body, reply, request);
    if (!body) return reply;
    const action = repository.getAction(params.actionId);
    const project = action ? repository.getProject(action.projectId) : null;
    if (!action || !project) return sendMissingAction(reply, request);
    if (body.moduleId && !isValidModule(project.id, body.moduleId)) {
      return sendInvalidModule(reply, request);
    }
    try {
      const workingDirectory =
        body.workingDirectory === undefined
          ? undefined
          : await resolveWorkingDirectory(project.path, body.workingDirectory);
      if (workingDirectory === null) return sendPathNotAllowed(reply, request);
      const updates: UpdateActionInput = {
        ...(body.category === undefined ? {} : { category: body.category }),
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.description === undefined ? {} : { description: body.description }),
        ...(body.executable === undefined ? {} : { executable: body.executable }),
        ...(body.args === undefined ? {} : { args: body.args }),
        ...(body.useShell === undefined ? {} : { useShell: body.useShell }),
        ...(workingDirectory === undefined ? {} : { workingDirectory }),
        ...(body.moduleId === undefined ? {} : { moduleId: body.moduleId }),
        ...(body.timeoutMs === undefined ? {} : { timeoutMs: body.timeoutMs }),
        ...(body.maxAttempts === undefined ? {} : { maxAttempts: body.maxAttempts }),
        ...(body.port === undefined ? {} : { port: body.port }),
      };
      return reply.send({ data: repository.updateAction(action.id, updates) });
    } catch (error) {
      if (sendProjectOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.delete('/api/v1/actions/:actionId', async (request, reply) => {
    const params = parseRequest(ActionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    // Execution history is kept: executions hold their own command snapshot.
    if (!repository.deleteAction(params.actionId)) return sendMissingAction(reply, request);
    return reply.code(204).send();
  });

  server.post('/api/v1/actions/:actionId/run', async (request, reply) => {
    const params = parseRequest(ActionIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(RunActionRequestSchema, request.body ?? {}, reply, request);
    if (!body) return reply;
    try {
      const record = executions.startAction(params.actionId, {
        ...(body.mode === undefined ? {} : { mode: body.mode }),
        ...(body.groupKey === undefined ? {} : { groupKey: body.groupKey }),
        ...(body.envOverrides === undefined ? {} : { envOverrides: body.envOverrides }),
        ...(body.tty === undefined ? {} : { tty: body.tty }),
      });
      return reply.code(202).send({ data: toExecutionDto(record) });
    } catch (error) {
      if (sendExecutionOperationError(reply, request, error)) return reply;
      throw error;
    }
  });
}
