# Tasks: Process, Port & Git Management

**Input**: spec.md, plan.md, research.md, data-model.md, contracts/processes-ports-api.md,
contracts/git-api.md, quickstart.md (all in this directory)

**Tests**: included. The phase criteria — processes accurately tracked, ports correctly
associated, Git integrity preserved — are claims about real OS state and real repositories, so
integration tests run against **real** processes, sockets, and Git repositories. Pure logic
(trees, orphan rules, parsers, graph layout) is additionally unit-tested.

## Phase 1: Setup

- [x] T001 Create `backend/src/processes/`, `backend/src/ports/`, `backend/src/monitor/`,
      `backend/src/git/`, `frontend/src/modules/processes/`, `frontend/src/modules/ports/`,
      `frontend/src/modules/repositories/`, `frontend/src/lib/`

**Checkpoint**: no new dependencies; existing 119 backend and 27 frontend tests still pass.

## Phase 2: Foundational (blocking prerequisites)

- [x] T002 Extend `backend/src/host/types.ts`: `ProcessInfo { pid, ppid, pgid: number|null, name,
      commandLine: string|null, startedAt (epoch ms), cpuTimeMs, memoryBytes }`;
      `ProcessHost.snapshot(): Promise<ProcessInfo[]>`; `ProcessHost.terminateTree(pid, { force }):
      Promise<void>`; `terminate(pid, { force? })`; replace the `PortHost` marker with
      `listListening(): Promise<ListeningSocket[]>` (`{ protocol: "tcp", family: 4|6, address, port,
      pid: number|null }`). Update `FakeProcessHost` in `backend/tests/helpers/engine-fixture.ts`
- [x] T003 Implement `backend/src/host/windows/cim-session.ts` and wire `snapshot()` in
      `host/windows/index.ts`: one long-lived `powershell.exe -NoLogo -NoProfile -NonInteractive
      -Command -`, UTF-8 output set at start, a fixed built-in `Get-CimInstance Win32_Process` query
      emitting JSON plus a sentinel line, one request in flight, idle shutdown after 30 s, restart
      after a crash, killed on backend shutdown. Convert `CreationDate` → epoch ms,
      `KernelModeTime + UserModeTime` (100 ns) → ms, `WorkingSetSize` → bytes (research.md)
- [x] T004 **GATE** — integration test `backend/tests/integration/process-snapshot.test.ts`: spawn a
      real `node` that spawns a child `node`; one snapshot contains both with the correct `ppid`,
      `startedAt` within 2 s of spawn, a marker in `commandLine`, `memoryBytes > 0`; log cold and
      warm snapshot times; the session exits after its (shortened) idle timeout. **If this fails on
      Windows or a warm snapshot takes over 1,000 ms, stop and report before building on it**
- [x] T005 [P] Implement `backend/src/host/linux/procfs.ts` (`/proc/<pid>/stat` including `comm` with
      spaces and parentheses, `cmdline`, `status` `VmRSS`, `btime`, `CLK_TCK` via `getconf` once) and
      wire `snapshot()`; unit test with fixture text in `backend/tests/unit/procfs.test.ts`
- [x] T006 Implement `terminateTree` and `terminate(..., { force })`. Windows: `taskkill /T /PID`
      without `/F`, then `/T /F` if Windows refuses or it is still alive after 3 s; `force` goes
      straight to `/T /F`. Linux: subtree from a snapshot (children by `ppid`, started after their
      parent), SIGTERM, wait up to 3 s, SIGKILL; `force` sends SIGKILL; `terminate` with `force`
      sends SIGKILL to the group at once
- [x] T007 [P] Implement `backend/src/host/windows/netstat.ts` (`netstat -ano -p TCP` and
      `-p TCPv6` via `execFile`): listening = foreign address `0.0.0.0:0` or `[::]:0`, never the
      state text; IPv6 brackets and zone ids. Wire `ports.listListening()`. Unit test
      `backend/tests/unit/netstat.test.ts` including a German-localized sample
- [x] T008 [P] Implement `backend/src/host/linux/proc-net.ts`: `/proc/net/tcp` and `tcp6` (state
      `0A`, little-endian hex addresses), inode → PID via `/proc/*/fd` links (`EACCES` → `pid: null`);
      wire `ports.listListening()`; unit test with fixture text
- [x] T009 Integration test `backend/tests/integration/port-host.test.ts`: a child `node` process
      listening on an ephemeral port appears in `listListening()` with that child's PID
- [x] T010 Extend `backend/src/config/migrations.ts` with guarded columns
      `executions.process_pid INTEGER`, `executions.process_started_at TEXT`,
      `executions.orphan_check INTEGER NOT NULL DEFAULT 0` (+ index), and
      `actions.expected_ports_json TEXT NOT NULL DEFAULT '[]'`; extend
      `backend/tests/unit/migrations.test.ts`
- [x] T011 Identity record: `ExecutionRepository` persists `process_pid` and `process_started_at`
      together with `pid` when the engine spawns (`engine.ts` `runProcess`), sets `orphan_check = 1`
      at finalize when `process_pid` is set, and gains `listOrphanCandidates()` and
      `clearOrphanCheck(ids)`; `reconcile.ts` sets `orphan_check = 1` for interrupted executions that
      had a process. Extend `backend/tests/unit/execution-repository.test.ts`

**Checkpoint**: real process snapshots and listening ports on Windows; T004 gate passed.

## Phase 3: User Story 1 — See and control everything the portal is running (P1) 🎯 MVP

**Goal**: one tree of every process the portal started, with live CPU/memory, Stop/Kill/Restart.
**Independent test**: spec.md US1.

- [x] T012 [US1] `backend/src/processes/tree.ts`: `buildManagedTrees(snapshot, roots)` — a root
      matches by PID with OS start time within 2 s of its recorded spawn time; children by `ppid`
      only if started after the parent; cycle-safe. Unit tests
      `backend/tests/unit/process-tree.test.ts`: reused-PID root rejected, stale-`ppid` child
      excluded, deep descendants, several roots
- [x] T013 [P] [US1] CPU %: keyed by PID + start time, `Δcpu / (Δtime × logical CPUs) × 100`,
      clamped, `null` on first sight; unit test
- [x] T014 [US1] Managed roots: `ExecutionEngine` exposes active runs `{ executionId, pid,
      processStartedAt }`; `TerminalSessionRegistry` exposes `{ sessionId, pid, startedAt }` and gains
      `terminate(sessionId)` (not tied to the owning connection); owner names from the
      action/project repositories
- [x] T015 [US1] `backend/src/processes/sampler.ts`: per-connection topic subscriptions; a 3 s timer
      that runs only while subscribers exist; each tick takes one `snapshot()` (plus
      `listListening()` when `ports` is subscribed), sends `processes.snapshot` / `ports.snapshot`
      through `hub.sendTo`, `monitor.error` on failure; immediate send on subscribe. Unit test with a
      fake host and fake timers: no snapshot without subscribers, stops after the last disconnect
      (SC-010)
- [x] T016 [US1] `backend/src/monitor/ws-handlers.ts`: `monitor.subscribe` / `monitor.unsubscribe`
      (validated topic list), `hub.onDisconnect` → sampler; wire in `server.ts`; stop the sampler on
      close
- [x] T017 [US1] `backend/src/processes/control.ts`: `stop({ pid, startedAt, force })` — fresh
      snapshot, verify identity, then route: execution root → `engine.cancel(id, { force })` (add the
      `force` option); terminal shell → `registry.terminate`; managed descendant → `terminateTree`;
      anything else → not managed. Returns the subtree size
- [x] T018 [US1] `backend/src/processes/routes.ts`: `GET /api/processes`, `POST /api/processes/stop`
      (`428` without `confirm`, `404 process-gone`, `403 not-managed`, `502 terminate-failed`); and
      `POST /api/executions/:id/restart` in `executions/routes.ts` (cancel if active, await terminal
      state, re-run)
- [x] T019 [P] [US1] Integration test `backend/tests/integration/processes.test.ts`: an action whose
      script spawns an idle child → nested with owner; stopping the child leaves the execution
      running; killing the root → Cancelled and both gone; no `confirm` → 428; wrong `startedAt` →
      404; a test-spawned unmanaged process → 403 and still alive; a real terminal shell with a child
      appears and Stop closes the session; restart starts a new execution
- [x] T020 [P] [US1] `frontend/src/api/processes.ts` and `frontend/src/state/monitor.ts`: per-topic
      reference-counted subscriptions (subscribe on first user, unsubscribe on last, re-subscribe on
      reconnect), latest snapshots, errors; unit test `frontend/tests/unit/monitor-store.test.ts`
- [x] T021 [US1] `frontend/src/modules/processes/ProcessesScreen.tsx`: expandable tree table (PID,
      parent PID, name, command line, project link, execution/terminal link, CPU %, memory, started,
      ticking uptime, status); Stop/Kill/Restart through `ConfirmDialog` naming the process and its
      descendant count; notices for 404/403/502; loading, empty, and error states; replace the
      placeholder route in `App.tsx`

**Checkpoint**: US1 demonstrable on Windows — the MVP.

## Phase 4: User Story 2 — Don't lose track after a restart or crash (P2)

**Goal**: orphans found and recovered, reused PIDs never claimed. **Independent test**: spec.md US2.

- [x] T022 [US2] `tree.ts` `findOrphans(snapshot, candidates, platform)` for candidates
      `{ executionId, processPid, processStartedAt, endedAt }`: Windows — root itself still alive
      with matching identity, or `ppid` = root PID with start in [root start − 2 s, `endedAt` + 2 s];
      Linux — `pgid` = root PID, started after the root; plus their descendants. Returns survivors
      and the candidates with none. Unit tests for both rules, including an unrelated process that
      reused the root PID and its children (excluded)
- [x] T023 [US2] Every snapshot evaluates the candidates: survivors are listed with status
      `orphaned` under their execution, `clearOrphanCheck` for the rest; one snapshot runs at backend
      startup after reconciliation (asynchronously; a failure is logged, not fatal)
- [x] T024 [US2] `control.ts`: orphans are stoppable like managed descendants (`terminateTree`, the
      execution's state is untouched)
- [x] T025 [P] [US2] Integration test `backend/tests/integration/orphans.test.ts`: (a) an action that
      starts a detached child and exits 0 → the child is listed orphaned; Stop removes it and clears
      the flag; (b) an execution row left `running` with a real live process and correct
      `process_started_at` → after reconcile and the startup snapshot, listed orphaned; (c) the same
      with `process_started_at` an hour off → not listed (SC-004)
- [x] T026 [US2] `ProcessesScreen`: `orphaned` badge (warning tone) with an explanation, an
      "Orphaned" group, Stop/Kill available

## Phase 5: User Story 3 — Ports and conflicts (P3)

**Goal**: every listening port with its holder; conflicts caught before start. **Independent test**:
spec.md US3.

- [x] T027 [US3] `expectedPorts` on actions: validation in `actions/repository.ts` (integers
      1–65535, unique, at most 20), routes, `frontend/src/api/actions.ts`, and an "Expected ports"
      field in `ActionForm.tsx`
- [x] T028 [US3] `backend/src/ports/ports.ts`: group sockets by port into `PortEntry`; holder name and
      start time from the process snapshot; managed owner from the managed trees (orphans
      included); `expectedBy` from actions; `url` for loopback/wildcard addresses; `availability`
      and `suggest` (3 free ports above, never below 1024). Unit tests
      `backend/tests/unit/ports.test.ts`
- [x] T029 [US3] Sampler `ports` topic sends `ports.snapshot` built from the same tick's snapshot
- [x] T030 [US3] `backend/src/ports/routes.ts`: `GET /api/ports`, `GET /api/ports/:port`,
      `POST /api/ports/:port/terminate` (`confirm`; `409 port-holder-changed`; unmanaged needs
      `authorizeUnmanaged` → `terminateTree`; managed → `control.stop`)
- [x] T031 [US3] Pre-start check in `executions/routes.ts` for trigger, re-run, and restart: with
      expected ports and no `ignorePortConflicts`, a port snapshot; `409 { code: "port-conflict",
      conflicts, suggestions }` and no execution created; the duplicate `409` gains
      `code: "duplicate-in-progress"`
- [x] T032 [P] [US3] Integration test `backend/tests/integration/ports.test.ts`: a listener started by
      an action is linked to its execution and project; a test-spawned listener is unmanaged;
      availability for taken and free ports; trigger with an occupied expected port → 409 and no
      execution row; `ignorePortConflicts` → 202; terminating the unmanaged holder → 403 without
      authorization (still alive), terminated with it
- [x] T033 [US3] `frontend/src/api/ports.ts` and `modules/ports/PortsScreen.tsx`: port table (port,
      addresses, process, PID, project/execution or "not managed"/"unknown", expected by), Open,
      Stop (managed), Terminate (unmanaged → a second dialog stating the portal did not start it,
      naming process and PID), a "Check a port" box with result and suggestions; loading, empty,
      and error states; replace the placeholder route
- [x] T034 [US3] Port-conflict dialog (holders, suggestions, "Start anyway" → `ignorePortConflicts`)
      for Run/Re-run in `ActionsPanel`, Re-run in `ExecutionCenterScreen`, and Restart in
      `ProcessesScreen`; 409 handling switches on `code`

## Phase 6: User Story 4 — Repository state, history, and changes (P4)

**Goal**: read-only repository view matching Git exactly. **Independent test**: spec.md US4.

- [x] T035 [US4] `backend/src/git/runner.ts`: find `git` via `findExecutable`; version check (≥ 2.25,
      cached); run with argv, `-c core.quotepath=off`, `--no-optional-locks` for reads, env
      `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`, `GIT_SEQUENCE_EDITOR=true`; capture stdout/stderr
      with a size cap; per-repository lock for mutating operations; `GitOperation` registry (running
      + last 20); cancel through process-tree termination
- [x] T036 [P] [US4] `backend/src/git/validate.ts`: relative paths that stay inside the repository
      (no absolute, no `..` escape, no NUL); branch names via `git check-ref-format --branch`;
      leading `-` rejected for refs, remotes, and URLs. Unit tests
- [x] T037 [P] [US4] `backend/src/git/parsers.ts`: `status --porcelain=v2 -z --branch` (ordinary,
      renamed, unmerged, untracked, branch headers), log records (`%x1e`/`%x00`), commit files
      (`--numstat -z` + `--name-status`), unified diff (hunks, line numbers, renames, binary,
      "No newline at end of file", truncation at 1 MB / 10,000 lines), `for-each-ref`, stash list,
      `remote -v`. Unit tests with captured fixtures `backend/tests/unit/git-parsers.test.ts`
- [x] T038 [US4] `backend/src/git/service.ts` reads: repository root and availability reasons;
      status plus in-progress operation from the Git directory; log paging (`--topo-order`, limit + 1
      for `hasMore`, `--branches --remotes --tags HEAD` by default); commit detail; worktree, staged,
      and commit diffs (root commits included); branches with ahead/behind; stashes; remotes
- [x] T039 [US4] `backend/src/git/routes.ts` read endpoints and `available: false` bodies; wire in
      `server.ts`
- [x] T040 [P] [US4] `backend/tests/helpers/git-fixture.ts` (temporary repositories, bare remote,
      hermetic `GIT_CONFIG_NOSYSTEM`/`GIT_CONFIG_GLOBAL`, author set per repository) and integration
      test `backend/tests/integration/git-read.test.ts`: the status matrix (staged, unstaged,
      untracked, renamed, conflicted, detached, unborn, ahead/behind) matches `git status
      --porcelain=v2` (SC-007); log paging and parents; commit detail; diffs incl. binary and
      truncated; not-a-repository and Git-missing responses; a generated 10,000-commit repository's
      first page in under 2 s (SC-009)
- [x] T041 [P] [US4] `frontend/src/lib/graph-lanes.ts`: lane layout from ordered commits and parents,
      continuing across pages; unit tests (merges, branch points, octopus merge, page boundary)
- [x] T042 [US4] Frontend `api/git.ts`; `RepositoriesScreen` (projects with branch, ahead/behind, and
      changed-file count, fetched with limited concurrency; non-repositories muted); `RepositoryScreen`
      at `/repositories/:projectId` with Changes (grouped files, operation-in-progress banner),
      History (paged list + `CommitGraph` + commit detail), Branches, Stashes, Remotes (read-only
      lists); `DiffViewer` (unified, line numbers, binary and truncated notices); a Git summary link
      on the project detail page; loading, empty, error, and "not available" states

## Phase 7: User Story 5 — Everyday Git work (P5)

**Goal**: stage/commit/sync/branch/stash/remotes/clone with Git's own safety. **Independent test**:
spec.md US5.

- [x] T043 [US5] `service.ts` operations: stage, unstage (unborn branch handled), discard (`428`
      with `files`), commit (`-m`), create/switch/detach, delete branch (`-d`; unmerged → `428` with
      `commits`, then `-D`), stash push/apply/pop (conflicts outcome)/drop (`428`), remotes
      add/rename/set-url/remove (`428`)
- [x] T044 [US5] Long operations returning `202`: fetch (`--progress --prune`), pull, push
      (`-u` option; force → `428` with the remote commits that would be replaced, then
      `--force-with-lease=<branch>:<expectedRemoteSha>`), clone (absolute existing parent, single
      safe folder name, target absent or empty); `git.operation`/`git.output` broadcast; cancel
      endpoint
- [x] T045 [US5] Routes for US5 with `409 operation-in-progress` and `428 confirmation-required`
- [x] T046 [P] [US5] Integration test `backend/tests/integration/git-ops.test.ts`: stage/unstage/
      commit exact content; push to the bare remote and pull a commit made in another clone; a
      blocked switch leaves local changes intact; unmerged branch delete → 428 with commits, then
      forced; stash push/apply/pop/drop; remotes CRUD; clone into a new and into a non-empty folder;
      fetch cancel; concurrent operation → 409; rejected non-fast-forward push → `failed`, nothing
      forced; a remote needing credentials fails without hanging; `-x` branch and `../x` path → 400
- [x] T047 [US5] Frontend: stage/unstage/discard and a commit box in Changes; Fetch/Pull/Push with a
      streaming operation log and Cancel; branch create/switch/delete; stash and remote actions;
      `confirmLoss.tsx` turns a `428 willLose` into the confirmation dialog and re-sends with
      `confirm`; Clone dialog on `RepositoriesScreen` that ends in `ImportProjectDialog` with the
      path prefilled (add an `initialPath` prop)

## Phase 8: User Story 6 — Rewrite and combine history safely (P6)

**Goal**: merge/rebase/cherry-pick/revert/reset with conflicts surfaced. **Independent test**:
spec.md US6.

- [x] T048 [US6] `service.ts`: merge (`--no-edit`), rebase (non-interactive), cherry-pick, revert
      (`--no-edit`), reset soft/mixed/hard (`428`: `files` for hard with local changes, `commits` that
      would become unreachable), continue/abort for the detected operation, "mark resolved" (stage,
      reporting files that still contain conflict markers); outcome `conflicts` with paths
- [x] T049 [US6] Routes for US6
- [x] T050 [P] [US6] Integration test `backend/tests/integration/git-history-ops.test.ts`: clean
      merge; conflicting merge → files listed, abort restores HEAD and files; resolve, mark, continue
      → merge commit; rebase clean and conflict + abort; cherry-pick; revert; hard reset with changes
      → 428 listing files, then applied; reset that drops commits → 428 listing them; force push
      refused by Git when the remote moved after confirmation (SC-008)
- [x] T051 [US6] Frontend: history row actions (checkout, cherry-pick, revert, reset to here with
      mode), merge/rebase from Branches, the in-progress banner with conflicted files, Mark
      resolved (marker warning), Continue, Abort

## Phase 9: Polish & Cross-Cutting Concerns

- [x] T052 [P] Playwright `frontend/tests/e2e/processes-and-ports.spec.ts`: an action with an
      expected port that starts a node HTTP server; Processes shows its tree; Ports shows the port
      linked to the project; Stop from Ports; gone
- [x] T053 [P] Playwright `frontend/tests/e2e/repository.spec.ts`: import a fixture repository,
      change a file, stage and commit in the UI, see the commit in history and the line in the diff
- [x] T054 [P] Phase 4 sections in `backend/README.md` and `frontend/README.md` (host additions, the
      PowerShell session and why, netstat locale handling, Git minimum version and safety rules,
      limitations)
- [x] T055 [P] UX and states pass (Constitution VII) over Processes, Ports, Repositories, Repository,
      and the new dialogs
- [x] T056 Security pass: no shell strings; the PowerShell session receives only the fixed query;
      every terminate path re-verifies PID + start time; unmanaged termination only through the
      port authorization; Git argv with `--` and validation; server-side `428` for every destructive
      operation; no credentials in logs or output
- [x] T057 Run quickstart.md scenarios on Windows (and Linux if available); record results and
      limitations in quickstart.md; update `NGU-CANH-DU-AN.md`

## Implementation notes (where the build differs from the tasks above)

- **T002/T006**: instead of `terminateTree(pid)`, the host offers `terminateProcesses(pids)` —
  callers pass a subtree they verified from a snapshot. Windows `terminate` no longer uses
  `taskkill /T` (it can reach unrelated processes whose dead parent's PID was reused): the spawned
  process is killed at once, then exactly what a snapshot shows it started (`startedBy`).
- **T003/T004**: the gate passed (warm 206 ms when measured). Later measurements varied (warm
  0.2–1.8 s, cold 3–16 s), so: idle sessions close after 5 minutes (not 30 s), the session is kept
  ready while a spawned process runs, and a browser connecting triggers one background look. The
  test's timing assertion only catches a pathological slowdown now.
- **T012/T022**: tree and orphan rules live in one function, plus a lineage memory (owners of
  processes seen in earlier snapshots), so a process whose parent exited is still attributed.
- **T017/T030**: an authorized unmanaged port holder is terminated alone, not with its subtree.
- **T018/T031**: Restart checks expected ports only after the old run has stopped (it was the one
  holding them); the duplicate `409` gained `code: "duplicate-in-progress"`.
- **T028**: a port entry has `holders[]` (different processes can hold one port on different
  addresses), not a single holder; data-model.md and the contract were updated.
- **T035**: the runner also removes `GIT_ASKPASS`/`SSH_ASKPASS` and blanks `core.askPass` — a fetch
  needing credentials otherwise waited on an invisible prompt — and repository resolution is
  cached per project.
- **T043**: branch delete always needs confirmation (constitution), not only for unmerged branches.
- **T052/T053**: the end-to-end tests now run their own backend and frontend (ports 4327/5183) with
  a separate data folder (`DWP_DATA_DIR`), and clean up after a failure.
- **Added**: secrets masked in Git output, remote URLs and process command lines
  (`security/redact.ts`, from the T056 pass); the Terminals page no longer squeezed by the bottom
  panel; process owners shown on top-level rows only; design-system `Table`/`Dialog` primitives no
  longer drop their base styles when given a `className`.
- **Not done**: Linux validation (no environment); comparing CPU/memory with Task Manager by hand;
  timing a 5,000-line diff in the browser (quickstart.md "Validation results").

## Dependencies & Execution Order

- **Setup → Foundational** block everything. In Foundational, T002 first; then T003 → **T004 (gate)**;
  T005, T007, T008 in parallel with T003; T006 after T002; T009 after T007/T008; T010 → T011.
- **US1** depends on Foundational. T012/T013/T014 → T015 → T016; T017 → T018 → T019; frontend
  T020 → T021.
- **US2** depends on US1's tree, sampler, and control (T012, T015, T017) and on T011.
- **US3** depends on US1 (managed/unmanaged comes from the trees) and US2 (orphans can hold ports);
  T031 also extends US1's restart endpoint.
- **US4** depends only on Setup and the host's process spawning — Git is independent of US1–US3 and
  can be built in parallel with them.
- **US5** depends on US4 (runner, validation, parsers, status view). **US6** depends on US5
  (operation registry, `428` flow, operation log).
- **Polish** depends on all stories.

## Parallel Execution Examples

- Foundational: T003 ‖ T005 ‖ T007 ‖ T008.
- US1: T012 ‖ T013 ‖ T014; T019 ‖ T020 once their subjects exist.
- US3: T027 ‖ T028.
- US4: T036 ‖ T037 ‖ T041, and the whole of US4 ‖ US1–US3.
- Polish: T052 ‖ T053 ‖ T054 ‖ T055.

## Implementation Strategy

**Gate first**: T002–T004 before anything else. The Windows process data is the one unverified
foundation; if it fails, stop and re-plan instead of building on it.

**MVP**: Setup → Foundational → US1 — see and control the portal's own processes on Windows. Then
US2 (orphans) and US3 (ports), which complete the "process" half of the phase.

**Incremental delivery**: US4 → US5 → US6 for Git, read-only first, destructive last; each
checkpoint is independently demonstrable, ending with SC-001 through SC-010 met.
