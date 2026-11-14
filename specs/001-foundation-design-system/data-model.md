# Phase 1 Data Model: Foundation & Design System

## ApplicationConfiguration (persisted)

The single persisted entity for this phase. A singleton row — Phase 1 has exactly one local user
and one configuration, so there is no `user_id`/`workspace_id` foreign key yet; later phases that
introduce profiles/workspaces will extend this table rather than this phase inventing a
multi-tenant shape it cannot yet justify.

**SQLite table**: `app_configuration`

| Column | Type | Constraints | Maps to |
|---|---|---|---|
| `id` | INTEGER | PRIMARY KEY, fixed value `1` (singleton) | — |
| `sidebar_collapsed` | INTEGER (0/1, boolean) | NOT NULL, DEFAULT `0` | FR-003, US3 Scenario 1 |
| `bottom_panel_size` | INTEGER | NOT NULL, DEFAULT `240` (px), CHECK `bottom_panel_size >= 0` | FR-003, US3 Scenario 2 |
| `updated_at` | TEXT (ISO-8601) | NOT NULL, set on every write | operational — lets later diagnostics show when config last changed |

**Validation rules**:
- `bottom_panel_size` must be a non-negative integer; the backend clamps/rejects negative values
  rather than persisting them (defends the restore-on-restart guarantee in SC-003 against a
  corrupt write).
- Row `id = 1` is the only row this phase ever reads or writes. If no row exists (true first run,
  FR-009), the backend inserts the default row on first read rather than erroring.

**State transitions**: none — this is plain CRUD-on-a-singleton, not a state machine entity.
Constitution VI's state-machine requirement applies to execution instances, which do not exist
yet in this phase.

**Recovery behavior** (Edge Cases in spec.md): if the SQLite file is missing, empty, or the row is
absent/corrupt, the backend MUST fall back to in-memory defaults for that request rather than
throwing, and MUST attempt to (re)write a valid default row. The application must never fail to
start because of a bad configuration file.

## ConnectionState (transient, frontend-only)

Not persisted. Held in the frontend's Zustand store; recomputed from the WebSocket client's own
observed state on every page load. Values: `connecting | connected | reconnecting | disconnected`.
Drives the status bar indicator (FR-004).

## ModulePlaceholder (static manifest, not database-backed)

Not an entity with instances — a fixed, in-code manifest array of the 11 module destinations
(Overview, Projects, Workspaces, Executions, Terminals, Processes, Ports, Repositories,
Environments, Workflows, Settings), each with `{ id, label, icon, route }`. Defined once in
`frontend/src/modules/manifest.ts` and consumed by both the sidebar and the router, so adding a
12th destination later is one manifest entry (Constitution IV), not a new hardcoded route.
