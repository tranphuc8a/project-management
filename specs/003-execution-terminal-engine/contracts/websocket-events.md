# Phase 3 WebSocket Contract (extends Phase 1's `/ws`)

Same single socket, same `server.hello` handshake and liveness ping from Phase 1. This phase adds
new `type` values to the same message stream, plus the **first** client→server messages on this
socket (Phase 1 reserved exactly this extension point).

## Server → Client

### `execution.state`
Sent whenever an execution's state changes.
```json
{ "type": "execution.state", "executionId": 42, "state": "running", "pid": 5821, "exitCode": null }
```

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

### `terminal.exit`
```json
{ "type": "terminal.exit", "sessionId": "a1b2-...", "exitCode": 0, "signal": null }
```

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
