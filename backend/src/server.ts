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
import { ProcessService } from "./processes/service.js";
import { ProcessControl } from "./processes/control.js";
import { MonitorSampler } from "./processes/sampler.js";
import { registerProcessRoutes } from "./processes/routes.js";
import { registerMonitorHandlers } from "./monitor/ws-handlers.js";
import { PortService } from "./ports/ports.js";
import { registerPortRoutes } from "./ports/routes.js";
import { GitRunner } from "./git/runner.js";
import { GitService } from "./git/service.js";
import { registerGitRoutes } from "./git/routes.js";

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
  const processes = new ProcessService({
    processHost: host.process,
    engine,
    terminals,
    executions: executionRepository,
    actions: actionRepository,
    projects: projectRepository,
  });
  const processControl = new ProcessControl({ processes, processHost: host.process, engine, terminals });
  const ports = new PortService({ portHost: host.ports, processes, actions: actionRepository });
  const git = new GitService(new GitRunner(host.process), projectRepository, (event) => hub.broadcast(event));
  const sampler = new MonitorSampler({
    processes,
    ports: (view) => ports.entries(view),
    send: (connectionId, event) => hub.sendTo(connectionId, event),
    log: (message, error) => app.log.error({ err: error }, message),
  });

  // Processes left running by executions that ended or were interrupted are
  // looked for once now, so they show up as orphaned without waiting for
  // someone to open the process view (US2).
  if (executionRepository.listOrphanCandidates().length > 0) {
    void processes.inspect().catch((error: Error) => app.log.warn(`Orphan check skipped: ${error.message}`));
  }

  await app.register(websocketPlugin);

  registerConfigRoutes(app, configRepository);
  registerSystemRoutes(app, host);
  registerWebSocketGateway(app, hub);
  registerTerminalHandlers(hub, terminals);
  registerMonitorHandlers(hub, sampler);
  hub.onConnect(() => processes.warmUp());
  registerProjectRoutes(app, projectRepository, (projectId) => executionRepository.hasActiveForProject(projectId));
  registerEnvironmentRoutes(app, environmentRepository, projectRepository);
  registerTerminalProfileRoutes(app, terminalProfileRepository, host);
  registerActionRoutes(app, actionRepository, projectRepository, executionRepository);
  registerExecutionRoutes(app, engine, executionRepository, async (actionId) => {
    const action = actionRepository.find(actionId);
    return action ? ports.conflicts(action.expectedPorts) : null;
  });
  registerProcessRoutes(app, processes, processControl);
  registerPortRoutes(app, ports, host.ports, processControl);
  registerGitRoutes(app, git);

  app.addHook("onClose", async () => {
    sampler.stop();
    // Stop every process this backend started before the database goes away,
    // so none is left running untracked.
    await engine.shutdown();
    terminals.shutdown();
    host.process.dispose();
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
