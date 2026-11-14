# Projects & Import API Contract

Base URL: `http://127.0.0.1:<port>/api` (same loopback-only backend as Phase 1).

## `GET /api/projects`

Returns every project (full set — see research.md "Project list API shape"; the frontend performs
search/filter/sort/group over this list).

**Response `200`**:
```json
[
  {
    "id": 1,
    "name": "my-api",
    "description": "Backend service",
    "repositoryPath": "C:\\dev\\my-api",
    "gitRemoteUrl": "https://github.com/me/my-api.git",
    "defaultBranch": "main",
    "projectType": "node",
    "language": "TypeScript",
    "framework": "Next.js",
    "workingDirectory": "C:\\dev\\my-api",
    "defaultPort": 3000,
    "defaultEnvironmentProfileId": 4,
    "defaultBuildCommand": "npm run build",
    "defaultRunCommand": "npm run start",
    "icon": "node",
    "tags": ["backend", "typescript"],
    "isFavorite": true,
    "workingDirectoryMissing": false,
    "updatedAt": "2026-11-15T09:00:00.000Z"
  }
]
```

## `POST /api/projects`

Creates a project. Only `name` is required; every other field is optional.

**Request body**: same shape as a list item minus `id`/`workingDirectoryMissing`/`updatedAt`.

**Response `201`**: the created project (same shape as a list item).

**Response `409`**: `{ "error": "A project named \"my-api\" already exists" }` (FR-002).

## `GET /api/projects/:id`

**Response `200`**: the project, plus its environment profile summaries and terminal profile
summaries:
```json
{
  "...": "project fields as above",
  "environmentProfiles": [{ "id": 4, "name": "Development", "kind": "development" }],
  "terminalProfiles": [{ "id": 2, "name": "Default shell", "shell": "powershell" }]
}
```

**Response `404`**: project not found.

## `PUT /api/projects/:id`

Partial update — only fields present in the body are changed. Same `409` on a name collision with
a *different* project as `POST`.

## `DELETE /api/projects/:id`

Deletes the project and, per FR-019, cascades to its environment profiles, their variables, and
its terminal profiles. The frontend MUST confirm with the user before calling this (Edge Cases) —
the API itself performs no additional confirmation step; it is the destructive action, not the
confirmation UI.

**Response `204`**.

## `POST /api/import/detect`

Runs ecosystem + Git detection against a directory the developer has not yet created a project
for. Performs **no writes**.

**Request body**: `{ "directoryPath": "C:\\dev\\some-app" }`

**Response `200`**:
```json
{
  "directoryPath": "C:\\dev\\some-app",
  "candidates": [
    { "ecosystem": "node", "projectType": "node", "language": "JavaScript", "framework": "React" },
    { "ecosystem": "docker", "projectType": "docker", "language": null, "framework": null }
  ],
  "git": { "defaultBranch": "main", "gitRemoteUrl": "https://github.com/me/some-app.git" }
}
```
`candidates` is empty (not an error) when no known ecosystem matches (FR-006 Edge Case: still
importable as "Unknown"); `git` is `null` when no `.git` directory is present. The frontend
creates the project via `POST /api/projects` only after the developer reviews and picks (at most
one) candidate — this endpoint never persists anything (FR-009).

**Response `400`**: `{ "error": "Path does not exist or is not a directory" }` /
`{ "error": "Path could not be read: <reason>" }` (Edge Cases: unreadable directory).

## `POST /api/projects/:id/detect`

Same as `/api/import/detect`, but against an existing project's own `workingDirectory` (FR-009's
re-import case) — also read-only; the frontend applies any accepted field via `PUT
/api/projects/:id`.

**Response `404`**: project not found, or project has no `workingDirectory` set yet.
