import type { FastifyInstance, FastifyReply } from "fastify";
import { toDto, type ProcessService } from "./service.js";
import {
  NotManagedError,
  ProcessGoneError,
  TerminateFailedError,
  type ProcessControl,
  type ProcessTarget,
} from "./control.js";

interface StopBody {
  pid?: unknown;
  startedAt?: unknown;
  force?: unknown;
  confirm?: unknown;
}

/** contracts/processes-ports-api.md "Processes". */
export function registerProcessRoutes(app: FastifyInstance, processes: ProcessService, control: ProcessControl): void {
  app.get("/api/processes", async (_request, reply) => {
    try {
      const view = await processes.inspect();
      return { sampledAt: view.sampledAt, processes: view.trees.map((tree) => toDto(tree)) };
    } catch (error) {
      return reply.code(503).send({ code: "unavailable", error: `Process information is unavailable: ${(error as Error).message}` });
    }
  });

  app.post<{ Body: StopBody | undefined }>("/api/processes/stop", async (request, reply) => {
    const body = request.body ?? {};
    const target = parseTarget(body);
    if (!target) return reply.code(400).send({ code: "invalid-argument", error: "pid and startedAt are required" });
    if (body.confirm !== true) {
      return reply.code(428).send({ code: "confirmation-required", error: "Stopping a process needs confirmation" });
    }
    try {
      return await control.stop(target, { force: body.force === true });
    } catch (error) {
      return sendControlError(error, reply);
    }
  });
}

export function parseTarget(body: { pid?: unknown; startedAt?: unknown }): ProcessTarget | null {
  const { pid, startedAt } = body;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return null;
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return null;
  return { pid, startedAt };
}

export function sendControlError(error: unknown, reply: FastifyReply) {
  if (error instanceof ProcessGoneError) return reply.code(404).send({ code: "process-gone", error: error.message });
  if (error instanceof NotManagedError) return reply.code(403).send({ code: "not-managed", error: error.message });
  if (error instanceof TerminateFailedError) {
    return reply.code(502).send({ code: "terminate-failed", error: error.message, remaining: error.remaining });
  }
  throw error;
}
