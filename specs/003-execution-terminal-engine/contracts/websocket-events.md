# Phase 3 WebSocket Contract (extends Phase 1's `/ws`)

Same single socket, same `server.hello` handshake and liveness ping from Phase 1. This phase adds
new `type` values to the same message stream, plus the **first** client→server messages on this
socket (Phase 1 reserved exactly this extension point).

## Server → Client

### `execution.state`
Sent whenever an execution's state changes. Carries the full execution record (same fields as
`GET /api/executions/:id` minus `output`), so a client can update any list without refetching.
```json
{ "type": "execution.state", "executionId": 42, "id": 42, "actionId": 7, "parentExecutionId": null,
  "retryOfExecutionId": null, "attemptNumber": 1, "state": "running", "pid": 5821, "exitCode": null,
  "queuedAt": "…", "startedAt": "…", "endedAt": null, "cancelRequested": false }
```
**Missed events**: the client re-reads `GET /api/executions` after every (re)connect, so state
changes that happened while it was disconnected (or before the page loaded) are recovered.

### `execution.output`
Sent for each new output line as it is produced (and persisted — `seq` matches the stored row).
```json
{ "type": "execution.output", "executionId": 42, "seq": 17, "stream": "stdout", "text": "Compiling src/index.ts" }
```

### `terminal.output`
```json
{ "type": "terminal.output", "sessionId": "a1b2-...", "data": "\u001b[32m$ \u001b[0m" }
```
`data` is the raw string `node-pty`'s `onData` delivered — JSON string escaping handles control
characters and Unicode; no base64/binary framing is used (research.md).

On reattach the server sends the buffered tail as one `terminal.output` with **`"replay": true`**.
The client must not answer terminal queries found in replayed data (e.g. "report device
attributes", `ESC[c`): they were already answered when first sent, and xterm's automatic reply
would otherwise be forwarded as `terminal.input` and land in the live command line as typed text
(observed during browser verification, research.md "Replayed terminal queries").

### `terminal.exit`
```json
{ "type": "terminal.exit", "sessionId": "a1b2-...", "exitCode": 0, "signal": null }
```

### `terminal.error`
```json
{ "type": "terminal.error", "sessionId": "a1b2-...", "message": "\"WSL\" uses a shell that is not available on this platform" }
```
Sent instead of starting a session when it cannot be opened (unknown terminal profile, a shell
with no equivalent on this platform, an executable that fails to launch). No PTY is created.

## Handshake security

The WebSocket upgrade passes through the same Origin/Host guard as REST
(`contracts/actions-executions-api.md` → "Security"): a handshake from a foreign `Origin`, or with
a `Host` that is not this server, is refused with `403` before any session can exist.

## Client → Server

### `terminal.open`
```json
{ "type": "terminal.open", "sessionId": "a1b2-...", "terminalProfileId": 3, "cols": 120, "rows": 30 }
```
`sessionId` is generated client-side (a UUID) so the frontend can reference it before the server
responds, and so it can be reused across a reconnect (see "Reconnection" below).

- **New `sessionId`**: the server spawns a PTY using that terminal profile's
  shell/executable/args/cwd/env (Phase 2's `TerminalProfile`) and begins emitting
  `terminal.output` for it. If `terminalProfileId` is omitted, the server uses the platform's
  default shell (`ShellDetector`'s own default).
- **Existing `sessionId` still within its reconnect grace period** (FR-025): the server attaches
  this connection to the already-running PTY instead of creating a new one, replays its buffered
  output tail as `terminal.output` events, and resumes streaming — the developer's shell process,
  cwd, and running command are unaffected.
- **Existing `sessionId` whose grace period has elapsed**: treated as a new session (the original
  PTY is already gone).

### Reconnection
A terminal session is not torn down the instant its WebSocket connection drops — it survives for
a grace period (default 60s) independent of any connection, per FR-025/data-model.md. The
frontend's reconnect flow (Phase 1's `RealtimeClient`) re-sends `terminal.open` with each
still-tracked `sessionId` as soon as the socket reconnects, so a page refresh or brief network blip
resumes the same shell session rather than losing it.

### `terminal.input`
```json
{ "type": "terminal.input", "sessionId": "a1b2-...", "data": "ls\r" }
```
Written directly to the PTY's stdin, including control characters (e.g. `\u0003` for Ctrl+C) —
the PTY and the real shell process interpret it exactly as a native terminal would (FR-017).

### `terminal.resize`
```json
{ "type": "terminal.resize", "sessionId": "a1b2-...", "cols": 140, "rows": 35 }
```

### `terminal.close`
```json
{ "type": "terminal.close", "sessionId": "a1b2-..." }
```
Explicitly, immediately kills the PTY and removes it from the in-memory session registry — this is
the developer deliberately closing a tab, distinct from a mere disconnect (which instead starts
the reconnect grace period described under `terminal.open` → "Reconnection" above).
