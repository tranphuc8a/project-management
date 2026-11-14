import type { FastifyInstance } from "fastify";
import type { HostAdapters } from "../host/types.js";

export const APP_VERSION = "0.1.0";

export function registerSystemRoutes(app: FastifyInstance, host: HostAdapters): void {
  app.get("/api/system/info", async () => {
    return {
      platform: host.shell.detectPlatform(),
      appVersion: APP_VERSION,
    };
  });
}
