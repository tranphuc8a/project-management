# Developer Workspace Portal — Backend (Phase 1)

Node.js + TypeScript + Fastify backend. Binds to `127.0.0.1` only; no admin/root required.

## Setup

```bash
npm install
```

## Run

```bash
npm run dev     # tsx watch, listens on 127.0.0.1:4317 by default (PORT env var to override)
```

## Test

```bash
npm test        # Vitest: unit + integration
```

## What's here (Phase 1 scope)

- `src/host/` — cross-platform host abstraction (Constitution III): `ShellDetector` and `FsHost`
  are implemented for Windows + Linux; `ProcessHost`, `PtyHost`, `PortHost` are typed stubs for
  later phases.
- `src/config/repository.ts` — SQLite-backed singleton `ApplicationConfiguration`.
- `src/api/` — `GET/PUT /api/config`, `GET /api/system/info`.
- `src/ws/gateway.ts` — WebSocket `server.hello` handshake + liveness ping.

See `../specs/001-foundation-design-system/` for the full spec, plan, and contracts.
