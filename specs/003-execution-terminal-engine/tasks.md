# Tasks: Execution & Terminal Engine

**Input**: spec.md, plan.md, research.md, data-model.md, contracts/actions-executions-api.md,
contracts/websocket-events.md, quickstart.md (all in this directory)

**Tests**: included — this phase's success criteria (SC-001 through SC-008) are claims about real
process and PTY behavior (output timing, tree termination, reattach keeping the same PID) that
only tests against **real** processes can verify. Scheduling logic (queue, retry, duplicate rule)
is additionally unit-tested with a fake `ProcessHost`, since there the subject is the engine's
decisions, not the OS.

## Phase 1: Setup

- [x] T001 Add `node-pty` and `cross-spawn` (plus `@types/cross-spawn` as a dev dependency) to
      `backend/package.json` and install — both were verified on this machine before planning
      (research.md)
- [x] T002 [P] Add `@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-search` to
      `frontend/package.json` and install
- [x] T003 [P] Create directories `backend/src/actions/`, `backend/src/executions/`,
      `backend/src/terminals/`, `frontend/src/modules/executions/`, `frontend/src/modules/terminals/`

**Checkpoint**: dependencies installed, `npm audit` clean, existing 76 tests still pass.

## Phase 2: Foundational (blocking prerequisites for all user stories)

- [x] T004 Extend `backend/src/config/migrations.ts`: `CREATE TABLE IF NOT EXISTS` for `actions`,
      `executions`, `execution_output` with every column/constraint in data-model.md — including
      `actions` `UNIQUE(project_id, name)`, `executions.state` CHECK IN (`pending`,`queued`,
      `starting`,`running`,`succeeded`,`failed`,`cancelled`,`timed_out`), `execution_output.stream`
      CHECK IN (`stdout`,`stderr`), `UNIQUE(execution_id, seq)`, and the `ON DELETE CASCADE` /
      `ON DELETE SET NULL` references; plus the guarded additive column
      `app_configuration.max_concurrent_executions INTEGER NOT NULL DEFAULT 4`
- [x] T005 [P] Extend `backend/tests/unit/migrations.test.ts`: the 3 new tables and the new column
      exist; running migrations twice still does not throw
- [x] T006 Replace the `ProcessHost` marker in `backend/src/host/types.ts` with a real interface:
      `spawn(command, args, { cwd, env }) → ProcessHandle` (`pid`, raw-chunk `onStdout`/`onStderr`,
      `onExit(code, signal)`, `onSpawnError(err)`), `terminate(pid): Promise<void>` (whole tree),
      `isAlive(pid): boolean`
- [x] T007 [P] Implement the Windows `ProcessHost` in `backend/src/host/windows/index.ts`: spawn via
      `cross-spawn` with an argv array and `windowsHide: true` (never a shell string — research.md
      ".cmd/.bat"); `terminate` via `execFile('taskkill', ['/PID', String(pid), '/T', '/F'])`;
      `isAlive` via `process.kill(pid, 0)`
- [x] T008 [P] Implement the Linux `ProcessHost` in `backend/src/host/linux/index.ts`: plain
      `child_process.spawn` with `detached: true` (own process group); `terminate` sends `SIGTERM`
      to `-pid`, polls `isAlive` for a short grace period, then `SIGKILL` to `-pid`
- [x] T009 Replace the `PtyHost` marker in `backend/src/host/types.ts` with a real interface
      (`spawn(executable, args, { cwd, env, cols, rows }) → PtySession` with `pid`, `onData`,
      `onExit`, `write`, `resize`, `kill`), and add to `ShellDetector`:
      `resolveShellExecutable(shellId) → { executable, args } | null` and `defaultShell()`
- [x] T010 [P] Implement the Windows `PtyHost` (node-pty) and shell mapping in
      `backend/src/host/windows/index.ts` (`windows-cmd`→`cmd.exe`, `powershell`→`powershell.exe`,
      `powershell7`→`pwsh.exe`, `git-bash`→Git's `bash.exe`, `wsl-ubuntu`→`wsl.exe -d Ubuntu`,
      `docker-exec`→`docker`, `ssh-remote`→`ssh`; default shell `powershell.exe`)
- [x] T011 [P] Implement the Linux `PtyHost` (node-pty) and shell mapping in
      `backend/src/host/linux/index.ts` (`linux-bash`/`zsh`/`fish`/`docker`/`ssh`; Windows-only
      shells → `null`; default shell `$SHELL` or `/bin/bash`)
- [x] T012 Create `backend/src/ws/hub.ts` — connection registry with per-connection ids,
      `broadcast(event)`, `sendTo(connId, event)`, `registerHandler(type, (connId, msg) => …)`,
      `onDisconnect(listener)` — and rebuild `backend/src/ws/gateway.ts` on top of it, keeping
      `server.hello` and the liveness ping exactly as Phase 1's contract specifies
- [x] T013 [P] Extend `frontend/src/api/client.ts` `RealtimeClient` with `subscribe(type, cb)`
      (returns an unsubscribe function), `send(message)`, and an `onReconnected` hook; expose the
      client instance from `frontend/src/state/connectionState.ts`
- [x] T014 [P] Backend integration test in `backend/tests/integration/ws-hub.test.ts`: `server.hello`
      is still the first message; `broadcast` reaches every connected client; `sendTo` reaches
      only its target; a client message is dispatched to its registered handler
- [x] T015 [P] Backend integration test in `backend/tests/integration/process-host.test.ts` using
      **real** processes (`process.execPath` + `-e` scripts, so it runs identically on Windows and
      Linux): output chunks and exit code arrive; `terminate` on a parent that spawned a child
      leaves **both** PIDs not alive

**Checkpoint**: real process spawn/terminate and real PTYs work behind the host abstraction; the
WebSocket channel can broadcast, target one connection, and receive client messages.

## Phase 3: User Story 1 - Run a configured action and watch it happen (P1) 🎯 MVP

**Goal**: define an action, trigger it, watch real output stream in live, end in a clear
Succeeded/Failed.

**Independent Test**: trigger an action whose command prints lines with delays and confirm they
appear progressively and end Succeeded; a non-zero exit ends Failed; a missing executable fails
immediately (spec.md US1).

- [x] T016 [US1] Implement `ActionRepository` in `backend/src/actions/repository.ts`: CRUD,
      `UNIQUE(project_id, name)` → typed duplicate error, `category` validated against the 15
      values (Build, Clean, Compile, Package, Run, Stop, Restart, Test, Checkstyle, Lint, Format,
      Docker Build, Docker Start, Docker Stop, Custom), `command` required non-empty, `arguments`
      must be an array of strings (reject anything else — never accept a shell string), JSON
      columns (de)serialized at the repository boundary
- [x] T017 [US1] Implement action routes in `backend/src/actions/routes.ts` (`GET/POST
      /api/projects/:projectId/actions`, `PUT/DELETE /api/actions/:id`) per
      contracts/actions-executions-api.md, and wire them into `backend/src/server.ts`
- [x] T018 [US1] Implement `ExecutionRepository` in `backend/src/executions/repository.ts`:
      create (`pending`, `queued_at`), state transitions with timestamps, get, list by action,
      `appendOutput(executionId, stream, text)` assigning a per-execution monotonic `seq` and
      deleting the oldest rows once the count exceeds the cap (default 5,000, whole lines only),
      `getOutput(executionId) → { lines, truncated }`
- [x] T019 [P] [US1] Implement a `LineSplitter` in `backend/src/executions/line-splitter.ts`:
      turns raw chunks into whole lines (`\n` and `\r\n`), carries a partial trailing line across
      chunks, and flushes it on exit
- [x] T020 [US1] Extend `resolveEnvironment` in `backend/src/environments/resolve.ts` with an
      optional explicit `profileId` used instead of the project's active profile (for an action's
      `environment_profile_id`), keeping every Phase 2 test green
- [x] T021 [US1] Implement the core `ExecutionEngine` in `backend/src/executions/engine.ts`
      (constructor takes repositories, `ProcessHost`, and an `emit(event)` function, so it is
      testable without the WebSocket layer): `trigger(actionId, overrides)` resolves cwd
      (`action.working_directory` ?? project's; fail clearly if missing or nonexistent), resolves
      env (Phase 2 resolver with the action's profile + action overrides + trigger overrides; fail
      clearly, naming every `missingRequired` variable, if any), creates the execution, moves
      `pending → starting → running` (recording `pid`), streams lines into `appendOutput` and emits
      `execution.output`, and on exit sets `succeeded` (exit code in `success_exit_codes`) or
      `failed`, clears `pid`, emits `execution.state`; a spawn error (e.g. `ENOENT`) goes
      `starting → failed` with an explanatory stderr line, never reaching `running`. Live process
      handles live only in an in-memory `Map`, never in SQLite (Constitution VI)
- [x] T022 [US1] Implement startup reconciliation in `backend/src/executions/reconcile.ts` (every
      non-terminal execution → `failed`, `pid` cleared, explanatory output line appended — per
      data-model.md) and call it from `backend/src/server.ts` after migrations, before routes accept
      triggers
- [x] T023 [US1] Implement `POST /api/actions/:id/trigger` (`202 { executionId, state }`) and `GET
      /api/executions/:id` (detail + `output` + `outputTruncated`) in
      `backend/src/executions/routes.ts`; wire the engine's `emit` to the hub's `broadcast` in
      `backend/src/server.ts`
- [x] T024 [P] [US1] Backend unit tests: `backend/tests/unit/line-splitter.test.ts` (partial lines,
      `\r\n`, flush); `backend/tests/unit/execution-repository.test.ts` (ring-buffer trim exactly at
      the cap, oldest first, `seq` stays monotonic, `truncated` flag); `backend/tests/unit/reconcile.test.ts`
- [x] T025 [P] [US1] Backend integration test in `backend/tests/integration/executions.test.ts`
      with a **real** process: an action running a `node -e` script that prints lines with delays —
      `execution.output` events arrive before exit (progressive, SC-001) and it ends `succeeded`
      with exit 0; a non-zero exit ends `failed`; a nonexistent executable ends `failed` without
      ever emitting `running`
- [x] T026 [P] [US1] Add `frontend/src/api/actions.ts` and `frontend/src/api/executions.ts` client
      functions per contracts/actions-executions-api.md
- [x] T027 [US1] Implement the executions store in `frontend/src/state/executions.ts`: subscribes to
      `execution.state` / `execution.output` via the `RealtimeClient` (T013), keeps each
      execution's lines capped at 5,000 (oldest dropped first)
- [x] T028 [US1] Implement `OutputViewer` in `frontend/src/modules/executions/OutputViewer.tsx`: a
      read-only xterm instance (scrollback 5,000) fed stored lines then live lines; stderr lines
      get a red gutter marker without overwriting their own ANSI colors; search box via
      `@xterm/addon-search` (substring/regex toggle, next/previous, highlighting); stdout/stderr/both
      filter that re-renders from stored lines; `@xterm/addon-fit` on resize (research.md "One
      rendering engine")
- [x] T029 [US1] Implement `ActionsPanel` in `frontend/src/modules/executions/ActionsPanel.tsx` and
      embed it in `ProjectDetailScreen`: action list with category; create/edit form for every
      FR-001 field (arguments as one-per-line, env overrides as `KEY=value` lines, environment
      profile picker, timeout, success exit codes, retry count/delay, pre/post-action pickers,
      exclusive-mode toggle, requires-confirmation toggle); a Run button that opens a confirmation
      `Dialog` first when `requiresConfirmation` is set (FR-021); latest execution's state badge
      and `OutputViewer`
- [x] T030 [P] [US1] Frontend unit test in `frontend/tests/unit/executions-store.test.ts`: lines
      capped at 5,000 oldest-first; `execution.state` events update state

**Checkpoint**: User Story 1 is independently demonstrable — define, run, and watch a real
command. Suggested MVP cut for this phase.

## Phase 4: User Story 2 - Run several actions at the same time (P2)

**Goal**: concurrent executions up to a configurable limit, a visible queue beyond it, and a
consistent duplicate-in-progress rule.

**Independent Test**: two long actions run at once with independent output; with the limit set
to 1, a third trigger shows Queued; triggering the same action twice is rejected (spec.md US2).

- [x] T031 [US2] Add the scheduler to `backend/src/executions/engine.ts`: if the running count is at
      `max_concurrent_executions` (read from `ConfigRepository` on each decision so a settings
      change applies immediately), the execution goes `queued` into a FIFO queue; any execution
      reaching a terminal state starts the next queued one. Exclusive actions
      (`allow_concurrent = 0`) start only when nothing is running, and nothing else starts while
      one runs
- [x] T032 [US2] Add the duplicate-in-progress rule to `trigger`: if the action already has an
      execution in `pending`/`queued`/`starting`/`running`, reject with a typed error the route maps
      to `409 { error, conflictingExecutionId }` (research.md "Duplicate-in-progress policy")
- [x] T033 [US2] Add `maxConcurrentExecutions` to `ConfigRepository` get/update (integer 1–32,
      `ValidationError` otherwise) and to `PUT /api/config` in `backend/src/api/config.ts`; add the
      field to `frontend/src/modules/settings/SettingsScreen.tsx`
- [x] T034 [US2] Add `GET /api/executions?limit=N` (recent executions across all actions, newest
      first, each with its action and project name) to `backend/src/executions/routes.ts`
- [x] T035 [P] [US2] Backend unit test in `backend/tests/unit/engine-scheduling.test.ts` with a fake
      `ProcessHost`: FIFO order, limit respected, exclusive mode, duplicate rejected with the
      conflicting id
- [x] T036 [P] [US2] Backend integration test in `backend/tests/integration/concurrency.test.ts`
      with real processes: limit 1 → the second of two different actions is `queued` until the
      first ends; the same action twice → `409`
- [x] T037 [US2] Implement `ExecutionCenterScreen` in
      `frontend/src/modules/executions/ExecutionCenterScreen.tsx` replacing the Executions
      placeholder: running, queued, and recent executions across projects with state badges and a
      live-ticking duration; selecting one opens its `OutputViewer`
- [x] T038 [US2] Surface a `409` in `ActionsPanel` as an inline message that links to the
      conflicting execution, instead of a generic error

**Checkpoint**: User Story 2 is independently testable — concurrency is bounded and visible.

## Phase 5: User Story 3 - Cancel a running execution and trust that it stopped (P3)

**Goal**: cancellation and timeouts terminate the real process tree, with distinct Cancelled vs.
Timed Out outcomes.

**Independent Test**: cancel an action whose command spawned a child; confirm via the OS that
neither process remains (spec.md US3).

- [x] T039 [US3] Add `cancel(executionId)` to `backend/src/executions/engine.ts`: `pending`/`queued`
      → removed from the queue and set `cancelled` directly; `starting`/`running` → set
      `cancel_requested = 1`, record the termination reason in the in-memory handle, call
      `ProcessHost.terminate(pid)` — only ever on a PID present in the engine's own handle map
      (Constitution I); the exit handler then sets `cancelled`; an already-terminal execution
      returns `{ cancelled: false, reason: 'already-terminal' }`
- [x] T040 [US3] Add timeout enforcement: on `running`, if `timeout_ms` is set, arm a timer that
      terminates the same way with reason `timeout`, so the exit handler sets `timed_out`; clear
      the timer on any exit
- [x] T041 [US3] Add `POST /api/executions/:id/cancel` to `backend/src/executions/routes.ts`
- [x] T042 [P] [US3] Backend integration test in `backend/tests/integration/cancellation.test.ts`
      with real processes: a parent `node -e` script that spawns a child and prints the child's
      PID — after cancel, state is `cancelled` and **both** PIDs are not alive (SC-003); a
      too-short timeout ends `timed_out`; cancelling a finished execution returns `already-terminal`
- [x] T043 [US3] Add a Cancel button for non-terminal executions to `OutputViewer`'s header,
      `ActionsPanel`, and `ExecutionCenterScreen`

**Checkpoint**: User Story 3 is independently testable — what the engine starts, it can stop.

## Phase 6: User Story 4 - Look back at what ran before (P4)

**Goal**: history with re-run; retries and pre/post-action steps recorded as distinct, linked
executions (they are fundamentally multi-record executions shown in history, which is why they
live in this phase).

**Independent Test**: run one action to success, failure, and cancellation; history shows all
three with correct status/duration/output; re-run starts a fresh execution (spec.md US4).

- [x] T044 [US4] Add `GET /api/actions/:id/executions` (newest first) and `POST
      /api/executions/:id/rerun` (new execution from the action's *current* configuration, same
      duplicate rule) to `backend/src/executions/routes.ts`
- [x] T045 [US4] Add retry to the engine: a genuine failure (not `cancelled`/`timed_out`) with
      `attempt_number <= retry_count` schedules, after `retry_delay_ms`, a new execution with
      `retry_of_execution_id` set and `attempt_number + 1`, going through the normal queue
- [x] T046 [US4] Add pre/post-actions to the engine: a top-level execution runs each pre-action as a
      child execution (`parent_execution_id`) in order, then its own command, then post-actions;
      children run **inside the parent's concurrency slot** (no separate queueing — otherwise a
      limit of 1 would deadlock the parent waiting on its own child); any child failure marks the
      parent `failed` with an output line naming the step and skips the rest; cancelling the parent
      cancels its running child; a referenced action that no longer exists is skipped with a
      warning line; a pre/post-action already running independently fails the parent under the
      duplicate rule
- [x] T047 [P] [US4] Backend unit test in `backend/tests/unit/engine-retry-steps.test.ts` with a fake
      `ProcessHost`: attempt numbering; `cancelled`/`timed_out` are never retried; a failing
      pre-action fails the parent and skips the main command; parent + child under limit 1 completes
      (no deadlock)
- [x] T048 [P] [US4] Backend integration test in `backend/tests/integration/history.test.ts`:
      `retryCount: 2` with a failing real command yields 3 rows with attempts 1–3; history and
      captured output are intact after constructing a fresh engine against the same database file
      (simulated restart, SC-004)
- [x] T049 [US4] Add a history list to `ActionsPanel` (state, attempt, start time, duration, exit
      code; child steps nested under their parent); selecting an entry opens its stored output in
      `OutputViewer`; a Re-run button

**Checkpoint**: User Story 4 is independently testable — past runs are reviewable and re-runnable.

## Phase 7: User Story 5 - Work in a real interactive terminal (P5)

**Goal**: real PTY terminal tabs, shared between the bottom panel and the Terminal Workspace,
surviving a page refresh within the reconnect grace period.

**Independent Test**: two independent tabs; an interactive prompt answered; Ctrl+C interrupts;
resize reaches the PTY; a refresh resumes the same shell (spec.md US5).

- [x] T050 [US5] Implement the session registry in `backend/src/terminals/sessions.ts`, independent
      of any WebSocket connection (data-model.md): `open(sessionId, connId, terminalProfileId?,
      cols, rows)` — a new id spawns a PTY from the terminal profile (executable via
      `ShellDetector.resolveShellExecutable` unless the profile overrides it; profile args; cwd =
      profile → associated project → home; env = process env + profile env; writes the profile's
      startup command once spawned); an existing id within the grace period reattaches, cancels the
      orphan timer, and replays the raw output tail; `input`, `resize`, `close`;
      `connectionDropped(connId)` arms a grace timer (default 60s, injectable for tests) per owned
      session; raw output tail capped at ~256 KB, front-trimmed to a newline boundary; PTY exit
      emits `terminal.exit` to the owner and removes the session
- [x] T051 [US5] Implement `backend/src/terminals/ws-handlers.ts` registering
      `terminal.open`/`input`/`resize`/`close` on the hub (T012) — terminal events go to the owning
      connection via `sendTo`, never `broadcast` — plus the hub's disconnect hook; wire into
      `backend/src/server.ts`
- [x] T052 [P] [US5] Backend integration test in `backend/tests/integration/terminal-sessions.test.ts`
      with a **real** PTY: open, write `echo <random-marker>`, receive output containing it; drop the
      connection and reattach within a short test grace period → **same PTY PID** and the replayed
      tail contains the marker (SC-008); let the grace period expire → the PTY process is no longer
      alive; explicit `close` kills it immediately
- [x] T053 [US5] Implement `frontend/src/state/terminalSessions.ts`: session list
      (`crypto.randomUUID()` ids, title, profile, exited flag) and active session; one persistent
      xterm `Terminal` + container element **per session**, created once and re-parented into
      whichever view is showing it (so switching tabs or views never loses its screen); open
      session ids saved to `sessionStorage` (wrapped in try/catch) so a refresh re-sends
      `terminal.open` with the same ids; re-sends `terminal.open` for every session on WebSocket
      reconnect
- [x] T054 [US5] Implement `TerminalTabs` in `frontend/src/modules/terminals/TerminalTabs.tsx`: tab
      strip (new tab with a terminal-profile picker defaulting to Settings' default terminal
      profile, rename, close, "exited" badge); hosts the active session's container; a
      `ResizeObserver` → `fitAddon.fit()` → `terminal.resize`; keyboard input via `onData` →
      `terminal.input` (so Ctrl+C reaches the PTY as `\x03`)
- [x] T055 [US5] Mount `TerminalTabs` in `frontend/src/shell/BottomPanel.tsx` (replacing the "No
      terminal sessions yet" text) and create `frontend/src/modules/terminals/TerminalWorkspace.tsx`
      replacing the Terminals placeholder route; while the Workspace page is open, the bottom panel
      shows "Open in Terminal Workspace" instead of the terminals, since one xterm element can only
      be shown in one place at a time
- [x] T056 [P] [US5] Frontend unit test in `frontend/tests/unit/terminal-sessions-store.test.ts` with
      a fake `RealtimeClient`: session ids persist to and restore from `sessionStorage`;
      `terminal.open` is re-sent for each session on reconnect

**Checkpoint**: User Story 5 is independently testable — a real, reconnectable terminal.

## Phase 8: Polish & Cross-Cutting Concerns

- [x] T057 [P] Playwright scenario in `frontend/tests/e2e/run-and-cancel-action.spec.ts`: create a
      project and an action running a delayed-print `node -e` script, trigger it, see output arrive
      progressively and end Succeeded; trigger a long-running action and cancel it, see Cancelled
- [x] T058 [P] Playwright scenario in `frontend/tests/e2e/terminal.spec.ts`: open a terminal tab,
      type `echo` with a unique marker, see it; refresh the page; the same session's output
      (replayed tail) is still there and new input still works
- [x] T059 [P] Update `backend/README.md` and `frontend/README.md` with a Phase 3 overview,
      including the `cross-spawn` justification and node-pty's residual install risk
- [x] T060 [P] Visual-consistency and states pass (Constitution VII) over `ActionsPanel`,
      `OutputViewer`, `ExecutionCenterScreen`, `TerminalTabs`, `TerminalWorkspace` — loading, empty,
      and error states present; only design-system primitives used
- [x] T061 Security pass over `backend/src/executions/`, `backend/src/terminals/`, and the host
      adapters: no code path builds or accepts a shell string; `terminate` only ever receives a PID
      from the engine's own handle map; `requiresConfirmation` is enforced before trigger in the UI
      (Constitution I, V)
- [x] T062 Execute quickstart.md scenarios 1–14 on Windows (and Linux if available); record results
      and limitations in quickstart.md per the constitution's Definition of Done

## Implementation notes (where the build differs from the tasks above)

- **T014**: hub tests extend the existing `backend/tests/integration/ws.test.ts` instead of a new
  `ws-hub.test.ts`. Reconcile tests (T022) live in `backend/tests/unit/execution-repository.test.ts`.
- **T021**: the engine also resolves the command on `PATH` before spawning (`findExecutable`),
  because on Windows a missing command otherwise reached Running (research.md "Findings during
  implementation").
- **T049**: pre/post steps appear in the history as their own rows labelled "step of #N", not
  nested under the parent row.
- **T055**: the bottom panel hides its terminal tabs while the route is `/terminals`
  (`useMatch`), instead of a `workspaceOpen` store flag. The flag version let both views mount the
  same terminal element for one render and detach it.
- **T052**: added a test that a resize reaches the PTY (the shell reports the new size).
- **Status bar**: shows the real count of active executions; the Phase 1 placeholder process and
  port counts were removed until Phase 4 provides real ones.
- **T061 (security pass) added**: the Origin/Host guard (`backend/src/security/origin-guard.ts`)
  against cross-site requests and WebSocket hijacking; `409` when deleting an action or project
  with a running execution; Re-run asks for confirmation like Run does.
- **Not done**: Linux validation (no environment); a browser flood test of heavy output
  (quickstart.md, scenario 14).

## Dependencies & Execution Order

- **Setup (Phase 1)**: no dependencies; T002/T003 parallel with T001.
- **Foundational (Phase 2)**: depends on Setup; blocks every story. T006 → T007/T008 (parallel);
  T009 → T010/T011 (parallel); T012 and T013 are independent of the host work; T014 needs T012;
  T015 needs T007/T008.
- **US1 (Phase 3)**: depends on Foundational. T016 → T017; T018, T019, T020 → T021 → T022/T023;
  frontend T026 → T027 → T028 → T029. The MVP.
- **US2 (Phase 4)**: depends on US1's engine (T021) and routes (T023).
- **US3 (Phase 5)**: depends on US1's engine; independent of US2 (cancellation of a queued
  execution touches the queue, so if US2 has not landed yet, T039's queued branch is trivially
  empty — implement US2 first in practice).
- **US4 (Phase 6)**: depends on US1 and US3 (retry must exclude `cancelled`/`timed_out`, which US3
  introduces) and on US2's scheduler (children run inside the parent's slot).
- **US5 (Phase 7)**: depends only on Foundational (T009–T013) — architecturally parallel to US1–US4
  and can be built alongside them; sequenced last by priority, not by dependency.
- **Polish (Phase 8)**: depends on all stories.

## Parallel Execution Examples

- Foundational: T007 ‖ T008, T010 ‖ T011, and T012 ‖ T013 ‖ the host work.
- US1: T019 ‖ T018 ‖ T020; T024 ‖ T025 ‖ T026 once their subjects exist.
- US2: T035 ‖ T036 after T031–T032.
- US4: T047 ‖ T048 after T045–T046.
- US5 as a whole can proceed in parallel with US2–US4 after Foundational.
- Polish: T057 ‖ T058 ‖ T059 ‖ T060.

## Implementation Strategy

**MVP first**: Setup → Foundational → US1, then stop and verify that a real command runs and
streams correctly on Windows (where `cross-spawn` and `taskkill` are the riskiest pieces) before
building the scheduler, cancellation, history, and terminal on top.

**Incremental delivery**: US1 → US2 → US3 → US4, with US5 developed alongside once Foundational
lands; each checkpoint is independently demonstrable, ending with SC-001 through SC-008 met.
