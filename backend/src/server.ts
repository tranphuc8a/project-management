import Fastify from "fastify";
import websocketPlugin from "@fastify/websocket";
import { host } from "./host/index.js";
import { ConfigRepository } from "./config/repository.js";
import { registerConfigRoutes } from "./api/config.js";
import { registerSystemRoutes } from "./api/system.js";
import { registerWebSocketGateway } from "./ws/gateway.js";

const DEFAULT_PORT = 4317;

export async function buildServer() {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "info" },
  });

  const repository = new ConfigRepository(host.fs);

  await app.register(websocketPlugin);

  registerConfigRoutes(app, repository);
  registerSystemRoutes(app, host);
  registerWebSocketGateway(app);

  app.addHook("onClose", async () => {
    repository.close();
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
