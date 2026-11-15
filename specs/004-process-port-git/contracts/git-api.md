# Git API Contract

Base URL `http://127.0.0.1:<port>/api`. Repository endpoints are per project:
`/api/projects/:projectId/git/...`; the repository is the one containing the project's directory.
Shapes (`RepositoryStatus`, `Commit`, `CommitDetail`, `FileDiff`, `Branch`, `Stash`, `Remote`,
`GitOperation`) are in data-model.md.

## Common rules

- **Availability**: when Git is missing or older than 2.25, or the directory is not a repository,
  every repository endpoint returns `200 { available: false, reason: "git-missing" |
  "git-too-old" | "not-a-repository", message }` instead of its normal body (FR-026). Clients check
  `available` first.
- **Validation** (`400 { code: "invalid-argument", message }`): file paths must be relative and stay
  inside the repository; branch names must pass `git check-ref-format --branch`; refs, remote
  names, and URLs must not start with `-` (FR-039).
- **One operation at a time** (FR-037): a mutating request while another operation runs on the same
  repository → `409 { code: "operation-in-progress", operationId, kind }`. Read endpoints are never
  blocked.
- **Confirmation** (FR-036): a destructive request without `confirm: true` is not run; it returns
  `428 { code: "confirmation-required", willLose }` where `willLose` names what would be lost —
  `{ files?: string[], commits?: Commit[], branch?: string, stash?: Stash, remote?: string }`.
  The client shows that and re-sends with `confirm: true`.
- **Operation results**: mutating endpoints return `200 { operation: GitOperation, status:
  RepositoryStatus }` once Git has finished. `operation.outcome` is `succeeded`, `failed`
  (Git's message in `operation.output`), or `conflicts` (paths in `operation.conflicts`). A Git
  failure is a normal response, not an HTTP error.
- **Long operations** — `fetch`, `pull`, `push`, `clone` — return `202 { operationId }` at once and
  report through the WebSocket (below). They can be cancelled.

## Reading (US4)

| Endpoint | Response |
|---|---|
| `GET /git` | `{ available: true, status: RepositoryStatus }` |
| `GET /git/log?skip=0&limit=100&ref=` | `{ commits: Commit[], hasMore }` — `limit` ≤ 200, `--topo-order`, all refs when `ref` is empty |
| `GET /git/commits/:sha` | `CommitDetail` (`404` for an unknown commit) |
| `GET /git/diff?scope=worktree\|staged&path=` | `FileDiff` |
| `GET /git/commits/:sha/diff?path=` | `FileDiff` against the first parent |
| `GET /git/branches` | `{ local: Branch[], remote: Branch[] }` |
| `GET /git/stashes` | `Stash[]` |
| `GET /git/remotes` | `Remote[]` |
| `GET /git/operations` | the running operation (if any) and the last 20 finished ones |

## Everyday operations (US5)

| Endpoint | Body | Destructive (needs `confirm`) |
|---|---|---|
| `POST /git/stage` | `{ paths }` | — |
| `POST /git/unstage` | `{ paths }` | — |
| `POST /git/discard` | `{ paths }` — reverts unstaged changes to tracked files | yes: `files` |
| `POST /git/commit` | `{ message }` (non-empty) | — |
| `POST /git/fetch` | `{ remote? }` (all remotes when omitted, with `--prune`) | — (202) |
| `POST /git/pull` | `{}` — current branch from its upstream, Git's configured strategy | — (202) |
| `POST /git/push` | `{ setUpstream?: boolean, force?: true \| { expectedRemoteSha }, confirm?: boolean }` | force only: first `force: true` → `428` with `commits` on the remote that would be replaced and `expectedRemoteSha`; then `force: { expectedRemoteSha }, confirm: true` (202) |
| `POST /git/branches` | `{ name, startPoint?, checkout?: boolean }` | — |
| `POST /git/checkout` | `{ branch }` (a remote branch is checked out as a new tracking branch) or `{ commit }` (detached) — Git refuses if local changes would be overwritten | — |
| `DELETE /git/branches/:name` | `?confirm=true` (name URL-encoded: `feature%2Fx`) | always: `branch`, and `commits` only that branch has (empty when fully merged) |
| `POST /git/stashes` | `{ message?, includeUntracked?: boolean }` | — |
| `POST /git/stashes/:index/apply` | `{ pop?: boolean }` | — |
| `DELETE /git/stashes/:index` | `?confirm=true` | yes: `stash` |
| `POST /git/remotes` | `{ name, url }` | — |
| `PUT /git/remotes/:name` | `{ newName?, url? }` | — |
| `DELETE /git/remotes/:name` | `?confirm=true` | yes: `remote` |
| `POST /api/git/clone` | `{ url, parentDirectory, folderName }` — target must not exist or be empty | — (202) |

Force push runs `git push --force-with-lease=<branch>:<expectedRemoteSha>`: Git refuses if the
remote has moved since the developer confirmed (FR-036).

## History operations (US6)

| Endpoint | Body | Destructive |
|---|---|---|
| `POST /git/merge` | `{ branch }` (`--no-edit`) | — |
| `POST /git/rebase` | `{ onto }` (non-interactive) | — |
| `POST /git/cherry-pick` | `{ sha }` | — |
| `POST /git/revert` | `{ sha }` (`--no-edit`) | — |
| `POST /git/reset` | `{ mode: "soft" \| "mixed" \| "hard", target }` | `hard` with local changes: `files`; any mode moving past commits not on another branch: `commits` |
| `POST /git/operation/continue` | `{}` — Git's `--continue` for the operation in progress | — |
| `POST /git/operation/abort` | `{}` — Git's `--abort` | — |
| `POST /git/mark-resolved` | `{ paths, confirm? }` — stages resolved files | only for files still containing conflict markers: `files` |

## Cancelling

`POST /api/git/operations/:id/cancel` → `200 { cancelled: true }`, or `{ cancelled: false }` if it had
already finished. Only long operations are cancellable.

## WebSocket events (broadcast)

```json
{ "type": "git.operation", "operation": { "id": "…", "projectId": 3, "kind": "push", "state": "running" } }
{ "type": "git.output", "operationId": "…", "text": "Writing objects:  45% (9/20)\r" }
```

`git.operation` is sent when an operation starts (`state: "running"`) and when it ends
(`state: "finished"`, with `outcome` — `succeeded`, `failed`, `conflicts` or `cancelled` — and
`conflicts`). `git.output` carries Git's progress output, including carriage returns. Clone
operations have `projectId: null` and, on success, `clonedPath`; the client offers that folder for
import (Phase 2 import flow).

Credentials embedded in URLs are masked in `git.output`, in operation output, and in
`GET /git/remotes` (`https://user:***@host/…`); Git itself still uses the real remote URL.
