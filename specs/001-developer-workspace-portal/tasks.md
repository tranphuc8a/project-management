# Tasks: Developer Workspace Portal

**Input**: Design documents in `specs/001-developer-workspace-portal/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/api.md`, `contracts/realtime.md`

**Scope**: Full product, implemented in independently verifiable phases. The repository began as a documentation-only checkout; the Setup and Foundational phases are now underway in the root workspaces.

**Testing**: Tests are required by the project constitution. Core logic tests must be written before implementation; integration tests use real local processes, PTYs, SQLite, temporary Git repositories, and filesystem fixtures. Run supported-platform checks on Ubuntu/Linux and Windows.

**Task format**: `- [ ] T### [P?] [US#?] Description with exact file path(s)`

## Phase 1: Setup

**Purpose**: Establish the documented npm-workspace TypeScript monorepo and runnable quality commands.

- [x] T001 Create the root npm workspace manifest, development scripts, and engine requirement in `package.json` for Node.js >=22 and npm workspaces; create the cross-platform workspace launcher expected by `start.sh` in `scripts/dev.mjs`.
- [x] T002 Create workspace manifests and package entry points in `apps/server/package.json`, `apps/web/package.json`, `packages/contracts/package.json`, `packages/core/package.json`, `packages/host/package.json`, `packages/storage/package.json`, and `packages/modules/package.json`.
- [x] T003 Configure strict TypeScript, lint, and formatting conventions in `tsconfig.base.json`, `eslint.config.js`, and `.prettierrc.json`.
- [x] T004 Configure Vitest package/server/web projects, Playwright browser tests, and axe accessibility checks in `vitest.config.ts`, `apps/web/playwright.config.ts`, and `apps/web/e2e/foundation.spec.ts`; verify package installation and root scripts after T001-T003.

## Phase 2: Foundational

**Purpose**: Build shared contracts, persistence, host safety boundaries, local-only service access, realtime transport, and the governed UI shell. These tasks block product stories.

- [x] T005 Create shared API request/response, typed error, and versioned realtime envelope types in `packages/contracts/src/api.ts`, `packages/contracts/src/errors.ts`, `packages/contracts/src/realtime.ts`, and `packages/contracts/src/index.ts`.
- [x] T006 [P] Write SQLite migration, transaction rollback, and data-directory tests in `packages/storage/test/migrations.test.ts`.
- [x] T007 Implement the `node:sqlite` connection, versioned SQL migrations, transaction helpers, and persisted/runtime data separation in `packages/storage/src/database.ts` and `packages/storage/src/migrations/0001-initial-schema.sql`.
- [x] T008 Create platform-neutral host interfaces and Linux/Windows adapter boundaries for process, filesystem, shell, port, PTY, and external-launch operations in `packages/host/src/host.ts`, `packages/host/src/linux/index.ts`, and `packages/host/src/win32/index.ts`.
- [x] T009 [P] Write server integration tests proving loopback-only binding, session-token enforcement, trusted Host/Origin checks, and typed errors in `apps/server/test/security/local-session.test.ts`.
- [x] T010 Implement local session creation, Host/Origin validation, request IDs, typed error responses, and default `127.0.0.1` binding in `apps/server/src/auth/session.ts`, `apps/server/src/plugins/security.ts`, and `apps/server/src/config.ts`.
- [x] T011 [P] Write realtime tests for per-topic sequence numbers, resume/replay, gap detection, and snapshot fallback in `apps/server/test/realtime/hub.test.ts`.
- [x] T012 Implement the WebSocket hub, topic authorization, sequence/resume behavior, health endpoint, and backend boot identity in `apps/server/src/realtime/hub.ts`, `apps/server/src/routes/health.ts`, and `apps/server/src/main.ts`.
- [x] T013 Implement the React/Vite app shell and Ant Design 6 token-based design system under `apps/web/src/shell/` and `apps/web/src/design-system/`; meet `docs/08-ux-governance.md` and obtain the `ui-ux-owner` gate before marking this task done.

**Checkpoint**: Root quality scripts run; shared contracts compile; database migration/rollback tests pass; host operations are behind adapters; local access controls and realtime recovery are tested; the UX-approved shell starts on Ubuntu.

## Phase 3: User Story 1 — Import and run a project (Priority: P1)

**Goal**: Safely detect, import, organize, and operate a local project without overwriting existing configuration or touching project files.

**Independent Test**: Import a supported temporary project, review detector suggestions, run an accepted action, inspect state/output, stop it, and verify deleting the portal record leaves the directory intact.

- [x] T014 [P] [US1] Write project detection tests for supported manifests, conflicting/unknown stacks, duplicate paths, and suggest-only behavior in `packages/core/test/projects/detect.test.ts`.
- [x] T015 [P] [US1] Write project/module/action repository tests for CRUD, archive/favorite/pin, search/filter/grouping, and preserving project files on record deletion in `packages/storage/test/projects/repository.test.ts`; write a real-process basic action run/stop test in `packages/modules/test/projects/run-stop.test.ts`.
- [x] T016 [US1] Implement bounded-depth project detection and non-destructive import suggestions in `packages/core/src/projects/detect.ts` and `packages/modules/src/projects/detector.ts`.
- [x] T017 [US1] Implement project/module/action persistence plus a minimal real local run/stop lifecycle using executable-plus-args and managed process-tree cleanup; deleting a record must not delete project files, in `packages/modules/src/projects/service.ts`, `packages/storage/src/repositories/projects.ts`, `packages/modules/src/executions/basic-runner.ts`, and `packages/host/src/process/runner.ts`.
- [x] T018 [US1] Implement project CRUD, list/search/filter/sort, detection/import, module, and basic action run/stop APIs per `specs/001-developer-workspace-portal/contracts/api.md` in `apps/server/src/routes/projects.ts`, `apps/server/src/routes/detect.ts`, and `apps/server/src/routes/actions.ts`.
- [x] T019 [US1] Implement project listing, grouping, search/filter/sort, favorite/pin/archive controls, and one-action Build/Run/Stop controls from the project listing in `apps/web/src/screens/projects/` and `apps/web/src/api/projects.ts`; verify SC-002 allows at most three actions from other primary screens.
- [x] T020 [US1] Implement detector review/import, action selection, and project detail run/stop flows with loading/empty/error states in `apps/web/src/screens/projects/import/` and `apps/web/src/screens/projects/detail/`.
- [x] T021 [US1] Add a real-server Playwright journey for detect → review → import → successful run → stop → delete-record-with-files-preserved; assert SC-001 completes in <60 seconds and ≤8 deliberate interactions, and SC-002 uses ≤1 action from the listing and ≤3 from other primary screens, in `apps/web/e2e/projects.spec.ts`.
- [x] T022 [US1] Record verified project-management behavior, Ubuntu results, and remaining platform limitations in `docs/STATUS.md`.

## Phase 4: User Story 2 — Configure and track command executions (Priority: P1)

**Goal**: Configure safe actions, execute concurrently or sequentially, retain distinct output/results, cancel process trees, and preserve rerun history.

**Independent Test**: Run two real actions with separate stdout/stderr, verify scheduling and histories, cancel a long-running process tree, and rerun a completed execution.

- [x] T023 [P] [US2] Write execution state-machine, invalid-transition, command-construction, scheduler concurrency/queue, and environment-snapshot unit tests in `packages/core/test/executions/state-machine.test.ts`, `packages/core/test/executions/command.test.ts`, and `packages/core/test/executions/scheduler.test.ts`.
- [x] T024 [P] [US2] Write real-process integration tests for stdout/stderr separation, timeout, cancellation, child-process cleanup, and retained log retrieval in `packages/host/test/process/runner.test.ts`.
- [x] T025 [US2] Implement the execution state machine and safe executable-plus-arguments command builder; allow shell use only when explicitly configured in `packages/core/src/executions/state-machine.ts` and `packages/core/src/executions/command.ts`.
- [x] T026 [US2] Implement sequential/concurrent scheduling, configurable concurrency limits, duplicate-start protection, timeout, retry-attempt history, and rerun planning in `packages/core/src/executions/scheduler.ts`.
- [x] T027 [US2] Extend the US1 basic runner with execution timeouts, separate stdout/stderr channels, duration/exit results, output batching, managed process-tree cancellation integration, and bounded rotating file logs in `packages/host/src/process/runner.ts` and `packages/modules/src/executions/log-store.ts`.
- [x] T028 [US2] Implement action/execution CRUD, queue/history/output/cancel/rerun routes and sequenced live-output events per the REST/realtime contracts in `apps/server/src/routes/actions.ts`, `apps/server/src/routes/executions.ts`, and `apps/server/src/realtime/executions.ts`.
- [x] T029 [US2] Implement action configuration, queued/running/history views, and a responsive output viewer that preserves channel identity and bounds rendered output in `apps/web/src/screens/actions/`, `apps/web/src/screens/executions/`, and `apps/web/src/api/executions.ts`.
- [x] T030 [US2] Add real-server Playwright coverage for action configuration, concurrent/sequential runs, cancellation, output channels, history, and rerun in `apps/web/e2e/executions.spec.ts`.
- [x] T031 [US2] Record verified execution behavior, output-retention limits, and Ubuntu results in `docs/STATUS.md`.

## Phase 5: User Story 3 — Work in an interactive terminal (Priority: P1)

**Goal**: Provide real interactive PTY sessions, profile selection, resize/control/input, multiple sessions, and honest reconnect behavior.

**Independent Test**: Open a real shell in a temporary project, interact with a REPL, send Ctrl+C, resize, open a second session, refresh, and verify recovery/loss reporting.

- [x] T032 [P] [US3] Write real PTY integration tests for input/output, resize, Ctrl+C, exit, UTF-8/ANSI text, and backend-loss behavior in `packages/host/test/terminal/pty.test.ts`.
- [x] T033 [US3] Implement `@lydell/node-pty` host adapters, shell detection, validated working directories, session lifecycle, and bounded scrollback for Ubuntu/Linux and Windows in `packages/host/src/terminal/pty.ts`, `packages/host/src/linux/terminal.ts`, and `packages/host/src/win32/terminal.ts`.
- [x] T034 [US3] Implement terminal profile/session APIs and authorized terminal input/resize/output/reconnect WebSocket events in `packages/modules/src/terminals/service.ts`, `apps/server/src/routes/terminals.ts`, and `apps/server/src/realtime/terminals.ts`.
- [x] T035 [US3] Implement xterm.js terminal panes, profile selection, named tabs, split views, keyboard controls, output search/copy/download, and reconnect/lost-session states in `apps/web/src/screens/terminals/` and `apps/web/src/design-system/TerminalPane.tsx`.
- [x] T036 [US3] Add Ubuntu/Linux real-PTY and browser end-to-end coverage for input, resize, Ctrl+C, multiple sessions, refresh recovery, unavailable shells, and ANSI/Vietnamese output search/pause/copy/download in `apps/web/e2e/terminals.spec.ts`.
- [x] T037 [US3] Record actual Ubuntu PTY verification and any Windows/native-prebuild limitations in `docs/STATUS.md` and `specs/001-developer-workspace-portal/research.md`.

## Phase 6: User Story 4 — Safely manage processes and ports (Priority: P2)

**Goal**: Show process identity/relationships and port ownership, prevent unsafe termination, and surface conflicts before starting actions.

**Independent Test**: Start a managed listener, observe it in process and port views, create a conflict, and prove an unmanaged process cannot be stopped without explicit acknowledgement.

- [x] T038 [P] [US4] Write real-host integration tests for process identity, parent/child trees, adoption/orphan states, port inspection, and confirmation-gated unmanaged termination in `packages/host/test/process/inspector.test.ts` and `packages/host/test/ports/inspector.test.ts`.
- [x] T039 [US4] Implement process inspection, managed-identity verification, safe re-adoption, orphan/lost reporting, and explicit acknowledgement for unmanaged termination in `packages/host/src/process/inspector.ts` and `packages/modules/src/processes/service.ts`.
- [x] T040 [US4] Implement TCP availability checks, binding associations, conflict detection, and safe alternative suggestions without stopping the port owner in `packages/host/src/ports/inspector.ts` and `packages/modules/src/ports/service.ts`.
- [x] T041 [US4] Implement process/port list, detail, check, binding, and confirmation-gated stop APIs in `apps/server/src/routes/processes.ts` and `apps/server/src/routes/ports.ts`.
- [x] T042 [US4] Implement process tree and port screens with managed/unmanaged identity, conflict explanation, and explicit consequence confirmation in `apps/web/src/screens/processes/` and `apps/web/src/screens/ports/`.
- [x] T043 [US4] Add real-server Playwright tests for a managed listener, occupied-port preflight, suggested alternative, unmanaged-stop acknowledgement, and SC-005 conflict resolution in ≤2 interactions in `apps/web/e2e/processes-ports.spec.ts`.
- [x] T044 [US4] Record process identity and port behavior verified on Ubuntu, plus Windows gaps, in `docs/STATUS.md`.

## Phase 7: User Story 5 — Manage repositories and environment profiles safely (Priority: P2)

**Goal**: Inspect/operate on local Git repositories and resolve layered environment profiles while preserving changes and masking secrets.

**Independent Test**: Use a temporary Git repository with uncommitted changes and two layered profiles; verify destructive confirmations, resolution precedence, stable execution snapshots, and secret masking.

- [x] T045 [P] [US5] Write core environment-precedence/cycle/missing-required/secret-mask tests and real temporary-repository Git safety tests in `packages/core/test/environments/resolver.test.ts` and `packages/modules/test/git/safety.test.ts`.
- [x] T046 [US5] Implement environment profile inheritance, variable validation, required values, spawn-time immutable snapshots, encrypted secret persistence, and masked history/export in `packages/core/src/environments/resolver.ts`, `packages/modules/src/environments/service.ts`, and `packages/storage/src/repositories/environments.ts`.
- [x] T047 [US5] Implement real local Git status/history/diff/branch/remote and documented operations; require confirmation for destructive or history-rewriting commands in `packages/modules/src/git/service.ts` and `packages/host/src/git/cli.ts`.
- [x] T048 [US5] Implement environment profile and Git APIs, typed conflict/confirmation errors, and explicit audited secret reveal in `apps/server/src/routes/environments.ts` and `apps/server/src/routes/git.ts`.
- [x] T049 [US5] Implement environment profile editing/resolution/history/secret masking and Git status/diff/operation screens with consequence confirmations in `apps/web/src/screens/environments/`, `apps/web/src/screens/git/`, and `apps/web/src/api/environments.ts`.
- [x] T050 [US5] Add real-server Playwright coverage for layered values, execution snapshot stability, secret-safe history/export, Git diff, destructive-operation confirmation, and SC-006 stage/commit in ≤4 interactions in `apps/web/e2e/environments-git.spec.ts`.
- [x] T051 [US5] Record measured environment and Git safety results, including Ubuntu temporary-repository tests, in `docs/STATUS.md`.

## Phase 8: User Story 6 — Orchestrate related projects (Priority: P2)

**Goal**: Start workspace services in dependency order, preserve partial-failure state, stop in reverse order, and run safe local workflows.

**Independent Test**: Create dependent and independent services, force one startup failure, verify visible running/blocked states and reverse-order stop, then run a workflow with conditions and a local script step.

- [x] T052 [P] [US6] Write acyclic dependency-graph/topological-order tests and workflow graph/condition/retry/timeout/cancel/output-passing tests, including rejection of remote targets, in `packages/core/test/workspaces/dependency-graph.test.ts` and `packages/core/test/workflows/engine.test.ts`.
- [x] T053 [US6] Implement workspace/member/dependency persistence, graph validation (same-workspace members, no self-reference, acyclic graph), readiness checks, partial-failure reporting, and reverse-order stop in `packages/modules/src/workspaces/service.ts` and `packages/storage/src/repositories/workspaces.ts`.
- [x] T054 [US6] Implement acyclic workflow execution with sequential/parallel action and local script nodes, conditions, retry, timeout, cancellation, output passing, and the existing action safety rules in `packages/core/src/workflows/engine.ts` and `packages/modules/src/workflows/service.ts`.
- [x] T055 [US6] Implement workspace dependency editor/status and workflow graph/run-detail screens, including partial-failure and blocked-node states, in `apps/web/src/screens/workspaces/` and `apps/web/src/screens/workflows/`.
- [x] T056 [US6] Add real-server Playwright tests for dependency-ordered start, partial failure, reverse stop, local workflow action/script execution, and SC-003 five-service startup-state visibility within one second in `apps/web/e2e/workspaces-workflows.spec.ts`.
- [x] T057 [US6] Record verified workspace/workflow behavior and confirm no remote workflow target exists in `docs/STATUS.md`.

## Phase 9: User Story 7 — Observe, edit, and back up work (Priority: P3)

**Goal**: Deliver monitoring, actionable in-app/browser notifications, safe file editing, profiles, import/export, and confirmed replacement restore.

**Independent Test**: Trigger a failed action and port conflict, inspect dashboard/events, edit an allowed text file and recover its prior copy, verify a path escape is rejected, then export and restore valid/invalid snapshots.

- [x] T058 [P] [US7] Write tests for filesystem traversal/symlink rejection, pre-write file recovery, notification permission denial, secret-free exports, invalid snapshots, and rollback-safe snapshot replacement in `packages/host/test/files/guard.test.ts`, `packages/modules/test/backup/restore.test.ts`, and `packages/modules/test/notifications/delivery.test.ts`.
- [x] T059 [US7] Implement system/project/execution/process/port/workspace summaries, retained metrics, event history, in-app notifications, and opt-in browser notification delivery without claiming delivery when permission is denied in `packages/modules/src/monitoring/`, `packages/modules/src/notifications/`, and `apps/server/src/routes/analytics.ts`.
- [x] T060 [US7] Implement allowed-root file browse/search/read/write, symlink/traversal protection, per-write recoverable copies, and validated external-editor launching in `packages/host/src/files/file-system-guard.ts`, `packages/modules/src/files/service.ts`, and `packages/modules/src/files/editor.ts`.
- [x] T061 [US7] Implement schema-versioned configuration import/export and validated, explicitly confirmed snapshot-replacement backup/restore; default exports omit secrets and failed restores preserve prior state in `packages/modules/src/backup/service.ts` and `packages/storage/src/repositories/backups.ts`.
- [x] T062 [US7] Implement application profile creation/switching, external-editor configuration, and unavailable-tool reporting without silent substitution in `packages/modules/src/profiles/` and `apps/server/src/routes/profiles.ts`.
- [x] T063 [US7] Implement dashboard, event/notification center, safe file editor, backup/restore, and settings/profile screens with loading/empty/error/offline/unavailable states and recovery actions in `apps/web/src/screens/overview/`, `apps/web/src/screens/files/`, `apps/web/src/screens/notifications/`, and `apps/web/src/screens/settings/`.
- [x] T064 [US7] Add real-server Playwright coverage for dashboard alerts, browser permission denial, safe file recovery/path rejection, secret-free export, invalid backup rejection, and confirmed replacement restore; assert SC-004 alert-to-error in ≤2 actions/5 seconds and SC-009 snapshot restoration plus 100% secret exclusion from default exports in `apps/web/e2e/monitoring-files-backup.spec.ts`.
- [x] T065 [US7] Record verified monitoring, file safety, notification, import/export, and restore behavior in `docs/STATUS.md`.

## Phase 10: Polish and Cross-Cutting Quality

**Purpose**: Verify the full product against the success criteria and supported platforms without overstating unverified behavior.

- [x] T066 Add Ubuntu/Linux and Windows CI jobs for install, typecheck, lint, unit/integration tests, and supported-platform integration suites in `.github/workflows/ci.yml`.
- [x] T067 Add measurable tests for 10,000 output lines/second, one-million-line output search/copy/download without UI lockup, SC-007 usable search latency (95% ≤1 second), and SC-008/NFR-008 managed-process state recovery within two seconds after refresh without stopping the process in `packages/modules/test/performance/output.test.ts` and `apps/web/e2e/performance.spec.ts`.
- [x] T068 Verify primary screens in light/dark themes at 768/1,024/1,280-pixel widths; confirm keyboard/contrast/accessibility criteria, zero critical or serious automated accessibility findings, and every UX rubric criterion scores ≥4/5; obtain final `ui-ux-owner` approval and record evidence in `docs/ux-reviews/phase-acceptance.md`. _(2026-11-28: PASS có điều kiện — còn C1 chụp lại ảnh bằng chứng sau sửa, C3 quyết định về mã DS WP-F không có trong checkout.)_
- [x] T069 Update the runnable Ubuntu/Windows setup, validation commands, native PTY constraints, security boundaries, and measured limitations in `specs/001-developer-workspace-portal/quickstart.md` and `docs/13-ci-and-platform-notes.md`.
- [ ] T070 Run root typecheck, lint, unit/integration, and Playwright suites on Ubuntu and Windows; reconcile FR/NFR evidence and verified/partial/not-implemented status in `docs/STATUS.md`.
- [ ] T071 Prepare and conduct moderated usability sessions with 3–5 developers who regularly use local projects; test five journeys (project import/run, execution cancel/rerun, interactive terminal, workspace/workflow orchestration, and Git/environment safety), record unaided completion evidence, and verify SC-010 ≥80% completion in `docs/ux-reviews/usability-test-plan.md` and `docs/ux-reviews/usability-results.md`.

## Dependencies and Execution Order

### Phase dependencies

- **Setup (Phase 1)**: No prerequisites.
- **Foundational (Phase 2)**: Depends on Setup; blocks all user stories.
- **US1 (Phase 3)**: Depends on the foundation; provides project/action records and the basic run/stop path.
- **US2 (Phase 4)**: Depends on US1 action definitions and extends the execution lifecycle, scheduling, and retained output.
- **US3 (Phase 5)**: Depends on the foundation only; can run in parallel with US1/US2 after Phase 2.
- **US4 (Phase 6)**: Depends on US1 project/action associations and US2 managed process lifecycle.
- **US5 (Phase 7)**: Depends on US1 project records; can run in parallel with US3/US4 after the project model is available.
- **US6 (Phase 8)**: Depends on US1 projects/actions, US2 execution services, and US5 environment resolution.
- **US7 (Phase 9)**: Depends on the earlier data and event sources; individual file/profile work can begin after foundation, but integrated acceptance follows US1–US6.
- **Polish (Phase 10)**: Depends on the stories selected for release; full-product acceptance requires all seven.

### Parallel opportunities

- After Setup, T006/T009/T011 can be authored in parallel because they cover separate storage, security, and realtime test files.
- After the foundation, US3 can be implemented independently of US1/US2. In US1, T014 and T015 are parallel; in US2, T023 and T024 are parallel; in US5, environment and Git implementation can proceed in separate files after the shared tests.
- Within a story, tasks marked `[P]` are limited to independent tests or files; service/API/UI integration waits for its listed prerequisites.
- US4 depends on execution identity and US6 depends on action execution; do not parallelize those integrations ahead of their prerequisite stories.

### Per-story independent acceptance

- **US1**: Detect/import a temporary supported project, execute and stop an accepted action, verify output/state, and delete only its portal record.
- **US2**: Run two real actions with isolated stdout/stderr, verify queue/order/history, cancel a process tree, and rerun without overwriting the prior attempt.
- **US3**: Use a real PTY for interactive input/control/resize, multiple sessions, UTF-8/ANSI output, and reconnect/lost-session disclosure.
- **US4**: Inspect a managed process and listening port, detect conflict, offer an alternative, and refuse unmanaged termination absent acknowledgement.
- **US5**: Verify documented environment precedence and secret masking alongside real Git inspection and confirmed destructive operations on a temporary repository.
- **US6**: Start a dependency graph, observe partial failure and blocked dependents, stop in reverse order, and execute local workflow steps safely.
- **US7**: Verify dashboard/events, permission-denied in-app notification history, safe file recovery/path rejection, secret-free export, and rollback-safe confirmed restore.

## Implementation Strategy

1. Complete Setup and Foundational tasks, then validate the shell and local security boundary on Ubuntu.
2. **MVP**: Complete US1 only, including a real project import and basic run/stop journey; stop and validate its independent acceptance criteria before expanding.
3. Add US2 and US3 as the next independently verifiable P1 slices.
4. Add US4–US6 in dependency order, then US7 for data-management and observability.
5. Run cross-platform, performance, accessibility, and UX gates before claiming full-product completion.

## Requirement Traceability

Each requirement maps to at least one implementation task and one verification task. The verification IDs below identify the test-first unit/integration tasks and/or the end-to-end acceptance task.

| Requirement | Implementation task(s) | Verification task(s) |
|---|---|---|
| FR-001 | T017-T018 | T015, T021 |
| FR-002 | T016, T018, T020 | T014, T021 |
| FR-003 | T019 | T015, T021 |
| FR-004 | T017-T018, T025-T029 | T023, T030 |
| FR-005 | T026, T028-T029 | T023, T030 |
| FR-006 | T025, T028 | T023, T030 |
| FR-007 | T027-T029 | T024, T030 |
| FR-008 | T017, T026-T028 | T024, T030 |
| FR-009 | T033-T035 | T032, T036 |
| FR-010 | T035 | T036 |
| FR-011 | T039, T041-T042 | T038, T043 |
| FR-012 | T039, T041-T042 | T038, T043 |
| FR-013 | T040-T042 | T038, T043 |
| FR-014 | T047-T049 | T045, T050 |
| FR-015 | T046, T048-T049 | T045, T050 |
| FR-016 | T046, T048-T049 | T045, T050 |
| FR-017 | T053, T055 | T052, T056 |
| FR-018 | T054-T055 | T052, T056 |
| FR-019 | T054 | T052, T056-T057 |
| FR-020 | T059, T063 | T064 |
| FR-021 | T060, T063 | T058, T064 |
| FR-022 | T059, T063 | T058, T064 |
| FR-023 | T033-T035, T062-T063 | T032, T036 |
| FR-024 | T061 | T058, T064 |
| FR-025 | T061 | T058, T064 |
| FR-026 | T061 | T058, T064 |
| FR-027 | T013, T019-T020, T029, T035, T042, T049, T055, T063 | T021, T030, T036, T043, T050, T056, T064, T068 |
| NFR-001 | T010, T066 | T009, T070 |
| NFR-002 | T010, T012 | T009, T011 |
| NFR-003 | T060 | T058, T064 |
| NFR-004 | T027, T029, T067 | T024, T067 |
| NFR-005 | T033, T066 | T036, T070 |
| NFR-006 | T013, T019-T020, T029, T035, T042, T049, T055, T063 | T068 |
| NFR-007 | T013, T019-T020, T029, T035, T042, T049, T055, T063 | T068 |
| NFR-008 | T017, T027, T067 | T024, T030, T067 |
| NFR-009 | T035, T059, T063 | T036, T064 |
| SC-001 | T019-T020 | T021 |
| SC-002 | T019-T020 | T021 |
| SC-003 | T053, T055 | T056 |
| SC-004 | T059, T063 | T064 |
| SC-005 | T040-T042 | T043 |
| SC-006 | T047-T049 | T050 |
| SC-007 | T027, T029, T067 | T067 |
| SC-008 | T017, T027, T067 | T024, T067 |
| SC-009 | T061 | T058, T064 |
| SC-010 | T068, T071 | T071 |
| SC-011 | T013, T063, T068 | T068 |

## Format Validation

All implementation tasks use unchecked checklist boxes, sequential `T###` IDs, story labels on story tasks only, `[P]` only for independent work, and explicit repository-relative file paths. Setup, foundational, and polish tasks intentionally have no user-story label.

## Phase 9: Phản hồi dùng thử vòng 1 (2026-11-29)

**Nguồn**: góp ý của người dùng sau khi chạy thử bản demo. Quyết định đã chốt: "clone project" gồm cả clone repo từ remote lẫn nhân bản record cấu hình; xác thực remote dùng cấu hình sẵn của máy (ssh-agent, credential helper), portal không lưu mật khẩu/token và git chạy không tương tác; đợt A chạy song song với B1.

### A — Hoàn thiện giao diện
- [x] T072 [A] Bảng công cụ dưới của shell nối dữ liệu thật: tab Output (output execution đang chạy/gần nhất), Executions (đang chạy/hàng đợi), Tasks (workspace/workflow run đang chạy), Terminals (sau T035) thay cho placeholder, trong `apps/web/src/shell/` và `apps/web/src/panels/`.
- [x] T073 [A] Trang Projects: sửa đầy đủ metadata (tên, mô tả, tag, ngôn ngữ/framework, cổng mặc định, thư mục làm việc), quản lý module, nhân bản record cấu hình (project/module/action) và nút "Clone từ remote" (phụ thuộc T076) trong `apps/web/src/screens/projects/` và API tương ứng.
- [x] T074 [A] Khung danh sách dùng chung (`apps/web/src/design-system/ListView*`): chế độ xem lưới/danh sách/chi tiết, cỡ small/normal/large/huge, phân trang, tìm kiếm, bộ lọc, lưu tùy chọn theo màn; áp dụng cho Projects, Ports, Processes, Executions, Workspaces, Workflows, Notifications.

### B — Git thành tính năng độc lập
- [x] T075 [B1] Registry repo riêng (không phụ thuộc project): migration, `ReposService`, đăng ký thư mục có sẵn (kể cả chưa phải git), `git init`, quản lý remote/branch/tag, fetch/pull/push với remote + branch chỉ định rõ.
- [x] T076 [B1] Clone từ remote vào registry (và đăng ký thành project theo yêu cầu), không tương tác (GIT_TERMINAL_PROMPT=0), báo lỗi xác thực rõ.
- [x] T077 [B1] API + UI registry repo, init/clone, quản lý remote/branch/tag, chọn remote/branch khi fetch/pull/push.
- [x] T078 [B2] Thao tác nâng cao qua service/API với xác nhận token cho thao tác hủy diệt: commit/amend, merge, rebase, rebase -i (todo list từ UI, chạy không tương tác), cherry-pick, stash, reflog, giải quyết xung đột (ours/theirs/sửa tay, tiếp tục/hủy).
- [x] T079 [B3] UI: đồ thị lịch sử commit (SVG tự vẽ, không thêm thư viện), xem thay đổi, màn các thao tác nâng cao và giải quyết xung đột.
- [x] T080 [B] e2e server thật cho Git độc lập (init/clone từ remote bare cục bộ, fetch/pull/push chọn remote/branch, merge/rebase/cherry-pick/stash, xung đột), cổng UX cho T072–T079 và cập nhật `docs/STATUS.md`.

## Phase 10: Thiết kế lại bố cục (LR-*, 2026-11-28)

**Nguồn**: phản hồi review demo vòng 2; kế hoạch đã duyệt ở `docs/design/10-layout-redesign.md` (mục G), i18n ở `docs/design/11-i18n-audit.md`. Gốc lỗi: chuỗi chiều cao không bị chặn (`min-height:100vh`) làm cả trang kéo dài và đẩy Bảng dưới ra ngoài màn hình. (Đánh số "Phase 10" nối tiếp Phase 9 phản hồi dùng thử, không phải "Phase 10: Polish" ở trên.)

- [x] T081 [LR-0] Đo baseline bố cục: `apps/web/e2e/layout-measure.spec.ts` + `layout-support.ts` (mock đủ 13 route qua `LayoutApi`) ghi `docs/design/assets/layout-redesign/baseline.json` (scrollHeight/innerHeight, vùng nội dung, host Terminal, hộp Bảng dưới; 1280×720, Bảng dưới đóng/mở) trước khi sửa, đo lại sau LR-1 ra `after-lr1.json`.
- [x] T082 [LR-1] Nền móng bố cục: shell cao đúng `100dvh` (không cuộn cả trang); `kind: 'flow'|'workbench'` khai báo cho 13 route (`shell/navigation.tsx`, App truyền xuống shell) + `usePageKind`; component DS `Page`/`PageBar`(36px)/`Tray`/`Panel`/`TabStrip`/`MasterDetail` (antd `Splitter`) trong `apps/web/src/design-system/layout/`; hook `useContainerSize`, `useWindowedList` (tự viết, không thêm thư viện); token vai trò (gutter, gap-block/inline/tight, pad-pane/form, bar-height, row-height) và scrollbar token trong `theme.ts`/`layout.css`; bỏ tiêu đề lặp ở topbar; `PageHeader` → `Page`; `dwp-project-panel`/`dwp-exec-panel` về một định nghĩa; `RepoTabs` chạy trên `TabStrip`; đăng ký `/_ds` + `component-specs.ts`; test `layout-shell.spec.ts` (AC-1/AC-2: không cuộn cả trang ở 13 route × 390/768/1024/1280 × Bảng dưới đóng/mở) + unit test hook/component/token.
- [x] T083 [LR-I0] Hạ tầng i18n tự viết (0 dependency): `apps/web/src/i18n/` (từ điển `vi` làm gốc kiểu, `en` đủ khóa bắt buộc ở `tsc`, `translate`/`useT`/`useFormat`/`labelTable`, plural bằng `Intl.PluralRules`, `format.ts` thay các hàm `vi-VN` rải rác), antd `ConfigProvider locale`, `<html lang>` động, `localStorage['dwp.ui.language']` ∈ {vi,en,system} đọc trước first paint + đồng bộ giữa tab, `language` trong profile (`vi|en|system`), bộ chọn ở menu giao diện topbar và Settings › Giao diện; glossary `docs/design/12-glossary.md`; migrate shell, navigation, `*-page.ts`, design-system, Bảng dưới, bell, palette; ratchet `scripts/check-i18n.mjs` + `i18n-baseline.json` (3.583 → 3.210 dòng), ESLint `no-restricted-syntax` (warn) cho thư mục đã migrate; test từ điển + lõi (vitest) và `e2e/i18n.spec.ts`.
- [x] T084 [LR-2] Bảng dưới v2: chiều cao lưu theo **tỉ lệ** cột nội dung (mặc định 0,30; `dwp.bottomPanel.v2`, migrate `v1` px→ratio), clamp để thân trang luôn ≥ `PAGE_MIN`=320px (cửa sổ <600px: ≤40%) thay cho `PANEL_RESERVED_HEIGHT`; tối đa hóa (nút, `` Ctrl+Shift+` ``, nhấp đúp header, palette; trang ẩn bằng CSS, thoát khi chuyển màn); cờ `hidden` ẩn bảng mà không unmount (chừa cho LR-3); tay nắm kéo 12px có grip; Drawer mobile 70dvh có grabber và không tự mở khi tải (N7/N8); chạy trên `TabStrip`; Output một hàng (chọn execution, tự chuyển, lọc kênh, tạm dừng, mở chi tiết, dừng) và mỗi tab đúng một vùng cuộn; test `panel-model`/`bottom-panel` (vitest) + `bottom-panel.spec.ts`/`layout-shell.spec.ts` (AC-2).
- [x] T085 [LR-3] Focus/Fullscreen: `useViewMode` (reducer thuần) + `ViewModeContext`, `data-view` trên `.dwp-app-layout` ẩn chrome bằng CSS (không unmount; bảng dưới qua prop `hidden`, PageBar giữ h1 cho trình đọc), pill thoát nổi + `Ctrl+Shift+F`/`Ctrl+Shift+Enter`/Esc (trừ xterm, ô nhập, popup đang mở), Fullscreen API trên `documentElement` (`fullscreenchange`, từ chối → Focus, ẩn khi không hỗ trợ), nút PageBar + lệnh palette + bảng phím tắt `?`, lưu theo màn chỉ Terminals/Repositories (`dwp.view.v1`); gán lại phím qua profile → backlog; test vitest `test/shell` + e2e `focus-mode.spec.ts`.
- [x] T086 [LR-4a/4b/4c] ListView v2 (Projects làm màn mẫu): slot `PageTray/PageSummary/PageActions` (màn đưa công cụ vào PageBar/Tray qua portal), `ListTools` một hàng (tìm · Bộ lọc kèm chip · chế độ · Hiển thị; mọi control cùng chiều cao) trong Tray mở mặc định từ 1280px, `ToolPopover` (focus vào/Tab xoay vòng/Esc trả focus), `ListRegion` (một vùng cuộn, header bảng sticky, phân trang cố định đáy vùng), bảng >60 dòng/trang dùng antd `virtual`; registry trường `ListField{id,label,minTier,priority,width,required,sortKey,role,render}` với 4 tầng thông tin tích lũy (`list-fields.ts`, `data-field` trong DOM), `useListColumns` + `ColumnManager` (chọn/ẩn/đổi thứ tự bằng nút ↑/↓ + Alt+↑/↓, kéo-thả phụ, cột bắt buộc khóa, "Đặt lại theo cỡ", lưu `dwp.list.<key>.cols.v1`), Projects theo bảng C2; test `list-fields` + `list-view-fields` (vitest) và `list-views.spec.ts` (AC-3/4/5 + ma trận).
- [x] T086d [LR-4d] Migrate Executions, Processes, Ports(+Binding), Workspaces, Notifications, Workflows (danh sách) sang `fields`/`ListTools`/`ListRegion` theo bảng tầng C2: registry trường 4 tầng mỗi màn (`*-fields.tsx`), Tray một hàng (tìm · Bộ lọc · Hiển thị Cỡ+Cột), một vùng cuộn + phân trang đáy, bảng mặc định, cột chọn/đổi thứ tự/lưu `dwp.list.<key>.cols.v1`, hành động chính (Dừng/Hủy/Mở/Chạy/Sửa/Xóa) giữ nguyên xác nhận và `aria-label`; Ports thành hai tab (Cổng/Binding); `ListRegion top?`, `FieldDash/inTable`; vitest `*-fields.test.tsx`, e2e AC-3/4/5 + ma trận overflow/axe. Chưa migrate (LR-I1/LR-5): chi tiết Execution/Process/Workspace, editor + run Workflow, PreferencesPanel, form Binding/PortCheck, Repositories (LR-5); `ListToolbar` cũ còn cho Repositories + gallery.
- [x] T087a [LR-5a] Repository/Git khung workbench: `RepoBar` đưa tên/nhánh/↑↓/tóm tắt + `⟳`/`Đồng bộ`/`ⓘ`/`⋯` vào PageBar (slot), `RepoStrip` 1 dòng, Drawer Đồng bộ (giữ chọn remote+branch rõ ràng, mô tả→token), toast thành công + "Xem output", 13 tab → 6 (Thay đổi · Lịch sử · Nhánh[Nhánh|Remote|Tag] · Stash · Xung đột[chỉ khi có] · Nâng cao[Thao tác|Reflog|Nguy hiểm]) với alias `?tab=` cũ + `?section=` (`repo-tabs-model.ts`); test unit + `repos.spec.ts`, `environments-git.spec.ts`, `git-advanced.spec.ts`, `*-real.spec.ts` cập nhật.
- [x] T087b [LR-5b] Thay đổi + Lịch sử: danh sách file ảo hóa, `DiffViewer` ảo hóa dòng + phóng to diff, commit dock gập, `SplitPanes` (ẩn/hiện, nhớ cỡ, bàn phím), Lịch sử ảo hóa/nạp trang khi cuộn + chip "N file +a −d" (`graph?stats=true`, server + contracts + docs 04/21), chi tiết commit = danh sách file → diff từng file; bố cục theo container (3/2/1 pane); `repos-heavy.spec.ts` (AC-6/7/10/13) + unit `repo-tabs-model`/`changes-model`/`diff-model`/`pane-prefs`/`virtual-panes`.
- [x] T087c [LR-5c] Stash theo mẫu master-detail (danh sách | nội dung | diff), So sánh ref thành pane (file | diff), Xung đột tự mở tab khi phát hiện, polish Nhánh/Remote/Tag/Nâng cao (công tắc mục dính, Reflog không cuộn đôi); `repos-lr5c.spec.ts` + `git-advanced.spec` cập nhật.
- [x] T087d [LR-5d] Diff 2 cột (nhớ lựa chọn), chọn nhiều file bằng `Space`/Shift/Ctrl + Stage/Unstage hàng loạt, prefetch diff file kề, Focus cho Git lấp đầy (AC-8) — unit `changes-model`/`diff-model` + e2e `repos-lr5c.spec.ts`.
- [x] T088 [LR-6] Terminals v2: `TermBar` một hàng (tab + chấm trạng thái, mới/chia/profile/hiển thị), toolbar pane → lớp phủ `Tìm`+`⋯`, chân trang pane, host lấp đầy (AC-8: 562/365/662px @1280×720), refit không đo 0×0, tìm kiếm terminal `Ctrl+Shift+S` (Focus `Ctrl+Shift+F` chạy được trong xterm), i18n `terminals.*`, sửa test reconnect chạy đua; `terminals-layout.spec.ts` + unit.
- [x] T089 [LR-I1b] i18n `screens/repositories/**` (1.018 → 0 dòng, ratchet 0 toàn web; `describeGitError`/`describeRepoError`/`git-consequences.ts` qua `describeError`/khóa `gc.*`; ESLint `error` toàn web; `i18n.spec` có Repositories).
- [x] T090 [LR-7] cổng QA `layout.spec.ts` + báo cáo UX tổng. (xong 2026-12-05: `docs/ux-reviews/phase10.md`)
- [x] T089a [LR-I1a] i18n mọi màn trừ repositories (ratchet 2.658 → 1.018, 0 ngoài repositories) + lớp lỗi `i18n/errors.ts` theo `details.errorCode` + mã ổn định mới ở server (execution/project/validation/process/port, `reasonCode`/`errorCode` workspace-workflow, `titleKey` sự kiện/alert) + ESLint `error` + `i18n.spec` mở rộng + chunk `en` lazy.

## Phase 11 — Feedback vòng 3 (FB-*, 2026-12-05)

**Nguồn**: feedback người dùng vòng 3; mỗi WP có tài liệu thiết kế riêng. Nhánh `feat/portal-feedback-r3`.

- [x] FB-A [FB-A] Bảng đẹp hơn + cắt gọn nội dung dài (feedback vòng 3 mục 3+4): `design-system/ListView/table.css` (khung bo góc/viền/bóng, header nền nhạt, padding theo token, zebra/hover/selected, ô một dòng), `TruncatedText` (ellipsis, popup hover+focus, Esc, copy, `lines`, `tip`, DOM cắt ở 1024 ký tự), áp cho Ports/Processes/Executions/Projects/Repositories/Workflows/Workspaces/Notifications/Files/Environments/Overview; i18n `trunc.*`; unit `truncated-text.test.tsx` + e2e `truncate-table.spec.ts`; thiết kế `docs/design/16-table-truncate.md`.
- [x] FB-B [FB-B] Hiệu năng webapp (feedback vòng 3 mục 5): đo baseline → `docs/design/13-performance.md`; tách `projectsPage` (Projects lazy), `sideEffects:false` contracts, `manualChunks` vendor, prefetch route (idle + hover menu, `route-loaders.ts`), quét procfs nhường event loop + single-flight (`packages/host/src/{scheduling,ports/inspector,process/inspector}.ts`), index đọc `executions/workflow_runs(queued_at DESC)` (`storage/database.ts`), `./start.sh --prod`/`start:prod`, `server.warmup`, ngân sách bundle `check:bundle`; test `scheduling`/`read-indexes`/`bundle-budget`/`route-loaders` + e2e `perf-navigation.spec.ts`. **Xong 2026-12-05:** chunk lúc click 35→0, chunk vào 1.831→1.003 KB, `/health` dưới tải quét 307→25 ms, SQL 68→0,17 ms; CPU render không đổi (giảm phần tử ô bảng thuộc FB-A, đề xuất ở §5).
- [x] FB-C1 [FB-C] Output Project/Execution — lõi dòng (chunk→dòng, bỏ ANSI) + lọc (kênh/mức/chữ/regex), tìm, copy, clear màn hình (chỉ phía client, có "Hiện lại"), wrap, tải phần lọc cho Text mode; `apps/web/src/screens/executions/` (thiết kế: `docs/design/14-project-terminal-output.md`, ~2,5 ngày). **Xong 2026-12-05:** `output-lines/filter/search/prefs.ts`, `OutputToolbar.tsx`, `OutputViewer` dựa trên dòng; unit + `e2e/execution-output.spec.ts`.
- [x] FB-C2 [FB-C] Chế độ Terminal (xterm chỉ xem, dùng lại `@xterm/xterm`/fit/search sẵn có, không thêm thư viện): `ExecutionTerminal`, chuyển Text|Terminal, tách `copyText` → `design-system/clipboard.ts` (~3 ngày). **Xong 2026-12-05:** `ExecutionTerminal.tsx` + `terminal-writer.ts`, chuyển Text|Terminal (nhớ lựa chọn), tìm bằng SearchAddon, `design-system/clipboard.ts`; `e2e/execution-terminal.spec.ts`.
- [x] FB-C3 [FB-C] Phát hiện URL/cổng (output + đối chiếu `GET /ports` theo `executionId`) và nút "Mở web/Swagger/App" với `parseSafeUrl` (loopback, host ngoài cần xác nhận, không tự mở, `rel=noopener noreferrer`) (~2,5 ngày). **Xong 2026-12-05:** `output-links.ts` (`parseSafeUrl`), `useExecutionEndpoints.ts`, `OpenAppMenu.tsx`, link trong Text/Terminal; ≥25 dòng log thực + ca độc hại.
- [x] FB-C4 [FB-C] Tích hợp 3 màn (Project detail, `/executions/:id`, Bảng dưới), compact/a11y/phím tắt/i18n, e2e + axe, cổng UX, cập nhật docs 04/14/05 (~2 ngày). **Hết Pha 1 (không đổi server/contract).** **Xong 2026-12-05:** tích hợp 3 màn, compact, phím tắt nhóm Output, i18n, e2e + axe; báo cáo `docs/ux-reviews/execution-output.md`.
- [x] FB-C5 [FB-C] Pha 2 (đã duyệt, xong — docs/handoff-tp1.md): chạy action trong PTY — `tty` ở run request/`ExecutionDto`/migration, `PtyProcessDriver`, cờ `executions.tty` (~4 ngày).
- [x] FB-C6 [FB-C] Pha 2 (xong): WS `execution_input`/`execution_resize` + guard, giới hạn tốc độ dùng chung với terminal-socket (~2 ngày).
- [x] FB-C7 [FB-C] Pha 2 (xong — docs/handoff-tp2.md; Windows/ConPTY chưa kiểm tay): UI tương tác ("Chạy trong Terminal", cho phép nhập, thanh phím, Windows thử nghiệm), e2e PTY thật Linux (~3 ngày).
- [x] FB-D0 [FB-D] Spike canvas (thiết kế: `docs/design/15-workspace-dag.md`): `@xyflow/react` + layout phân tầng tự viết vs dagre trên DAG 50/200 node; đo gzip chunk thật, fps, DOM node, xác nhận roving tabindex/`ariaLabelConfig`; **không thêm dependency vào repo trước khi người dùng duyệt Q2** (~1,5 ngày). — **Xong 2026-12-05 về cài đặt và đo bundle** (đóng ở FB-D6): `@xyflow/react` 13.0.3 (MIT) commit `97efb4a`; chunk canvas lazy ≈ **89 KB gzip** (258,9 KB raw), `edit-ui` 4,7 KB gzip, `check:bundle` xanh; layout phân tầng **tự viết đạt** (200 node/380 cạnh: trung vị 2,0 ms, 171 giao cắt so với 323 chưa sắp), nên **không cần dagre**. Không làm spike riêng so sánh với dagre (không cài thêm thư viện); roving tabindex/`ariaLabelConfig`/`aria-live` đã được xác nhận bằng e2e D3.
- [x] FB-D1 [FB-D] Contract + migration + lõi đồ thị Workspace DAG: điều kiện cạnh `on_ready|on_success|on_complete|on_failure`, thuộc tính node (label/timeout/retry/onError/enabled/position), `maxConcurrency`/`failurePolicy`/`graphRevision`, `POST /graph/validate`, `baseRevision` (409 STALE); migration chỉ-thêm + `rollback/00NN-down.sql`; `packages/{contracts,core,storage}`, `apps/server/src/routes/workspaces.ts`, docs 17/04 (~3 ngày). — **Xong 2026-12-05**: contract `workspace-dag.ts`, migration `0012-workspace-dag.sql` + `rollback/0012-down.sql` (up→down→up xanh), lõi `core/workspaces/dag.ts` + vector `graph-vectors.json`, repository/backup/service/server (khóa đồ thị 409, `graph/validate`, `PATCH dependencies`, `WORKSPACE_GRAPH_STALE`); chi tiết `docs/design/15` Phụ lục C, `docs/17`.
- [x] FB-D2 [FB-D] Scheduler theo sự kiện trong `@dwp/core/workspaces` (queued/retrying, song song theo pha khởi động, retry/backoff, timeout, fail-fast, continue-on-error, run theo phạm vi/tiếp tục), lưu run vào DB, hành động node/cancel/retry, WS delta `workspace.node.state`/`run.state`/`member.live`; **cổng tương đương hành vi cũ** (test hiện có chạy không sửa) + e2e server thật (~6 ngày). — **Xong 2026-12-05**: `core/workspaces/scheduling.ts`, `modules/workspaces/scheduler.ts`, `storage/.../workspace-runs.ts` (không đổi schema), route cancel/retry/actions/member run-stop, delta realtime + `workspace.run` ≤4 Hz; test cũ chạy không sửa (chỉ 2 chỗ đổi có chủ đích, xem `docs/handoff-fb-d.md`).
- [x] FB-D3 [FB-D] Canvas Chạy/Xem: tab "Canvas" cạnh tab "Danh sách" ở màn Workspace (`apps/web/src/screens/workspaces/graph/`, lazy chunk `WorkspaceCanvas` 88,6 KB gzip, `@xyflow/react` 13.0.3 + layout phân tầng tự viết, không thêm dependency), trạng thái realtime theo node qua `RunNodeStore` (`workspace.run` + `workspace.node.state`/`run.state`/`member.live`), một tab-stop + mũi tên theo topology + aria-live, <768px chỉ xem, đo 200 node; tab mặc định vẫn là Danh sách (FB-D6 đổi `DEFAULT_GRAPH_TAB`).
- [x] FB-D4 [FB-D] Canvas Sửa: palette kéo-thả/`＋`, nối cạnh + kiểm vòng tức thời, draft + undo/redo, lưu với `baseRevision`, khóa khi run active, auto-layout, tab Danh sách làm đường thay thế (~5 ngày). — **Xong 2026-12-05**: `graph/edit/` (draft + reducer + undo/redo, kiểm vòng theo vector chung, nối bằng kéo handle/phím `C`, điều kiện cạnh, inspector thuộc tính + cài đặt workspace, sắp xếp phân tầng, lưu `PUT /graph` + `baseRevision`, `POST /graph/validate`, 409 BUSY/STALE, cảnh báo rời trang, aria-live; chunk lazy `edit-ui` 4,5 KB gzip, không thêm dependency; palette chưa kéo-thả, chỉ ＋/Enter); test vitest 61 + e2e mock 15 (`workspace-dag-edit.spec.ts`).
- [x] FB-D5 [FB-D] Panel chi tiết node (Tổng quan/Lần thử/Log/Cấu hình/Cạnh/Ad-hoc), menu hành động theo ma trận trạng thái (Run/Stop/Retry/Retry nhánh/Skip/Mark success/Open output/Open terminal/Run action khác), UX retry tự động + thủ công (~4 ngày). — **Xong 2026-12-05**: `graph/detail/` (panel Tổng quan/Lần thử/Log, menu + hộp xác nhận + RunControls, hành động ở bảng Danh sách), api client `workspaces.ts`, i18n `wsdag.detail.*`/`wsdag.action.*`; còn tab Cấu hình (D4) và ad-hoc "Chạy action khác" từ UI; chi tiết `docs/STATUS.md` + `docs/handoff-fb-d5.md`.
- [x] FB-D6 [FB-D] Hoàn thiện: i18n `wsdag.*` vi/en, a11y (trình đọc màn hình, forced-colors, reduced-motion), <768px chỉ xem, cờ `DWP_WORKSPACE_DAG`, cổng UX + cập nhật STATUS/docs (~3 ngày). — **Xong 2026-12-05** (trừ các mục kiểm tay: NVDA/Orca, cảm ứng thật, kéo cạnh đồ thị lớn, 409 thật): tab Canvas mặc định từ 768 px; cờ `DWP_WORKSPACE_DAG` qua `/health` `flags.workspaceDag`; giải thích menu chạy bị tắt khi Sửa; hẹp giữa chừng giữ bản nháp; `fitView` có lề; kéo-thả từ palette; tab Cấu hình ở panel; dọn 19 khóa `wsdag.*` chết + test khóa thừa; e2e server thật đi trọn kịch bản; báo cáo `docs/ux-reviews/workspace-dag.md`; bàn giao `docs/handoff-fb-d6.md`.
- [x] FB-D7 [FB-D] P1 (xong: D7a dry-run + import/export — docs/handoff-fb-d7a.md; D7b-1 tab Timeline + So sánh run — docs/handoff-fb-d7b1.md; D7b-2 thông báo theo node — docs/handoff-fb-d7b2.md; link `?run=&node=` mở đúng run/node).
- [ ] FB-D8 [FB-D] P1/P2 (chờ duyệt): readiness theo cổng TCP, node loại Workflow (migration dựng lại bảng), template/nhóm (~5–6 ngày).
- [x] FB-E [FB-E] Thẻ lưới không chồng chữ + `start.sh` mặc định production (feedback vòng 3): gốc lỗi `.dwp-fl-primary > .dwp-field:first-child {flex: 1 1 auto}` + `TruncatedText` nowrap → trường ngắn bị ép; sửa ở `design-system/ListView/list-view.css` (trường ngắn `flex:none`, trường `TruncatedText` `flex:1 1 0; min-width:0`), áp cho mọi thẻ ListView; test `test/design-system/card-header-css.test.ts`, e2e `e2e/card-geometry.spec.ts` (đo hình học + axe). `scripts/dev.mjs`/`start.sh`/`start.bat`/`package.json`: mặc định build-nếu-cũ + `vite preview`, `--dev` HMR, `--rebuild`; docs `13-performance.md` §5.2, `16-table-truncate.md`, STATUS.
- [x] FB-F [FB-F] Xem nội dung file untracked ở tab Thay đổi (feedback vòng 3): `GET …/git/diff?path&untracked=true` trả diff dạng file mới (`packages/host/src/git/untracked.ts`, `GitCli.diff`, field optional `untracked`/`size`), chặn đường dẫn thoát repo/symlink/ignored, giới hạn kích thước, nhị phân/rỗng/CRLF/symlink; web `DiffPanel` + i18n `repo.diff.untracked.*`; test host/modules/server/web + e2e mock và repo git thật; docs 04/16/20/21 + STATUS. **Xong 2026-12-05.**
