# Terminal Profiles API Contract

Base URL: `http://127.0.0.1:<port>/api`.

## `GET /api/terminal-profiles`

**Response `200`**:
```json
[
  {
    "id": 2,
    "name": "Default shell",
    "shell": "powershell",
    "executable": null,
    "arguments": [],
    "workingDirectory": null,
    "envVars": {},
    "startupCommand": null,
    "fontFamily": "JetBrains Mono",
    "fontSize": 14,
    "theme": "dark",
    "projectId": null,
    "shellAvailable": true
  }
]
```
`shellAvailable` (FR-017) is computed per request via the host abstraction's
`ShellDetector.isShellAvailable(shell)` — never stored, since it reflects the current machine's
state, not the profile's own data (data-model.md).

## `POST /api/terminal-profiles`

**Request body**: same shape minus `id`/`shellAvailable`. `shell` must be one of the ten values
named in FR-017. An unavailable shell is still accepted and saved (FR-017: flagged, not blocked).

**Response `201`**: the created profile (including computed `shellAvailable`).
**Response `409`**: duplicate `name`.
**Response `400`**: `shell` not one of the recognized values.

## `GET /api/terminal-profiles/:id` / `PUT /api/terminal-profiles/:id`

Standard read / partial-update, same shape and validation as `POST`.

## `DELETE /api/terminal-profiles/:id`

**Response `204`**. Unassociated profiles (`projectId: null`) are only ever removed by this direct
call; a profile with a `projectId` is also removed automatically when that project is deleted
(FR-019, data-model.md `ON DELETE CASCADE`) — this endpoint still works standalone for that case
too.
