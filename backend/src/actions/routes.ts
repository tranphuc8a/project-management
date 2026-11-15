import type { FastifyInstance } from "fastify";
import {
  ActionRepository,
  DuplicateNameError,
  NotFoundError,
  ValidationError,
  type ActionInput,
} from "./repository.js";
import { NotFoundError as ProjectNotFoundError, type ProjectRepository } from "../projects/repository.js";
import type { ExecutionRepository } from "../executions/repository.js";

export function registerActionRoutes(
  app: FastifyInstance,
  actions: ActionRepository,
  projects: ProjectRepository,
  executions: ExecutionRepository,
): void {
  const withLatestExecution = <T extends { id: number }>(action: T) => ({
    ...action,
    latestExecution: executions.listByAction(action.id, 1)[0] ?? null,
  });

  app.get<{ Params: { projectId: string } }>("/api/projects/:projectId/actions", async (request, reply) => {
    try {
      projects.get(Number(request.params.projectId));
    } catch (error) {
      if (error instanceof ProjectNotFoundError) return reply.code(404).send({ error: error.message });
      throw error;
    }
    return actions.listByProject(Number(request.params.projectId)).map(withLatestExecution);
  });

  app.post<{ Params: { projectId: string }; Body: Partial<ActionInput> }>(
    "/api/projects/:projectId/actions",
    async (request, reply) => {
      try {
        const projectId = Number(request.params.projectId);
        projects.get(projectId);
        return reply.code(201).send(withLatestExecution(actions.create(projectId, request.body ?? {})));
      } catch (error) {
        if (error instanceof ProjectNotFoundError) return reply.code(404).send({ error: error.message });
        if (error instanceof DuplicateNameError) return reply.code(409).send({ error: error.message });
        if (error instanceof ValidationError) return reply.code(400).send({ error: error.message });
        throw error;
      }
    },
  );

  app.put<{ Params: { id: string }; Body: Partial<ActionInput> }>("/api/actions/:id", async (request, reply) => {
    try {
      return withLatestExecution(actions.update(Number(request.params.id), request.body ?? {}));
    } catch (error) {
      if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
      if (error instanceof DuplicateNameError) return reply.code(409).send({ error: error.message });
      if (error instanceof ValidationError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  app.delete<{ Params: { id: string } }>("/api/actions/:id", async (request, reply) => {
    const id = Number(request.params.id);
    // Deleting would cascade-delete the record of a process that is still running.
    const active = executions.findActiveForAction(id);
    if (active) {
      return reply
        .code(409)
        .send({ error: "This action is still running — cancel it first", conflictingExecutionId: active.id });
    }
    try {
      actions.delete(id);
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
      throw error;
    }
  });
}
