import type { FastifyInstance } from "fastify";
import {
  DuplicateNameError,
  NotFoundError,
  TerminalProfileRepository,
  ValidationError,
  type TerminalProfile,
  type TerminalProfileInput,
  type TerminalProfileUpdateInput,
} from "./repository.js";
import type { HostAdapters } from "../host/types.js";

function withAvailability(profile: TerminalProfile, host: HostAdapters) {
  return { ...profile, shellAvailable: host.shell.isShellAvailable(profile.shell) };
}

export function registerTerminalProfileRoutes(
  app: FastifyInstance,
  repository: TerminalProfileRepository,
  host: HostAdapters,
): void {
  app.get("/api/terminal-profiles", async () =>
    repository.list().map((p) => withAvailability(p, host)),
  );

  app.get<{ Params: { id: string } }>("/api/terminal-profiles/:id", async (request, reply) => {
    try {
      return withAvailability(repository.get(Number(request.params.id)), host);
    } catch (error) {
      if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
      throw error;
    }
  });

  app.post<{ Body: TerminalProfileInput }>("/api/terminal-profiles", async (request, reply) => {
    try {
      const profile = repository.create(request.body);
      return reply.code(201).send(withAvailability(profile, host));
    } catch (error) {
      if (error instanceof DuplicateNameError) return reply.code(409).send({ error: error.message });
      if (error instanceof ValidationError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  app.put<{ Params: { id: string }; Body: TerminalProfileUpdateInput }>(
    "/api/terminal-profiles/:id",
    async (request, reply) => {
      try {
        const profile = repository.update(Number(request.params.id), request.body);
        return withAvailability(profile, host);
      } catch (error) {
        if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
        if (error instanceof DuplicateNameError) return reply.code(409).send({ error: error.message });
        if (error instanceof ValidationError) return reply.code(400).send({ error: error.message });
        throw error;
      }
    },
  );

  app.delete<{ Params: { id: string } }>("/api/terminal-profiles/:id", async (request, reply) => {
    try {
      repository.delete(Number(request.params.id));
      return reply.code(204).send();
    } catch (error) {
      if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
      throw error;
    }
  });
}
