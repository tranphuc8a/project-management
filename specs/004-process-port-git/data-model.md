# Data Model: Process, Port & Git Management

Almost everything in this phase is **live state read from the OS or from Git**, not stored:
processes, ports, and repository state are rebuilt on every read. The only persisted additions
are three columns on `executions` and one on `actions`, all added with the existing guarded
`addColumnIfMissing` pattern (additive; existing rows keep working).

## Persisted changes

### `executions` — process identity record (FR-010, FR-011, FR-012)

| Column | Type | Meaning |
|---|---|---|
| `process_pid` | INTEGER NULL | PID of this execution's own process. Set at spawn, **never cleared** (unlike `pid`, which stays live-only as in Phase 3). |
| `process_started_at` | TEXT NULL | Wall-clock ISO time of the spawn call. With `process_pid`, identifies the process (±2 s against the OS start time, research.md). |
| `orphan_check` | INTEGER NOT NULL DEFAULT 0 | 1 = this execution's process tree may have survivors. Set when an execution that spawned a process ends, and by startup reconciliation; cleared by the first snapshot that finds no survivors. |

Index: `idx_executions_orphan_check ON executions(orphan_check)` (the snapshot query reads only
flagged rows).

Phase 3's `pid` column keeps its meaning (the live PID while the execution is active).
Reconciliation (`reconcile.ts`) now also sets `orphan_check = 1` for interrupted executions that
had a process; it still never kills anything.

### `actions` — expected ports (FR-017, FR-018)

| Column | Type | Meaning |
|---|---|---|
| `expected_ports_json` | TEXT NOT NULL DEFAULT '[]' | JSON array of integers. Validation: each 1–65535, no duplicates, at most 20 entries. |

API field: `expectedPorts: number[]`.

## Live entities (never persisted)

### ProcessInfo — one OS process from a snapshot (host abstraction)

| Field | Notes |
|---|---|
| `pid`, `ppid` | `ppid` may refer to a dead process (Windows does not re-parent). |
| `pgid` | Linux only; null on Windows. |
| `name` | Executable name (`node.exe`, `java`). |
| `commandLine` | null when the OS does not reveal it (other users' processes without admin). |
| `startedAt` | Epoch ms. With `pid`, the identity. |
| `cpuTimeMs` | Total user + kernel CPU time; CPU % is derived from two snapshots. |
| `memoryBytes` | Working set (Windows) / resident set (Linux). |

### ManagedProcess — what the Processes screen shows (FR-001, FR-002)

`ProcessInfo` plus:

| Field | Notes |
|---|---|
| `cpuPercent` | null on the first snapshot after sampling starts. |
| `role` | `execution-root` · `terminal-shell` · `descendant` |
| `status` | `running` · `orphaned` |
| `owner` | `{ kind: "execution", executionId, actionId, actionName, projectId, projectName }` or `{ kind: "terminal", sessionId, title?, projectId? }` |
| `children` | ManagedProcess[] — the tree. |

**Managed roots** come from: active executions (engine handles), terminal sessions (registry),
and executions with `orphan_check = 1` (survivors only).

**Status rules**: a process under a live root is `running`. A survivor of an ended execution, or of
an execution interrupted by a backend restart, is `orphaned` (research.md "Finding descendants and
orphans").

### ListeningSocket — host abstraction (FR-014, FR-021)

| Field | Notes |
|---|---|
| `protocol` | `"tcp"` (the only value this phase). |
| `family` | 4 or 6. |
| `address` | Local address (`0.0.0.0`, `127.0.0.1`, `::`, …). |
| `port` | 1–65535. |
| `pid` | null when the OS does not reveal the owner. |

### PortEntry — what the Ports screen shows (FR-015, FR-018)

One per port number, grouping its sockets:

| Field | Notes |
|---|---|
| `port`, `protocol` | |
| `sockets` | `{ family, address, pid }[]` — `pid` null when the OS does not reveal the owner. |
| `holders` | `{ pid, name, startedAt, managed: boolean, owner }[]`, one per process holding the port (different processes can hold it on different addresses); empty when no owner is visible. `name`/`startedAt` are null for a process this user cannot see; `owner` as in ManagedProcess, or null. |
| `expectedBy` | `{ actionId, actionName, projectId, projectName }[]` — actions that declare this port. |
| `url` | `http://localhost:<port>` for a loopback or wildcard socket, else `http://<IPv4>:<port>`; null for IPv6-only specific addresses. |

### Repository state (FR-022–FR-025) — always read from Git

- **RepositoryStatus**: `root`, `branch` (null when detached), `head` (sha, null on an unborn
  branch), `upstream`, `ahead`, `behind`, `operation` (`merge` · `rebase` · `cherry-pick` · `revert`
  · null), `files: { path, origPath?, index, worktree, conflicted }[]`.
- **Commit** (history row): `sha`, `parents[]`, `authorName`, `authorEmail`, `authorDate`,
  `subject`, `refs[]`.
- **CommitDetail**: Commit plus `body`, `committerName`, `committerDate`, `files: { path, origPath?,
  status, additions, deletions, binary }[]`.
- **FileDiff**: `path`, `origPath?`, `binary`, `truncated`, `hunks: { header, oldStart, newStart,
  lines: { kind: "context"|"add"|"remove", oldNo?, newNo?, text }[] }[]`.
- **Branch**: `name`, `remote` (bool), `upstream`, `ahead`, `behind`, `current`, `sha`.
- **Stash**: `index`, `message`, `branch`, `createdAt`.
- **Remote**: `name`, `fetchUrl`, `pushUrl`.

### GitOperation (in memory, FR-028, FR-037)

| Field | Notes |
|---|---|
| `id` | Server-generated. |
| `repoKey` | Repository top-level path (lower-cased on Windows); at most one running per key. |
| `projectId` | null for a clone. |
| `kind` | `fetch`, `pull`, `push`, `clone`, `commit`, `merge`, … |
| `state` | `running` · `finished` |
| `outcome` | null while running; then `succeeded` · `failed` · `conflicts` · `cancelled`. "Conflicts" is read from the repository afterwards (unmerged files, or a merge/rebase/cherry-pick/revert left in progress), never from Git's wording. |
| `output` | Git's output, the last 200,000 characters, with credentials masked. |
| `conflicts` | Conflicted paths after the operation. |
| `clonedPath` | For a clone: the new folder, offered for import. |

The last 20 finished operations per repository stay in memory for the screen's operation log;
nothing is persisted (Git's own reflog is the durable record).
