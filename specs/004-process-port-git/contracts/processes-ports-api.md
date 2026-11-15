# Processes & Ports API Contract

Base URL `http://127.0.0.1:<port>/api`. All endpoints sit behind the Phase 3 Origin/Host guard.
Shapes of `ManagedProcess` and `PortEntry` are in data-model.md.

**Process identity**: every request that acts on a process sends `{ pid, startedAt }` exactly as a
snapshot reported them. The backend re-reads the process just before acting; if no process with
that PID and start time exists it answers `404 { code: "process-gone" }` and does nothing.

## Processes

### `GET /api/processes`

`200 { sampledAt, processes: ManagedProcess[] }` — root processes with nested `children`. Taken on
demand (CPU values are `null`: there is no previous sample). The live view uses the WebSocket
instead (below).

### `POST /api/processes/stop`

Body: `{ pid, startedAt, force?: boolean, confirm: true }`. `force: false` (default) is Stop
(graceful, then forced after 3 s); `force: true` is Kill.

- Execution's own process → the engine cancels the execution (ends **Cancelled**, FR-008).
- Terminal shell → the terminal session is closed (its tab shows "exited").
- Descendant or orphan → its process subtree is terminated directly.

Responses: `200 { terminated: number }` (processes in the subtree at the time) ·
`404 process-gone` · `403 { code: "not-managed" }` — the process is not managed, use the ports
flow (FR-013) · `428 { code: "confirmation-required" }` without `confirm: true` (same code as the
Git API) ·
`502 { code: "terminate-failed", message }` (e.g. "access denied" for another user's process).

### `POST /api/executions/:id/restart`

Body: `{ confirm: true, ignorePortConflicts?: boolean }`. Cancels the execution if it is active,
waits until it reaches a terminal state, then re-runs its action (FR-007). Same responses as
`POST /api/actions/:id/trigger` (`202 { executionId, state }`, `409` codes below).

## Ports

### `GET /api/ports`

`200 { sampledAt, ports: PortEntry[] }`, sorted by port number.

### `GET /api/ports/:port`

Availability check (FR-016). `200 { port, free: boolean, entry: PortEntry | null, suggestions:
number[] }` — `suggestions` lists up to 3 free ports above `port` (skipping below 1024) when it is
taken. `400` for a port outside 1–65535.

### `POST /api/ports/:port/terminate`

Body: `{ pid, startedAt, confirm: true, authorizeUnmanaged?: true }`. The process must currently
hold `:port`.

- Managed holder → same as `POST /api/processes/stop` (graceful).
- Unmanaged holder without `authorizeUnmanaged: true` → `403 { code:
  "unmanaged-requires-authorization" }`. With it, exactly that process is terminated — not the
  processes it started, which nobody named in the authorization (FR-020).

Other responses as for `stop`, plus `409 { code: "port-holder-changed" }` if `pid` no longer holds
the port.

## Actions (changes to the Phase 3 contract)

- Action shape gains `expectedPorts: number[]` (create/update/list), validated per data-model.md.
- `POST /api/actions/:id/trigger` and `POST /api/executions/:id/rerun` body gains
  `ignorePortConflicts?: boolean`. If any expected port is taken and the flag is not set:

  ```json
  409 {
    "code": "port-conflict",
    "error": "Port 3000 is in use by node.exe (PID 1234)",
    "conflicts": [{ "port": 3000, "entry": { "...": "PortEntry" } }],
    "suggestions": { "3000": [3001, 3002, 3003] }
  }
  ```

  No execution is created.
- The existing duplicate-in-progress `409` gains `"code": "duplicate-in-progress"` (it keeps
  `conflictingExecutionId`).

## WebSocket (extends `specs/003-*/contracts/websocket-events.md`)

### Client → Server

```json
{ "type": "monitor.subscribe", "topics": ["processes", "ports"] }
{ "type": "monitor.unsubscribe", "topics": ["ports"] }
```

Unknown topics are ignored. A disconnect ends all of that connection's subscriptions.

### Server → Client (only to subscribed connections)

```json
{ "type": "processes.snapshot", "sampledAt": 1794730000000, "processes": [] }
{ "type": "ports.snapshot", "sampledAt": 1794730000000, "ports": [] }
{ "type": "monitor.error", "topic": "processes", "message": "Process information is unavailable: …" }
```

Sent immediately after subscribing and then 3 s after the previous snapshot finished, while any
connection is subscribed. Each snapshot replaces the previous one (no diffs). With no
subscriptions the backend does not sample (FR-004, SC-010) — with two single looks outside that
rule, neither repeated on its own: one at startup when executions await the orphan check, and one
when a browser connects, so the first view does not wait for process information to start up
(research.md "Findings during implementation").

Command lines in `processes.snapshot` have secret-looking values masked (`--password=***`,
`https://user:***@host`).
