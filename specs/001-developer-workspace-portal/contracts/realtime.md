# Realtime Contract — Developer Workspace Portal

**Baseline:** `docs/02-architecture.md` and `docs/04-api-contract.md`.

## Event envelope

Realtime messages use the versioned envelope:

```json
{
  "v": 1,
  "seq": 123,
  "ts": 1732000000000,
  "topic": "execution:execution-id",
  "type": "execution.state",
  "data": {}
}
```

`seq` increases within a topic. Clients track the last sequence per topic and request resumption after reconnect. If the requested events are no longer retained, the service sends a snapshot/resync signal and the client reloads the relevant state or output.

## Client messages

- Subscribe/unsubscribe to authorized topics.
- Resume a topic after a known sequence.
- Ping the local service.
- Send terminal input and resize events only for the corresponding authorized session.

## Server event families

| Topic | Event family | Purpose |
|---|---|---|
| `execution:{id}` | state, output, completion | Current state, separate stdout/stderr chunks, attempt/result metadata. |
| `terminal:{id}` | output, snapshot, exit | Interactive terminal output, reconnect scrollback, and exit status. |
| `system` | process update, port update, metrics, server hello | Host status, resource summaries, process/port changes, and backend identity. |
| `workflow:{id}` | run state, node state | Workflow progress and per-node outcome. |
| `notifications` | notification | New user-visible events. |

Execution output is batched at intervals no greater than 50 ms. Events include enough sequence information for clients to detect a gap. Resumed or replayed output must preserve channel identity and order.

## Recovery and privacy rules

- A backend boot identity change means the client must refresh server-backed state and report any lost terminal session.
- Reconnect must not trigger a new execution or terminate a running process.
- The service may replay retained events or send a snapshot; it must not claim complete history if output retention has truncated data.
- Secret environment values must not be sent in event payloads, terminal output metadata, or ordinary execution snapshots.
- Browser notification permission is separate from realtime delivery: events remain available in-app even if desktop delivery is denied.
