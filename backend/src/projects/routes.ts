import type { FastifyInstance } from "fastify";
import {
  DuplicateNameError,
  NotFoundError,
  ProjectRepository,
  ValidationError,
  type ProjectInput,
  type ProjectUpdateInput,
} from "./repository.js";
import { detectEcosystems } from "./detection/index.js";
import { detectGit } from "./detection/git.js";
import fs from "node:fs";

export function registerProjectRoutes(
  app: FastifyInstance,
  repository: ProjectRepository,
  hasActiveExecutions: (projectId: number) => boolean = () => false,
): void {
  app.get("/api/projects", async () => repository.list());

  app.get<{ Params: { id: string } }>("/api/projects/:id", async (request, reply) => {
    try {
      return repository.get(Number(request.params.id));
    } catch (error) {
      if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
      throw error;
    }
  });

  app.post<{ Body: ProjectInput }>("/api/projects", async (request, reply) => {
    try {
      return reply.code(201).send(repository.create(request.body));
    } catch (error) {
      if (error instanceof DuplicateNameError) return reply.code(409).send({ error: error.message });
      if (error instanceof ValidationError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  app.put<{ Params: { id: string }; Body: ProjectUpdateInput }>(
    "/api/projects/:id",
    async (request, reply) => {
      try {
        return repository.update(Number(request.params.id), request.body);
      } catch (error) {
        if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
        if (error instanceof DuplicateNameError) return reply.code(409).send({ error: error.message });
        if (error instanceof ValidationError) return reply.code(400).send({ error: error.message });
        throw error;
      }
    },
  );

  app.delete<{ Params: { id: string } }>("/api/projects/:id", async (request, reply) => {
    // Deleting would cascade-delete the records of processes that are still running.
    if (hasActiveExecutions(Number(request.params.id))) {
      return reply.code(409).send({ error: "This project has running actions — cancel them first" });
    }
    try {
      repository.delete(Number(request.params.id));
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
      throw error;
    }
  });

  app.post<{ Body: { directoryPath: string } }>("/api/import/detect", async (request, reply) => {
    return runDetection(request.body.directoryPath, reply);
  });

  app.post<{ Params: { id: string } }>("/api/projects/:id/detect", async (request, reply) => {
    let project;
    try {
      project = repository.get(Number(request.params.id));
    } catch (error) {
      if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
      throw error;
    }
    if (!project.workingDirectory) {
      return reply.code(404).send({ error: "Project has no working directory set yet" });
    }
    return runDetection(project.workingDirectory, reply);
  });
}

function runDetection(directoryPath: string, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) {
  if (!directoryPath || !fs.existsSync(directoryPath)) {
    return reply.code(400).send({ error: "Path does not exist or is not a directory" });
  }
  let stat;
  try {
    stat = fs.statSync(directoryPath);
  } catch (error) {
    return reply.code(400).send({ error: `Path could not be read: ${(error as Error).message}` });
  }
  if (!stat.isDirectory()) {
    return reply.code(400).send({ error: "Path does not exist or is not a directory" });
  }

  try {
    const candidates = detectEcosystems(directoryPath);
    const git = detectGit(directoryPath);
    return { directoryPath, candidates, git };
  } catch (error) {
    return reply.code(400).send({ error: `Path could not be read: ${(error as Error).message}` });
  }
}
