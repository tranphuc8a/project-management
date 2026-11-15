# Phase 1 Design: Data Model

## `actions`

| Column | Type | Constraints | Maps to |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | — |
| `project_id` | INTEGER | NOT NULL, REFERENCES `projects(id)` ON DELETE CASCADE | FR-001 |
| `name` | TEXT | NOT NULL | FR-001 |
| `description` | TEXT | NULL | FR-001 |
| `category` | TEXT | NOT NULL, one of the 14 named categories or `custom` | FR-002 |
| `command` | TEXT | NOT NULL (the executable) | FR-001, FR-024 |
| `arguments_json` | TEXT | NOT NULL DEFAULT `'[]'` (JSON array of strings — never a shell string) | FR-001, FR-024 |
| `working_directory` | TEXT | NULL (falls back to the project's working directory if unset) | FR-001 |
| `environment_profile_id` | INTEGER | NULL, REFERENCES `environment_profiles(id)` ON DELETE SET NULL | FR-001 |
| `env_overrides_json` | TEXT | NOT NULL DEFAULT `'{}'` (flat string→string, the "override" precedence tier from Phase 2's resolver) | FR-001 |
| `timeout_ms` | INTEGER | NULL (no timeout if unset) | FR-001, FR-007 |
| `allow_concurrent` | INTEGER | NOT NULL DEFAULT 1 — the brief's "execution mode". 1 = may run alongside other executions (within the concurrency limit). 0 = **exclusive**: it starts only when no other execution is running, and nothing else starts while it runs | FR-001, FR-008 |
| `pre_action_ids_json` | TEXT | NOT NULL DEFAULT `'[]'` (ordered JSON array of other `actions.id` in this project) | FR-001, FR-022 |
| `post_action_ids_json` | TEXT | NOT NULL DEFAULT `'[]'` | FR-001, FR-022 |
| `success_exit_codes_json` | TEXT | NOT NULL DEFAULT `'[0]'` (JSON array of integers counted as success) | FR-001 |
| `retry_count` | INTEGER | NOT NULL DEFAULT 0 | FR-001, FR-023 |
| `retry_delay_ms` | INTEGER | NOT NULL DEFAULT 0 | FR-001, FR-023 |
| `requires_confirmation` | INTEGER | NOT NULL DEFAULT 0 | FR-001, FR-021 |
| `created_at` / `updated_at` | TEXT (ISO-8601) | NOT NULL | — |

UNIQUE (`project_id`, `name`). `output_destination` from FR-001 is, in this phase, always "the
execution's own persisted output" (data-model.md `execution_output` below) — no alternate
destination (e.g. a file) is implemented yet, so no column is added for a choice that does not
exist; extending this column is additive if a later phase needs it.

## `executions`

| Column | Type | Constraints | Maps to |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | — |
| `action_id` | INTEGER | NOT NULL, REFERENCES `actions(id)` ON DELETE CASCADE | FR-005, FR-010 |
| `parent_execution_id` | INTEGER | NULL, REFERENCES `executions(id)` ON DELETE CASCADE (set for a pre/post-action's own execution, pointing at the execution that triggered it) | FR-022 |
| `retry_of_execution_id` | INTEGER | NULL, REFERENCES `executions(id)` ON DELETE SET NULL | FR-023 |
| `attempt_number` | INTEGER | NOT NULL DEFAULT 1 | FR-023 |
| `state` | TEXT | NOT NULL, CHECK IN (`pending`,`queued`,`starting`,`running`,`succeeded`,`failed`,`cancelled`,`timed_out`) | FR-004 |
| `pid` | INTEGER | NULL (set only while a live Process Handle exists; cleared once the execution reaches a terminal state) | FR-005 |
| `exit_code` | INTEGER | NULL | FR-010 |
| `queued_at` / `started_at` / `ended_at` | TEXT (ISO-8601) | NULL until reached | FR-010 |
| `cancel_requested` | INTEGER | NOT NULL DEFAULT 0 (distinguishes an operator-requested Cancelled from a Timed Out, both of which terminate the same way at the OS level) | FR-006, FR-007 |

No `created_at`/`updated_at` pair — `queued_at` already is the creation timestamp, and every other
timestamp column already records its own transition.

## `execution_output`

| Column | Type | Constraints | Maps to |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY AUTOINCREMENT | — |
| `execution_id` | INTEGER | NOT NULL, REFERENCES `executions(id)` ON DELETE CASCADE | FR-010 |
| `seq` | INTEGER | NOT NULL (monotonic per execution, assigned by the engine, not `AUTOINCREMENT`'s global id, so trimming old rows never creates a gap a client could misread as missing output mid-stream) | FR-003 |
| `stream` | TEXT | NOT NULL, CHECK IN (`stdout`,`stderr`) | FR-003, US1 Scenario 4 |
| `text` | TEXT | NOT NULL (one line, ANSI escape sequences preserved verbatim) | FR-013 |
| `created_at` | TEXT (ISO-8601) | NOT NULL | — |

UNIQUE (`execution_id`, `seq`). **Ring-buffer trim**: after inserting a new row, if the count of
rows for that `execution_id` exceeds the configured cap (default 5,000 — research.md "Output
retention"), the oldest rows beyond the cap are deleted. Trimming is by whole line, never a
partial line, so an ANSI sequence is never split (research.md).

## `app_configuration` (additive migration, continuing Phase 2's pattern)

One new column: `max_concurrent_executions INTEGER NOT NULL DEFAULT 4`, added via the same guarded
`PRAGMA table_info` check as Phase 2's `default_terminal_profile_id`.

## Terminal Session (in-memory only — no table)

Not persisted to SQLite at all, but **not** tied to a single WebSocket connection's lifetime
either (FR-025). While a session exists, the backend holds, in memory, independent of any socket:

```
{
  sessionId,              // client-generated
  pty: PtySession,
  terminalProfileId,
  cols, rows,
  outputTail: string,     // raw PTY output, RAM-only, capped at ~256 KB; when trimmed from the
                          //   front it advances to the next newline so a replay never starts
                          //   mid-escape-sequence (PTY output contains cursor movement, so it is
                          //   capped by size, not by "lines")
  ownerConnectionId,      // the current WS connection streaming to it, if any
  orphanTimer: Timeout | null, // armed when ownerConnectionId's socket disconnects
}
```

- A WS disconnect does **not** kill the PTY: it clears `ownerConnectionId`, arms `orphanTimer`
  (default 60s), and stops streaming (nothing is listening).
- `terminal.open` with that same `sessionId` on a new connection cancels `orphanTimer`, sets the
  new `ownerConnectionId`, replays `outputTail` as `terminal.output` events, then resumes live
  streaming.
- If `orphanTimer` fires with no reattach, or an explicit `terminal.close` arrives, the PTY is
  killed and the entry is removed.
- A full backend restart loses every session unconditionally (the whole in-memory registry is
  gone) — this is the one durability boundary this entity does not cross, unlike Execution
  history, which is why it has no table at all.

## State machine (FR-004)

```
pending → queued → starting → running → succeeded
                                       ↘ failed
                                       ↘ cancelled   (cancel_requested = 1, process terminated)
                                       ↘ timed_out   (cancel_requested = 1, process terminated by timeout)
```

`pending` and `queued` are distinguished only by whether a concurrency slot was immediately
available: an execution that could start right away still passes through `pending` for the
instant it takes to check the slot, but is never observably `queued` if one was free. `starting`
covers the window between "the engine decided to spawn" and "the OS process handle exists and has
a PID"; if `child_process.spawn` itself fails synchronously (e.g. ENOENT for a missing
executable), the execution goes directly from `starting` to `failed` without ever reaching
`running` (spec.md US1 Scenario 5).

## Reconciliation on startup (FR-012)

On backend start, after migrations and before accepting any trigger, the engine runs one pass:
every execution still in a non-terminal state is updated to `failed` with an explanatory output
line appended — `starting`/`running` ones because no live Process Handle exists for them anymore
(the in-memory map that would hold one was just created empty), and `pending`/`queued` ones because
the in-memory queue that would have started them is gone too (left alone, they would sit in
`queued` forever). This is a one-time pass, not an ongoing watcher.
