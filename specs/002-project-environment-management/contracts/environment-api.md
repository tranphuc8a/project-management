# Environment Profiles & Variables API Contract

Base URL: `http://127.0.0.1:<port>/api`. All endpoints below are nested under a project.

## `GET /api/projects/:projectId/environment/profiles`

**Response `200`**:
```json
[
  { "id": 4, "name": "Development", "kind": "development", "isActive": true },
  { "id": 5, "name": "Staging", "kind": "staging", "isActive": false }
]
```

## `POST /api/projects/:projectId/environment/profiles`

**Request body**: `{ "name": "Development", "kind": "development" }` — `kind` one of
`development|testing|staging|production|custom`.

**Response `201`**: the created profile. **Response `409`** on a duplicate name within the project.

## `PUT /api/environment/profiles/:profileId`

Partial update of `name`/`kind`.

## `DELETE /api/environment/profiles/:profileId`

Deletes the profile and its variables. If it was the project's active profile, the project's
`defaultEnvironmentProfileId` becomes `null` (Edge Cases) — the response says so explicitly so the
frontend can inform the developer:

**Response `200`**: `{ "deleted": true, "wasActive": true }`

## `POST /api/projects/:projectId/environment/active`

**Request body**: `{ "profileId": 4 }` or `{ "profileId": null }` to clear it. Does not touch any
variable data (FR-015).

## `GET /api/environment/profiles/:profileId/variables`

**Response `200`**: `[{ "key": "API_URL", "value": "http://localhost:3000", "isRequired": true, "isSecret": false }]`
— secret values are returned masked (`"value": "••••••••"`) unless `?reveal=true` is passed
(FR-013); `reveal=true` is an explicit developer action from the UI, never the default fetch.

## `PUT /api/environment/profiles/:profileId/variables`

Replaces the full variable list for the profile in one call (bulk replace — this is an edited
form, not a stream of individual field edits).

**Request body**: `[{ "key": "API_URL", "value": "...", "isRequired": true, "isSecret": false }, ...]`

**Response `200`**: the stored list (masked per the `GET` rule above).

## `GET /api/projects/:projectId/environment/project-defaults`

## `PUT /api/projects/:projectId/environment/project-defaults`

Same shapes as the profile variable endpoints above, but scoped to the project's own defaults
(the `project_default` scope in data-model.md) rather than one profile.

## `POST /api/environment/profiles/:profileId/variables/import`

Parses `.env` text and reports conflicts/additions — **does not write anything** (FR-014: the
developer resolves conflicts before anything is saved).

**Request body**: `{ "dotenvText": "API_URL=http://localhost:4000\nNEW_KEY=value\n" }`

**Response `200`**:
```json
{
  "conflicts": [{ "key": "API_URL", "existingValue": "http://localhost:3000", "incomingValue": "http://localhost:4000" }],
  "additions": [{ "key": "NEW_KEY", "value": "value" }]
}
```
The frontend lets the developer resolve each conflict, then calls `PUT .../variables` with the
final merged list.

## `GET /api/environment/profiles/:profileId/variables/export`

**Response `200`**, `Content-Type: text/plain`: the profile's variables serialized as `.env` text,
**unmasked** (an explicit export action — FR-013's "explicit reveal action" is satisfied by the
developer choosing to export, which the UI labels clearly as producing a file with real secret
values in it).

## `GET /api/projects/:projectId/environment/resolve`

**Query**: optional `overrides` — a URL-encoded JSON object, e.g. `?overrides=%7B%22API_URL%22%3A%22http%3A%2F%2Foverride%22%7D`,
previewing the highest precedence tier without persisting it (data-model.md "Precedence
resolution").

**Response `200`**:
```json
{
  "effective": [
    { "key": "API_URL", "value": "http://override", "source": "override", "isSecret": false },
    { "key": "DB_PASSWORD", "value": "••••••••", "source": "profile", "isSecret": true }
  ],
  "missingRequired": ["DB_HOST"]
}
```
`source` is one of `system|project|profile|override` (FR-011). Secret values in `effective` are
masked by default, same `reveal` rule as the variables endpoints.
