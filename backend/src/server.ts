import Fastify from "fastify";
import websocketPlugin from "@fastify/websocket";
import { host } from "./host/index.js";
import { initializeDatabase } from "./config/database.js";
import { ConfigRepository } from "./config/repository.js";
import { registerConfigRoutes } from "./api/config.js";
import { registerSystemRoutes } from "./api/system.js";
import { registerWebSocketGateway } from "./ws/gateway.js";
import { ProjectRepository } from "./projects/repository.js";
import { registerProjectRoutes } from "./projects/routes.js";
import { EnvironmentRepository } from "./environments/repository.js";
import { registerEnvironmentRoutes } from "./environments/routes.js";
import { TerminalProfileRepository } from "./terminal-profiles/repository.js";
import { registerTerminalProfileRoutes } from "./terminal-profiles/routes.js";

const DEFAULT_PORT = 4317;

export async function buildServer() {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "info" },
  });

  const db = initializeDatabase(host.fs);
  const configRepository = new ConfigRepository(db);
  const projectRepository = new ProjectRepository(db);
  const environmentRepository = new EnvironmentRepository(db);
  const terminalProfileRepository = new TerminalProfileRepository(db);

  await app.register(websocketPlugin);

  registerConfigRoutes(app, configRepository);
  registerSystemRoutes(app, host);
  registerWebSocketGateway(app);
  registerProjectRoutes(app, projectRepository);
  registerEnvironmentRoutes(app, environmentRepository, projectRepository);
  registerTerminalProfileRoutes(app, terminalProfileRepository, host);

  app.addHook("onClose", async () => {
    db.close();
  });

  return app;
}

async function main() {
  const app = await buildServer();
  const port = Number(process.env.PORT ?? DEFAULT_PORT);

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
