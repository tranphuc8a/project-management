import type { FastifyInstance } from "fastify";
import { ConfigRepository, ValidationError } from "../config/repository.js";

export function registerConfigRoutes(app: FastifyInstance, repository: ConfigRepository): void {
  app.get("/api/config", async () => {
    return repository.get();
  });

  app.put<{
    Body: {
      sidebarCollapsed?: boolean;
      bottomPanelSize?: number;
      defaultTerminalProfileId?: number | null;
    };
  }>("/api/config", async (request, reply) => {
    try {
      return repository.update(request.body ?? {});
    } catch (error) {
      if (error instanceof ValidationError) {
        return reply.code(400).send({ error: error.message });
      }
      throw error;
    }
  });
}
