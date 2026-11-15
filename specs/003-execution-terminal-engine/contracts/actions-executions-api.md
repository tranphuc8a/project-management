# Actions & Executions API Contract

Base URL: `http://127.0.0.1:<port>/api`.

## `GET /api/projects/:projectId/actions`

**Response `200`**: list of actions (full shape, see `data-model.md`), each including
`activeExecution` (the most recent non-terminal execution for that action, or `null`).

## `POST /api/projects/:projectId/actions`

**Request body**: action fields per `data-model.md` (only `name`, `category`, `command` required;
`arguments` defaults to `[]`).

**Response `201`**: the created action. **Response `409`**: duplicate name within the project.

## `PUT /api/actions/:id` / `DELETE /api/actions/:id`

Standard partial update / delete. Deleting an action that another action references in its
`preActionIds`/`postActionIds` is allowed; the referencing action simply skips a pre/post step
whose target no longer exists (logged as a warning in its execution output, not a hard failure —
this phase does not implement reference-integrity enforcement across actions' step lists).

## `POST /api/actions/:id/trigger`

Starts a new execution. If `requiresConfirmation` is `true` on the action, the frontend MUST have
obtained the developer's confirmation before calling this — the endpoint itself does not re-prompt
(FR-021 is a frontend UX requirement; this endpoint trusts the caller already satisfied it).

**Request body**: `{ "overrides"?: Record<string, string> }` — ad hoc environment overrides for
this one trigger, on top of the action's own configured overrides (highest precedence tier, same
`resolveEnvironment` semantics as Phase 2).

**Response `202`**: `{ "executionId": 42, "state": "pending" | "queued" }`.

**Response `409`**: `{ "error": "Build is already running" }` — a duplicate-in-progress conflict
(research.md); the response includes `"conflictingExecutionId"` so the frontend can link straight
to it.

## `POST /api/executions/:id/cancel`

**Response `200`**: `{ "cancelled": true }` if it was running/starting/queued/pending and is now
being terminated; `{ "cancelled": false, "reason": "already-terminal" }` if it had already reached
a terminal state (FR-006/US3 Scenario 3 — handled gracefully, not an error).

## `POST /api/executions/:id/rerun`

Creates a brand-new execution from the same action's *current* configuration (not a frozen copy of
what it was at the time of the original run — re-running always reflects the action's latest
saved settings). Same response shape as `trigger`.

## `GET /api/actions/:id/executions`

**Response `200`**: history list for one action, newest first:
```json
[
  {
    "id": 42, "state": "succeeded", "attemptNumber": 1, "exitCode": 0,
    "queuedAt": "...", "startedAt": "...", "endedAt": "...",
    "parentExecutionId": null, "retryOfExecutionId": null
  }
]
```

## `GET /api/executions/:id`

**Response `200`**: one execution's full detail plus its captured output:
```json
{
  "id": 42, "actionId": 7, "state": "succeeded", "exitCode": 0, "pid": null,
  "output": [
    { "seq": 1, "stream": "stdout", "text": "Building...", "createdAt": "..." },
    { "seq": 2, "stream": "stderr", "text": "warning: ...", "createdAt": "..." }
  ],
  "outputTruncated": false
}
```
`outputTruncated` is `true` when the stored output has already been trimmed by the ring-buffer cap
(data-model.md) — i.e. this is not the complete original output, only the retained tail of it.
Live output for a still-running execution streams over the WebSocket (`contracts/websocket-events.md`);
this endpoint's `output` reflects what has been persisted so far at request time.

## Search and filter (FR-015)

No backend endpoint. Search (substring or regex, with highlighting) and the stdout/stderr filter
run client-side over the retained output via `@xterm/addon-search`, since the frontend's buffer and
the persisted buffer are capped to the same line count (research.md "One rendering engine for both
execution output and terminals").
