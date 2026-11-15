import type { FastifyInstance, FastifyReply } from "fastify";
import { DuplicateInProgressError, type ExecutionEngine } from "./engine.js";
import { NotFoundError, isTerminalState, type ExecutionRepository } from "./repository.js";
import { NotFoundError as ActionNotFoundError } from "../actions/repository.js";

const MAX_LIST_LIMIT = 200;
const RESTART_STOP_TIMEOUT_MS = 15_000;

export function registerExecutionRoutes(
  app: FastifyInstance,
  engine: ExecutionEngine,
  executions: ExecutionRepository,
): void {
  function handleStartError(error: unknown, reply: FastifyReply) {
    if (error instanceof DuplicateInProgressError) {
      return reply.code(409).send({
        code: "duplicate-in-progress",
        error: error.message,
        conflictingExecutionId: error.conflictingExecutionId,
      });
    }
    if (error instanceof ActionNotFoundError || error instanceof NotFoundError) {
      return reply.code(404).send({ error: error.message });
    }
    throw error;
  }

  app.post<{ Params: { id: string }; Body: { overrides?: Record<string, string> } | undefined }>(
    "/api/actions/:id/trigger",
    async (request, reply) => {
      const overrides = request.body?.overrides ?? {};
      if (typeof overrides !== "object" || !Object.values(overrides).every((v) => typeof v === "string")) {
        return reply.code(400).send({ error: "overrides must be an object of string values" });
      }
      try {
        const execution = engine.trigger(Number(request.params.id), overrides);
        return reply.code(202).send({ executionId: execution.id, state: execution.state });
      } catch (error) {
        return handleStartError(error, reply);
      }
    },
  );

  app.post<{ Params: { id: string } }>("/api/executions/:id/rerun", async (request, reply) => {
    try {
      const execution = engine.rerun(Number(request.params.id));
      return reply.code(202).send({ executionId: execution.id, state: execution.state });
    } catch (error) {
      return handleStartError(error, reply);
    }
  });

  /** Stop (if still running), wait until it has really ended, then run the action again (FR-007). */
  app.post<{ Params: { id: string }; Body: { confirm?: boolean } | undefined }>(
    "/api/executions/:id/restart",
    async (request, reply) => {
      if (request.body?.confirm !== true) {
        return reply.code(428).send({ code: "confirmation-required", error: "Restarting needs confirmation" });
      }
      const executionId = Number(request.params.id);
      try {
        if (!isTerminalState(executions.get(executionId).state)) {
          engine.cancel(executionId);
          const deadline = Date.now() + RESTART_STOP_TIMEOUT_MS;
          while (!isTerminalState(executions.get(executionId).state)) {
            if (Date.now() > deadline) {
              return reply.code(409).send({ code: "still-stopping", error: "The current run has not stopped yet" });
            }
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
        const execution = engine.rerun(executionId);
        return reply.code(202).send({ executionId: execution.id, state: execution.state });
      } catch (error) {
        return handleStartError(error, reply);
      }
    },
  );

  app.post<{ Params: { id: string } }>("/api/executions/:id/cancel", async (request, reply) => {
    try {
      return engine.cancel(Number(request.params.id));
    } catch (error) {
      if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
      throw error;
    }
  });

  app.get<{ Querystring: { limit?: string } }>("/api/executions", async (request) => {
    const limit = Math.min(Math.max(Number(request.query.limit) || 50, 1), MAX_LIST_LIMIT);
    return executions.listRecent(limit);
  });

  app.get<{ Params: { id: string } }>("/api/executions/:id", async (request, reply) => {
    try {
      const execution = executions.get(Number(request.params.id));
      const { lines, truncated } = executions.getOutput(execution.id);
      return { ...execution, output: lines, outputTruncated: truncated };
    } catch (error) {
      if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message });
      throw error;
    }
  });

  app.get<{ Params: { id: string } }>("/api/actions/:id/executions", async (request) => {
    return executions.listByAction(Number(request.params.id));
  });
}
