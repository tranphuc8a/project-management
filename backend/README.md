# Developer Workspace Portal — Backend (Phase 1 + Phase 2)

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

## What's here

### Phase 1 — Foundation & Design System

- `src/host/` — cross-platform host abstraction (Constitution III): `ShellDetector` and `FsHost`
  are implemented for Windows + Linux; `ProcessHost`, `PtyHost`, `PortHost` are typed stubs for
  later phases.
- `src/config/database.ts` + `src/config/migrations.ts` — the single shared `node:sqlite` handle
  every repository reads/writes through, and the additive-only schema migrations run against it.
- `src/config/repository.ts` — the persisted shell/app configuration singleton.
- `src/api/` — `GET/PUT /api/config`, `GET /api/system/info`.
- `src/ws/gateway.ts` — WebSocket `server.hello` handshake + liveness ping.

### Phase 2 — Project & Environment Management

- `src/projects/` — Project CRUD (`repository.ts`), REST routes (`routes.ts`), and
  `detection/` — one read-only, pure function per ecosystem (Java/Maven, Java/Gradle, .NET,
  Node, Python, Go, Rust, Docker) plus `.git/HEAD`/`.git/config` parsing, never executing a
  package manager, build tool, or `git` itself.
- `src/environments/` — environment profiles and variables (`repository.ts`), 4-tier precedence
  resolution (`resolve.ts`: system < project default < active profile < override), and a
  hand-written `.env` parser/serializer (`dotenv.ts`).
- `src/terminal-profiles/` — terminal profile CRUD as pure configuration; `shellAvailable` is
  computed per-request via the host abstraction's `ShellDetector.isShellAvailable`, never stored.
- `src/host/path-lookup.ts` — the shared PATH-scan helper the Windows/Linux adapters use for
  shell-availability checks.

See `../specs/001-foundation-design-system/` and `../specs/002-project-environment-management/`
for the full specs, plans, and contracts.
