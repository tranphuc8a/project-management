# Developer Workspace Portal — Backend (Phases 1–4)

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
  are implemented for Windows + Linux; `ProcessHost`, `PtyHost`, `PortHost` were typed stubs
  (Phase 3 implemented the first two; `PortHost` is still a stub).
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
  shell-availability checks (and, from Phase 3, for resolving an action's command before it is
  spawned).

### Phase 3 — Execution & Terminal Engine

- `src/actions/` — Action definitions per project (command + argv array, cwd, environment profile,
  overrides, timeout, retry, pre/post-actions, confirmation flag). Every category (Build, Test,
  Docker Start, ...) is plain configuration; nothing is special-cased.
- `src/executions/engine.ts` — the execution state machine (pending → queued → starting → running
  → succeeded/failed/cancelled/timed_out), a FIFO queue capped by `maxConcurrentExecutions`
  (Settings, default 4), `409` for a duplicate trigger of a running action, timeouts, retries,
  and pre/post steps. Output is persisted line by line in a 5000-line ring buffer per execution.
- `src/executions/reconcile.ts` — on startup, executions left active by a previous backend run are
  marked failed. Their old PIDs are never killed: after a restart the PID may belong to an
  unrelated process (Constitution I).
- `src/terminals/` — real PTY sessions (`node-pty`) over the WebSocket. A session outlives its
  connection for 60s, so a page refresh reattaches to the same shell and replays its recent output.
- `src/host/{windows,linux}/` — `ProcessHost` and `PtyHost` are now real. Windows spawns through
  `cross-spawn` and terminates with `taskkill /T /F`; Linux uses a process group, SIGTERM, then
  SIGKILL.
- `src/ws/hub.ts` — one WebSocket for everything: broadcast execution events, per-connection
  terminal traffic, and client→server message handlers.
- `src/security/origin-guard.ts` — rejects requests whose `Host` is not this server or whose
  `Origin` is not the app's own (see below).

**Why `cross-spawn`**: commands are always argv arrays, never shell strings (Constitution V). But
on Windows `npm`, `mvn`, `gradlew` and similar are `.cmd` shims, which Node refuses to start
without a shell. `cross-spawn` runs those through `cmd.exe` with each argument escaped, and runs
`.exe` files directly. That escaping is easy to get wrong and is a command-injection surface, so
it is not hand-written here.

**`node-pty` is a native module.** It installed from a prebuilt binary on the Windows/Node 24
machine it was developed on. On a machine with no matching prebuilt binary, `npm install` will try
to compile it and needs a C++ toolchain. Report that as an environment gap; don't work around it.

**Security.** Binding to `127.0.0.1` does not protect against other websites open in the same
browser, which can send requests and open WebSockets to localhost. Because this backend runs
commands and drives a real shell, every request and WebSocket handshake must carry a matching
`Host` and, if present, an allowed `Origin`, or it gets `403`. Allowed origins are the Vite dev
server (`http://127.0.0.1:5173`, `http://localhost:5173`) and the backend's own origin. To serve
the UI from somewhere else, list it in `ALLOWED_ORIGINS` (comma-separated):

```bash
ALLOWED_ORIGINS=http://127.0.0.1:3000 npm run dev
```

Verified on Windows only; the Linux adapter is untested (see
`../specs/003-execution-terminal-engine/quickstart.md`).

### Phase 4 — Process, Port & Git Management

- `src/host/` — `ProcessHost.snapshot()` lists every process with parent PID, command line, start
  time, CPU time and memory; `PortHost.listListening()` lists listening TCP sockets with their
  owner. Windows: one long-lived PowerShell session querying `Win32_Process` (`cim-session.ts`) and
  `netstat -ano` (`netstat.ts`, recognizing listeners by address because the state text is
  translated). Linux: `/proc` and `/proc/net/tcp*`.
- A process is identified by **PID + start time**, never PID alone: PIDs are reused.
  `host/process-tree.ts` only counts a child that started after its parent.
- **Windows termination no longer uses `taskkill /T`**, which also reaches unrelated processes
  whose dead parent's PID was reused. The process the portal spawned is killed at once; its
  descendants come from a snapshot (named as parent, started while it ran).
- `src/processes/` — managed trees (actions, terminal shells, their descendants), orphans (left by
  an ended execution or a backend restart; found again after a restart), Stop/Kill/Restart, and a
  sampler that pushes `processes.snapshot` / `ports.snapshot` every 3 s **only while someone is
  subscribed**.
- `src/ports/` — ports grouped with their holders and the actions that expect them; availability
  and free-port suggestions; actions with `expectedPorts` get `409 port-conflict` before anything
  is spawned. A process the portal did not start can be terminated only with explicit
  authorization from the Ports view, and then only that process.
- `src/git/` — the `git` CLI (2.25+) with argument lists only, no prompts of any kind (no terminal
  prompt and no askpass program; credential helpers still run), one operation per repository, and
  a `428` listing what would be lost before anything destructive. Force push uses
  `--force-with-lease` on the remote commit the developer saw.
- `src/security/redact.ts` — passwords and tokens in URLs and secret-looking options are masked in
  Git output, remote URLs and process command lines.

**PowerShell on Windows.** Process information comes from PowerShell, and starting it takes
seconds on a busy machine. So the session starts when a browser connects (one look), stays ready
while an action runs (Cancel must not wait), and closes after 5 minutes unused. It uses no CPU
while idle. If PowerShell is unavailable, the process views say so, and Windows Cancel/Stop
terminates only the action's own process.

`DWP_DATA_DIR` overrides the data folder — the end-to-end tests use it to run a separate instance:

```bash
DWP_DATA_DIR=/tmp/portal-test PORT=4327 npm run dev
```

Verified on Windows; the Linux process, port and termination adapters are unit-tested against
sample `/proc` text only (see `../specs/004-process-port-git/quickstart.md`).

See `../specs/001-foundation-design-system/`, `../specs/002-project-environment-management/`,
`../specs/003-execution-terminal-engine/` and `../specs/004-process-port-git/` for the full specs,
plans, and contracts.
