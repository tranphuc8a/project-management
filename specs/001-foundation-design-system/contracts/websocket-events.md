# Phase 1 WebSocket Contract

Endpoint: `ws://127.0.0.1:<port>/ws` (same loopback-only backend). This phase defines only the
connection lifecycle; later phases add their own event types to this same socket rather than
opening a second channel per module (Constitution III/IV — one realtime channel, module-specific
event *types*, not module-specific *sockets*).

## Server → Client events

All messages are JSON with a `type` discriminant.

### `server.hello`
Sent once, immediately after the WebSocket connection is accepted.
```json
{ "type": "server.hello", "appVersion": "0.1.0" }
```
The frontend transitions its `ConnectionState` from `connecting` to `connected` on receipt of this
event — not merely on the socket's `open` event — so a TCP-level connect that never completes an
application handshake does not falsely report "connected."

### Liveness
Liveness uses native WebSocket ping/pong control frames (not an application-level event) sent by
the server every 15 seconds. If the client does not observe a pong-equivalent liveness signal
within 30 seconds, it transitions `ConnectionState` to `reconnecting` and begins exponential-backoff
reconnection attempts (starting at 1s, capped at 10s). On a successful new connection and a fresh
`server.hello`, state returns to `connected` (FR-004, FR-010, SC-005).

## Client → Server events

None required in this phase. The contract is intentionally one-directional (server push only) for
Phase 1; later phases (e.g., terminal input, execution cancellation) will add client → server event
types to this same socket.

## Reconnection contract

- The frontend owns reconnection; the backend does not need to track per-client reconnection
  state in this phase (no subscriptions exist yet to replay).
- A backend restart simply closes the socket; the frontend's standard reconnect loop above handles
  it identically to a transient network blip — there is no special "backend restarted" event in
  this phase, satisfying FR-010 without new protocol surface.
