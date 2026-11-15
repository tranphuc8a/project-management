import Fastify from "fastify";
import websocketPlugin from "@fastify/websocket";
import { host } from "./host/index.js";
import { initializeDatabase } from "./config/database.js";
import { ConfigRepository } from "./config/repository.js";
import { registerConfigRoutes } from "./api/config.js";
import { registerSystemRoutes } from "./api/system.js";
import { registerWebSocketGateway } from "./ws/gateway.js";
import { WsHub } from "./ws/hub.js";
import { ProjectRepository } from "./projects/repository.js";
import { registerProjectRoutes } from "./projects/routes.js";
import { EnvironmentRepository } from "./environments/repository.js";
import { registerEnvironmentRoutes } from "./environments/routes.js";
import { TerminalProfileRepository } from "./terminal-profiles/repository.js";
import { registerTerminalProfileRoutes } from "./terminal-profiles/routes.js";
import { ActionRepository } from "./actions/repository.js";
import { registerActionRoutes } from "./actions/routes.js";
import { ExecutionRepository } from "./executions/repository.js";
import { ExecutionEngine } from "./executions/engine.js";
import { reconcileInterruptedExecutions } from "./executions/reconcile.js";
import { registerExecutionRoutes } from "./executions/routes.js";
import { TerminalSessionRegistry } from "./terminals/sessions.js";
import { registerTerminalHandlers } from "./terminals/ws-handlers.js";
import { registerOriginGuard } from "./security/origin-guard.js";

const DEFAULT_PORT = 4317;

export async function buildServer(options: { port: number; extraOrigins?: string[] }) {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "info" },
  });
  registerOriginGuard(app, options);

  const db = initializeDatabase(host.fs);
  const configRepository = new ConfigRepository(db);
  const projectRepository = new ProjectRepository(db);
  const environmentRepository = new EnvironmentRepository(db);
  const terminalProfileRepository = new TerminalProfileRepository(db);
  const actionRepository = new ActionRepository(db);
  const executionRepository = new ExecutionRepository(db);

  // Before anything can trigger: executions left active by a previous backend
  // process can never progress (FR-012).
  const reconciled = reconcileInterruptedExecutions(executionRepository);
  if (reconciled > 0) app.log.warn(`Marked ${reconciled} interrupted execution(s) as failed`);

  const hub = new WsHub((message, error) => app.log.error({ err: error }, message));
  const engine = new ExecutionEngine({
    actions: actionRepository,
    executions: executionRepository,
    projects: projectRepository,
    environments: environmentRepository,
    config: configRepository,
    processHost: host.process,
    emit: (event) => hub.broadcast(event),
  });
  const terminals = new TerminalSessionRegistry({
    host,
    terminalProfiles: terminalProfileRepository,
    projects: projectRepository,
    send: (connectionId, event) => hub.sendTo(connectionId, event),
  });

  await app.register(websocketPlugin);

  registerConfigRoutes(app, configRepository);
  registerSystemRoutes(app, host);
  registerWebSocketGateway(app, hub);
  registerTerminalHandlers(hub, terminals);
  registerProjectRoutes(app, projectRepository, (projectId) => executionRepository.hasActiveForProject(projectId));
  registerEnvironmentRoutes(app, environmentRepository, projectRepository);
  registerTerminalProfileRoutes(app, terminalProfileRepository, host);
  registerActionRoutes(app, actionRepository, projectRepository, executionRepository);
  registerExecutionRoutes(app, engine, executionRepository);

  app.addHook("onClose", async () => {
    // Stop every process this backend started before the database goes away,
    // so none is left running untracked.
    await engine.shutdown();
    terminals.shutdown();
    db.close();
  });

  return app;
}

async function main() {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  // Comma-separated, for a frontend served from somewhere other than the defaults.
  const extraOrigins = (process.env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);
  const app = await buildServer({ port, extraOrigins });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void app.close().then(() => process.exit(0));
    });
  }

  try {
    // Bind to loopback only (Constitution I, V) — never 0.0.0.0 by default.
    await app.listen({ port, host: "127.0.0.1" });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}

const isEntryPoint = process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js");
if (isEntryPoint) {
  main();
}
