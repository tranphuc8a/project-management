import type { FastifyInstance } from "fastify";

/**
 * Binding to 127.0.0.1 keeps other machines out, but not other *websites*: any
 * page open in the developer's browser can send requests to localhost and open
 * WebSockets to it. With command execution and terminals behind this API, that
 * would let a web page run commands (Constitution V).
 *
 * - Host must name this server, which defeats DNS rebinding (an attacker's domain
 *   resolving to 127.0.0.1 still carries the attacker's hostname).
 * - Origin, when present, must be the app's own. Browsers always send it on
 *   cross-site requests and on every WebSocket handshake, and page scripts
 *   cannot forge it.
 *
 * Requests without an Origin (same-origin navigation, CLI tools, tests) are
 * allowed: a non-browser client on this machine can already run commands as
 * the user, so it is outside what this guard defends against.
 */
export interface OriginGuardOptions {
  port: number;
  /** Extra allowed origins, e.g. a dev server on another port. */
  extraOrigins?: string[];
}

export function allowedHostsFor(port: number): Set<string> {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
}

export function allowedOriginsFor(port: number, extraOrigins: string[] = []): Set<string> {
  const devServer = ["http://127.0.0.1:5173", "http://localhost:5173"];
  const self = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
  return new Set([...devServer, ...self, ...extraOrigins]);
}

export function registerOriginGuard(app: FastifyInstance, options: OriginGuardOptions): void {
  const hosts = allowedHostsFor(options.port);
  const origins = allowedOriginsFor(options.port, options.extraOrigins);

  // onRequest runs for WebSocket upgrades too, so a rejected handshake never opens.
  app.addHook("onRequest", async (request, reply) => {
    const host = request.headers.host?.toLowerCase();
    if (!host || !hosts.has(host)) {
      return reply.code(403).send({ error: "Forbidden: unexpected Host header" });
    }
    const origin = request.headers.origin;
    if (origin !== undefined && !origins.has(origin)) {
      return reply.code(403).send({ error: "Forbidden: cross-origin request" });
    }
  });
}
