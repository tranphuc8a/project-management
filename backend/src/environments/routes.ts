import type { FastifyInstance } from "fastify";
import {
  DuplicateNameError,
  EnvironmentRepository,
  NotFoundError,
  type EnvironmentProfileKind,
  type EnvironmentVariable,
} from "./repository.js";
import { parseDotenv, serializeDotenv } from "./dotenv.js";
import { resolveEnvironment } from "./resolve.js";
import { NotFoundError as ProjectNotFoundError, type ProjectRepository } from "../projects/repository.js";

const MASK = "••••••••";

function maskVariables(variables: EnvironmentVariable[], reveal: boolean): EnvironmentVariable[] {
  if (reveal) return variables;
  return variables.map((v) => (v.isSecret ? { ...v, value: MASK } : v));
}

export function registerEnvironmentRoutes(
  app: FastifyInstance,
  repository: EnvironmentRepository,
  projectRepository: ProjectRepository,
): void {
  function assertProjectExists(id: number) {
    projectRepository.get(id); // throws ProjectNotFoundError if missing
  }

  app.get<{ Params: { projectId: string } }>(
    "/api/projects/:projectId/environment/profiles",
    async (request, reply) => {
      try {
        assertProjectExists(Number(request.params.projectId));
        return repository.listProfiles(Number(request.params.projectId));
      } catch (error) {
        if (error instanceof ProjectNotFoundError) return reply.code(404).send({ error: error.message });
        throw error;
      }
    },
  );

  app.post<{ Params: { projectId: string }; Body: { name: string; kind: EnvironmentProfileKind } }>(
    "/api/projects/:projectId/environment/profiles",
    async (request, reply) => {
      try {
        assertProjectExists(Number(request.params.projectId));
        const profile = repository.createProfile(
          Number(request.params.projectId),
          request.body.name,
          request.body.kind,
        );
        return reply.code(201).send(profile);
      } catch (error) {
        if (error instanceof ProjectNotFoundError) return reply.code(404).send({ error: error.message });
        if (error instanceof DuplicateNameError) return reply.code(409).send({ error: error.message });
        throw error;
      }
    },
  );

  app.put<{ Params: { profileId: string }; Body: { name?: string; kind?: EnvironmentProfileKind } }>(
    "/api/environment/profiles/:profileId",
    async (request, reply) => {
      try {
        return repository.updateProfile(Number(request.params.profileId), request.body);
      } catch (error) {
        if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
        if (error instanceof DuplicateNameError) return reply.code(409).send({ error: error.message });
        throw error;
      }
    },
  );

  app.delete<{ Params: { profileId: string } }>(
    "/api/environment/profiles/:profileId",
    async (request, reply) => {
      try {
        const result = repository.deleteProfile(Number(request.params.profileId));
        return { deleted: true, wasActive: result.wasActive };
      } catch (error) {
        if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
        throw error;
      }
    },
  );

  app.post<{ Params: { projectId: string }; Body: { profileId: number | null } }>(
    "/api/projects/:projectId/environment/active",
    async (request, reply) => {
      try {
        assertProjectExists(Number(request.params.projectId));
        repository.setActiveProfile(Number(request.params.projectId), request.body.profileId);
        return { ok: true };
      } catch (error) {
        if (error instanceof ProjectNotFoundError || error instanceof NotFoundError) {
          return reply.code(404).send({ error: error.message });
        }
        throw error;
      }
    },
  );

  app.get<{ Params: { profileId: string }; Querystring: { reveal?: string } }>(
    "/api/environment/profiles/:profileId/variables",
    async (request, reply) => {
      try {
        const variables = repository.getProfileVariables(Number(request.params.profileId));
        return maskVariables(variables, request.query.reveal === "true");
      } catch (error) {
        if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
        throw error;
      }
    },
  );

  app.put<{ Params: { profileId: string }; Body: EnvironmentVariable[] }>(
    "/api/environment/profiles/:profileId/variables",
    async (request, reply) => {
      try {
        const stored = repository.replaceProfileVariables(Number(request.params.profileId), request.body);
        return maskVariables(stored, false);
      } catch (error) {
        if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
        throw error;
      }
    },
  );

  app.get<{ Params: { projectId: string }; Querystring: { reveal?: string } }>(
    "/api/projects/:projectId/environment/project-defaults",
    async (request, reply) => {
      try {
        assertProjectExists(Number(request.params.projectId));
        const variables = repository.getProjectDefaultVariables(Number(request.params.projectId));
        return maskVariables(variables, request.query.reveal === "true");
      } catch (error) {
        if (error instanceof ProjectNotFoundError) return reply.code(404).send({ error: error.message });
        throw error;
      }
    },
  );

  app.put<{ Params: { projectId: string }; Body: EnvironmentVariable[] }>(
    "/api/projects/:projectId/environment/project-defaults",
    async (request, reply) => {
      try {
        assertProjectExists(Number(request.params.projectId));
        const stored = repository.replaceProjectDefaultVariables(
          Number(request.params.projectId),
          request.body,
        );
        return maskVariables(stored, false);
      } catch (error) {
        if (error instanceof ProjectNotFoundError) return reply.code(404).send({ error: error.message });
        throw error;
      }
    },
  );

  app.post<{ Params: { profileId: string }; Body: { dotenvText: string } }>(
    "/api/environment/profiles/:profileId/variables/import",
    async (request, reply) => {
      let existing;
      try {
        existing = repository.getProfileVariables(Number(request.params.profileId));
      } catch (error) {
        if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
        throw error;
      }
      const existingByKey = new Map(existing.map((v) => [v.key, v.value]));
      const incoming = parseDotenv(request.body.dotenvText);

      const conflicts: Array<{ key: string; existingValue: string; incomingValue: string }> = [];
      const additions: Array<{ key: string; value: string }> = [];

      for (const entry of incoming) {
        if (existingByKey.has(entry.key)) {
          const existingValue = existingByKey.get(entry.key)!;
          if (existingValue !== entry.value) {
            conflicts.push({ key: entry.key, existingValue, incomingValue: entry.value });
          }
        } else {
          additions.push(entry);
        }
      }

      return { conflicts, additions };
    },
  );

  app.get<{ Params: { profileId: string } }>(
    "/api/environment/profiles/:profileId/variables/export",
    async (request, reply) => {
      try {
        const variables = repository.getProfileVariables(Number(request.params.profileId));
        reply.header("Content-Type", "text/plain");
        return serializeDotenv(variables);
      } catch (error) {
        if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
        throw error;
      }
    },
  );

  app.get<{ Params: { projectId: string }; Querystring: { overrides?: string } }>(
    "/api/projects/:projectId/environment/resolve",
    async (request, reply) => {
      try {
        assertProjectExists(Number(request.params.projectId));
        const overrides = request.query.overrides
          ? (JSON.parse(request.query.overrides) as Record<string, string>)
          : undefined;
        const result = resolveEnvironment(repository, Number(request.params.projectId), overrides);
        return {
          effective: result.effective.map((v) =>
            v.isSecret ? { ...v, value: MASK } : v,
          ),
          missingRequired: result.missingRequired,
        };
      } catch (error) {
        if (error instanceof ProjectNotFoundError) return reply.code(404).send({ error: error.message });
        throw error;
      }
    },
  );
}
