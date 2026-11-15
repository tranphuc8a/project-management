import type { FastifyInstance } from "fastify";
import type { PortHost } from "../host/types.js";
import type { PortService } from "./ports.js";
import { NotManagedError, type ProcessControl } from "../processes/control.js";
import { parseTarget, sendControlError } from "../processes/routes.js";

interface TerminateBody {
  pid?: unknown;
  startedAt?: unknown;
  confirm?: unknown;
  authorizeUnmanaged?: unknown;
}

function parsePort(value: string): number | null {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : null;
}

/** contracts/processes-ports-api.md "Ports". */
export function registerPortRoutes(
  app: FastifyInstance,
  ports: PortService,
  portHost: PortHost,
  control: ProcessControl,
): void {
  app.get("/api/ports", async (_request, reply) => {
    try {
      return await ports.list();
    } catch (error) {
      return reply.code(503).send({ code: "unavailable", error: `Port information is unavailable: ${(error as Error).message}` });
    }
  });

  app.get<{ Params: { port: string } }>("/api/ports/:port", async (request, reply) => {
    const port = parsePort(request.params.port);
    if (port === null) return reply.code(400).send({ code: "invalid-argument", error: "port must be 1–65535" });
    return ports.check(port);
  });

  app.post<{ Params: { port: string }; Body: TerminateBody | undefined }>(
    "/api/ports/:port/terminate",
    async (request, reply) => {
      const port = parsePort(request.params.port);
      const body = request.body ?? {};
      const target = parseTarget(body);
      if (port === null || !target) {
        return reply.code(400).send({ code: "invalid-argument", error: "a valid port, pid and startedAt are required" });
      }
      if (body.confirm !== true) {
        return reply.code(428).send({ code: "confirmation-required", error: "Terminating a process needs confirmation" });
      }
      const sockets = await portHost.listListening();
      if (!sockets.some((s) => s.port === port && s.pid === target.pid)) {
        return reply.code(409).send({ code: "port-holder-changed", error: `PID ${target.pid} no longer holds port ${port}` });
      }
      try {
        return await control.stop(target, { force: false });
      } catch (error) {
        if (!(error instanceof NotManagedError)) return sendControlError(error, reply);
        if (body.authorizeUnmanaged !== true) {
          return reply.code(403).send({
            code: "unmanaged-requires-authorization",
            error: "The portal did not start this process; terminating it needs explicit authorization",
          });
        }
        try {
          return await control.terminateUnmanaged(target);
        } catch (unmanagedError) {
          return sendControlError(unmanagedError, reply);
        }
      }
    },
  );
}
