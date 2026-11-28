import {
  ConfirmProjectDeleteSchema,
  CreateProjectSchema,
  DuplicateProjectSchema,
  ProjectFlagSchema,
  ProjectListQuerySchema,
  ProjectModuleSchema,
  UpdateProjectModuleSchema,
  UpdateProjectSchema,
} from '@dwp/contracts';
import type {
  CreateProjectInput,
  CreateProjectModuleInput,
  ProjectListOptions,
  UpdateProjectInput,
  UpdateProjectModuleInput,
} from '@dwp/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendApiError } from '../http/errors';
import { sendProjectOperationError } from '../http/project-errors';
import { normalizeProjectDirectory } from '../http/project-path';
import { parseRequest } from '../http/validation';

const ProjectIdParamsSchema = z.object({ id: z.string().min(1) });
const ModuleParamsSchema = z.object({
  id: z.string().min(1),
  moduleId: z.string().min(1),
});

function sendMissingProject(reply: FastifyReply, request: FastifyRequest): FastifyReply {
  return sendApiError(reply, request, 404, 'NOT_FOUND', 'The project was not found.');
}

export function registerProjectRoutes(server: FastifyInstance): void {
  const { repository, service } = server.projectsRuntime;

  server.get('/api/v1/projects', async (request, reply) => {
    const query = parseRequest(ProjectListQuerySchema, request.query, reply, request);
    if (!query) return reply;

    const options: ProjectListOptions = {
      limit: query.limit + 1,
      offset: query.offset,
      ...(query.search === undefined ? {} : { search: query.search }),
      ...(query.language === undefined ? {} : { language: query.language }),
      ...(query.favorite === undefined ? {} : { favorite: query.favorite }),
      ...(query.pinned === undefined ? {} : { pinned: query.pinned }),
      ...(query.includeArchived === undefined ? {} : { includeArchived: query.includeArchived }),
      ...(query.tag === undefined ? {} : { tag: query.tag }),
      ...(query.sortBy === undefined ? {} : { sortBy: query.sortBy }),
      ...(query.sortDirection === undefined ? {} : { sortDirection: query.sortDirection }),
    };
    const projects = repository.listProjects(options);
    const hasNextPage = projects.length > query.limit;
    return reply.send({
      data: projects.slice(0, query.limit).map((project) => ({
        ...project,
        actions: repository
          .listActions(project.id)
          .map(({ id, category, name, port }) => ({ id, category, name, port })),
      })),
      nextCursor: hasNextPage ? String(query.offset + query.limit) : null,
    });
  });

  server.post('/api/v1/projects', async (request, reply) => {
    const body = parseRequest(CreateProjectSchema, request.body, reply, request);
    if (!body) return reply;
    const input: CreateProjectInput = {
      name: body.name,
      path: body.path,
      ...(body.description === undefined ? {} : { description: body.description }),
      ...(body.projectType === undefined ? {} : { projectType: body.projectType }),
      ...(body.language === undefined ? {} : { language: body.language }),
      ...(body.framework === undefined ? {} : { framework: body.framework }),
      ...(body.workingDirectory === undefined ? {} : { workingDirectory: body.workingDirectory }),
      ...(body.defaultPort === undefined ? {} : { defaultPort: body.defaultPort }),
      ...(body.tags === undefined ? {} : { tags: body.tags }),
    };
    try {
      const project = await service.createProject(input);
      return reply.code(201).send({ data: project });
    } catch (error) {
      if (sendProjectOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.get('/api/v1/projects/:id', async (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const project = repository.getProject(params.id);
    return project ? reply.send({ data: project }) : sendMissingProject(reply, request);
  });

  server.patch('/api/v1/projects/:id', async (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(UpdateProjectSchema, request.body, reply, request);
    if (!body) return reply;
    const updates: UpdateProjectInput = {
      ...(body.name === undefined ? {} : { name: body.name }),
      ...(body.path === undefined ? {} : { path: body.path }),
      ...(body.description === undefined ? {} : { description: body.description }),
      ...(body.projectType === undefined ? {} : { projectType: body.projectType }),
      ...(body.language === undefined ? {} : { language: body.language }),
      ...(body.framework === undefined ? {} : { framework: body.framework }),
      ...(body.workingDirectory === undefined ? {} : { workingDirectory: body.workingDirectory }),
      ...(body.defaultPort === undefined ? {} : { defaultPort: body.defaultPort }),
      ...(body.tags === undefined ? {} : { tags: body.tags }),
    };
    try {
      const project = await service.updateProject(params.id, updates);
      return reply.send({ data: project });
    } catch (error) {
      if (sendProjectOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.post('/api/v1/projects/:id/duplicate', async (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(DuplicateProjectSchema, request.body, reply, request);
    if (!body) return reply;
    try {
      return reply.code(201).send({ data: await service.duplicateProject(params.id, body) });
    } catch (error) {
      if (sendProjectOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  for (const [flag, update] of [
    ['favorite', (id: string, value: boolean) => repository.setFavorite(id, value)],
    ['pin', (id: string, value: boolean) => repository.setPinned(id, value)],
    ['archive', (id: string, value: boolean) => repository.setArchived(id, value)],
  ] as const) {
    server.post(`/api/v1/projects/:id/${flag}`, async (request, reply) => {
      const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
      if (!params) return reply;
      const body = parseRequest(ProjectFlagSchema, request.body, reply, request);
      if (!body) return reply;
      if (!repository.getProject(params.id)) return sendMissingProject(reply, request);
      return reply.send({ data: update(params.id, body.value) });
    });
  }

  server.delete('/api/v1/projects/:id', async (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const confirmation = ConfirmProjectDeleteSchema.safeParse(request.body);
    if (!confirmation.success) {
      return sendApiError(
        reply,
        request,
        412,
        'CONFIRMATION_REQUIRED',
        'Confirm deletion of the project record. Project files will not be deleted.',
      );
    }
    if (!repository.deleteProject(params.id)) {
      return sendMissingProject(reply, request);
    }
    return reply.code(204).send();
  });

  server.get('/api/v1/projects/:id/modules', async (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    if (!repository.getProject(params.id)) return sendMissingProject(reply, request);
    return reply.send({ data: repository.listModules(params.id) });
  });

  server.post('/api/v1/projects/:id/modules', async (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(ProjectModuleSchema, request.body, reply, request);
    if (!body) return reply;
    const project = repository.getProject(params.id);
    if (!project) return sendMissingProject(reply, request);
    try {
      const path = await normalizeProjectDirectory(project.path, body.path);
      if (!path) {
        return sendApiError(
          reply,
          request,
          403,
          'PATH_NOT_ALLOWED',
          'Module path must be an existing directory inside the project.',
        );
      }
      const moduleInput: CreateProjectModuleInput = {
        name: body.name,
        path,
        kind: body.kind,
        ...(body.defaultPort === undefined ? {} : { defaultPort: body.defaultPort }),
      };
      return reply.code(201).send({ data: repository.createModule(params.id, moduleInput) });
    } catch (error) {
      if (sendProjectOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.patch('/api/v1/projects/:id/modules/:moduleId', async (request, reply) => {
    const params = parseRequest(ModuleParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(UpdateProjectModuleSchema, request.body, reply, request);
    if (!body) return reply;
    const project = repository.getProject(params.id);
    const module = repository.getModule(params.moduleId);
    if (!project || !module || module.projectId !== project.id)
      return sendMissingProject(reply, request);
    try {
      const path =
        body.path === undefined
          ? module.path
          : await normalizeProjectDirectory(project.path, body.path);
      if (!path) {
        return sendApiError(
          reply,
          request,
          403,
          'PATH_NOT_ALLOWED',
          'Module path must be an existing directory inside the project.',
        );
      }
      const updates: UpdateProjectModuleInput = {
        path,
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.kind === undefined ? {} : { kind: body.kind }),
        ...(body.defaultPort === undefined ? {} : { defaultPort: body.defaultPort }),
      };
      return reply.send({ data: repository.updateModule(params.moduleId, updates) });
    } catch (error) {
      if (sendProjectOperationError(reply, request, error)) return reply;
      throw error;
    }
  });

  server.delete('/api/v1/projects/:id/modules/:moduleId', async (request, reply) => {
    const params = parseRequest(ModuleParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const project = repository.getProject(params.id);
    const module = repository.getModule(params.moduleId);
    if (!project || !module || module.projectId !== project.id)
      return sendMissingProject(reply, request);
    if (!repository.deleteModule(params.moduleId)) return sendMissingProject(reply, request);
    return reply.code(204).send();
  });
}
