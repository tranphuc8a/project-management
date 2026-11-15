# Tasks: Project & Environment Management

**Input**: spec.md, plan.md, research.md, data-model.md, contracts/projects-api.md,
contracts/environment-api.md, contracts/terminal-profiles-api.md, quickstart.md (all in this
directory)

**Tests**: included — spec.md's success criteria (SC-002 through SC-007) are concrete
correctness claims (detection accuracy, precedence resolution, masking, cascade delete) that
quickstart.md's automated coverage section requires exercising directly.

## Phase 1: Setup

- [x] T001 Create new backend source directories: `backend/src/projects/detection/`,
      `backend/src/environments/`, `backend/src/terminal-profiles/`,
      `backend/tests/unit/fixtures/detection/` (no new npm dependency — plan.md Technical Context)
- [x] T002 [P] Create new frontend module directories: `frontend/src/modules/projects/`,
      `frontend/src/modules/environments/`, `frontend/src/modules/terminal-profiles/`,
      `frontend/src/modules/settings/`

**Checkpoint**: directory layout exists, no new dependencies to install.

## Phase 2: Foundational (blocking prerequisites for all user stories)

- [x] T003 Write `backend/src/config/migrations.ts`: `CREATE TABLE IF NOT EXISTS` for `projects`,
      `project_tags`, `environment_profiles`, `environment_variables`, `terminal_profiles` with
      every column, `CHECK`, `UNIQUE`, and `ON DELETE CASCADE`/`ON DELETE SET NULL` constraint
      exactly as specified in data-model.md (including `default_port` CHECK 1–65535, `kind` CHECK
      against the 5 named values, `scope` CHECK against `profile`/`project_default`, `shell` CHECK
      against the 10 named values); plus a guarded additive migration adding
      `app_configuration.default_terminal_profile_id INTEGER NULL REFERENCES
      terminal_profiles(id) ON DELETE SET NULL`, checked via `PRAGMA table_info(app_configuration)`
      so re-running is a no-op
- [x] T004 Wire the migrations runner into `backend/src/config/repository.ts` (or the server
      bootstrap) so it runs once against the shared `DatabaseSync` handle before any repository
      uses the database
- [x] T005 [P] Backend unit test in `backend/tests/unit/migrations.test.ts`: all 5 tables and the
      `app_configuration` column exist after migration; running migrations twice against the same
      database does not error

**Checkpoint**: full Phase 2 schema exists and migrates cleanly from a Phase 1 database. No
user-visible feature yet — user story phases build on this.

## Phase 3: User Story 1 - Manage a project's details reliably (P1) 🎯 MVP

**Goal**: full project CRUD with all fields from FR-001, enforced name uniqueness, cascade-safe
deletion with confirmation.

**Independent Test**: create a project with every field populated, restart both processes, confirm
every field reads back unchanged; edit one field and confirm only it changed; delete it and
confirm it is gone everywhere (spec.md US1).

- [x] T006 [US1] Implement `ProjectRepository` in `backend/src/projects/repository.ts`:
      create/get/list/update/delete, tag-set replace (`project_tags`), favorite toggle via update,
      `workingDirectoryMissing` computed via `fs.existsSync` at read time (never written by a
      client), unique-name violation surfaced as a typed error the route layer maps to `409`
- [x] T007 [US1] Implement project routes in `backend/src/projects/routes.ts`: `GET/POST
      /api/projects`, `GET/PUT/DELETE /api/projects/:id` per contracts/projects-api.md, `409` on
      duplicate name, `404` on missing id
- [x] T008 [US1] Wire project routes into `backend/src/server.ts`
- [x] T009 [P] [US1] Backend unit test in `backend/tests/unit/projects-repository.test.ts`:
      unique-name enforcement, `default_port` CHECK (1–65535) rejection, `workingDirectoryMissing`
      reflects real filesystem state
- [x] T010 [P] [US1] Backend integration test in `backend/tests/integration/projects.test.ts`:
      full `POST`/`GET`/`PUT`/`DELETE` round-trip, `409` on duplicate name, `404` on missing id
- [x] T011 [US1] Implement `ProjectListScreen` (grid/list toggle, search/filter/sort/group over the
      full in-memory list per FR-003, favorite indicator, Build/Run/Stop quick actions rendered
      disabled with an explanatory tooltip since the Execution Engine does not exist until Phase 3)
      in `frontend/src/modules/projects/ProjectListScreen.tsx`, replacing the Projects placeholder
- [x] T012 [US1] Implement `ProjectDetailScreen` (view/edit every field, delete with a
      design-system `Dialog` confirmation) in `frontend/src/modules/projects/ProjectDetailScreen.tsx`
- [x] T013 [P] [US1] Add `frontend/src/api/projects.ts` client functions (list/get/create/
      update/remove) per contracts/projects-api.md
- [x] T014 [US1] Wire `/projects` to `ProjectListScreen` and `/projects/:id` to
      `ProjectDetailScreen` in the frontend router (`frontend/src/App.tsx`), replacing only the
      Projects placeholder — the other 10 manifest destinations stay as Phase 1 placeholders
- [x] T015 [P] [US1] Frontend unit test in `frontend/tests/unit/project-list.test.tsx`:
      search/filter/sort/group logic over a fixture project list

**Checkpoint**: User Story 1 is independently testable and deliverable — reliable project CRUD.
Suggested MVP cut for this phase.

## Phase 4: User Story 2 - Import an existing project without retyping everything (P2)

**Goal**: directory-based import proposing type/language/framework/Git fields across 7
ecosystems, never silently overwriting existing data.

**Independent Test**: import one sample directory per ecosystem and confirm the right candidate
is proposed each time, confirm an ambiguous directory shows every match, and confirm nothing is
saved until the developer confirms (spec.md US2).

- [x] T016 [P] [US2] Implement `detectJavaMaven`/`detectJavaGradle` in
      `backend/src/projects/detection/java.ts` (`pom.xml` / `build.gradle`/`build.gradle.kts`
      presence; `org.springframework.boot` substring marker for Spring Boot)
- [x] T017 [P] [US2] Implement `detectDotnet` in `backend/src/projects/detection/dotnet.ts`
      (`.csproj`/`.sln` presence; `Microsoft.AspNetCore` marker vs. plain console app)
- [x] T018 [P] [US2] Implement `detectNode` in `backend/src/projects/detection/node.ts`
      (`package.json` via `JSON.parse`; lockfile → npm/pnpm/yarn; `react`/`vue`/`next` dependency →
      framework, most specific match wins — e.g. `next` implies React but reports `Next.js`)
- [x] T019 [P] [US2] Implement `detectPython` in `backend/src/projects/detection/python.ts`
      (`requirements.txt`/`pyproject.toml` presence; `uv.lock`/Poetry-section/pip markers;
      `fastapi`/`django` dependency markers)
- [x] T020 [P] [US2] Implement `detectGo` in `backend/src/projects/detection/go.ts` (`go.mod`
      presence)
- [x] T021 [P] [US2] Implement `detectRust` in `backend/src/projects/detection/rust.ts`
      (`Cargo.toml` presence)
- [x] T022 [P] [US2] Implement `detectDocker` in `backend/src/projects/detection/docker.ts`
      (`Dockerfile` / `docker-compose.yml`/`.yaml` presence)
- [x] T023 [US2] Implement `detectEcosystems(dir)` in `backend/src/projects/detection/index.ts`
      running all 7 detectors and collecting every non-null candidate; explicitly skips
      `node_modules/`, `.git/objects/`, `target/`, `dist/`, `build/`, `bin/`, `obj/` per
      research.md's scan-depth decision
- [x] T024 [US2] Implement `detectGit(dir)` in `backend/src/projects/detection/git.ts`: parse
      `.git/HEAD` (`ref: refs/heads/<branch>` or a raw SHA for detached HEAD) and `.git/config`
      (`[remote "origin"]` → `url`) with hand-written parsers — no `simple-git`, no shell-out
- [x] T025 [US2] Implement `POST /api/import/detect` and `POST /api/projects/:id/detect` in
      `backend/src/projects/routes.ts` per contracts/projects-api.md: validate the path exists, is
      a directory, and is readable (`400` with a clear message otherwise); perform no writes
- [x] T026 [P] [US2] Backend unit test in `backend/tests/unit/detection.test.ts`: one fixture
      directory per ecosystem under `backend/tests/unit/fixtures/detection/` asserting the exact
      expected candidate, plus a fixture containing both `pom.xml` and `package.json` returning
      both candidates (FR-007)
- [x] T027 [P] [US2] Backend unit test in `backend/tests/unit/detect-git.test.ts`: `detectGit`
      against a fixture `.git/HEAD` + `.git/config` (not a real repository) returns the expected
      branch/remote
- [x] T028 [P] [US2] Backend integration test in `backend/tests/integration/import.test.ts`:
      `POST /api/import/detect` against a nonexistent/unreadable path returns `400` with a clear
      message
- [x] T029 [US2] Implement `ImportProjectDialog` (directory-path text input — no native folder
      picker, per research.md's browser-architecture constraint; candidate selection when more
      than one ecosystem matches; review/edit before confirming; calls detect then `POST
      /api/projects`) in `frontend/src/modules/projects/ImportProjectDialog.tsx`
- [x] T030 [US2] Add a "Re-detect" action to `ProjectDetailScreen` calling `POST
      /api/projects/:id/detect` and presenting proposed changes for the developer to accept/edit
      before applying them via `PUT` (FR-009)
- [x] T031 [P] [US2] Add `detect()`/`reDetect()` functions to `frontend/src/api/projects.ts`

**Checkpoint**: User Story 2 is independently testable — import proposes correct, confirmable
field values across all 7 ecosystems. Depends on US1's `POST /api/projects` and
`ProjectDetailScreen`.

## Phase 5: User Story 3 - Configure environments with variables that resolve correctly (P3)

**Goal**: environment profiles with variables, correct 4-tier precedence resolution, secret
masking, `.env` import/export with conflict resolution.

**Independent Test**: define a project default, a profile override of the same key, and an
explicit override; confirm the displayed effective value and its source match the precedence
order at every level (spec.md US3).

- [x] T032 [US3] Implement `EnvironmentRepository` in `backend/src/environments/repository.ts`:
      profile CRUD (`UNIQUE(project_id, name)`), variable bulk-replace per `scope`
      (`profile`/`project_default`) enforcing that exactly one of `profile_id`/`project_id` is set
      matching `scope` and `UNIQUE(scope, profile_id, project_id, key)`, active-profile pointer
      update, and reporting `wasActive: true` when a deleted profile was the project's active one
- [x] T033 [US3] Implement the `.env` parser/serializer in `backend/src/environments/dotenv.ts`:
      parse splits on newlines, skips blank/`#`-comment lines, splits each line on the first `=`,
      trims surrounding quotes; serialize writes `KEY=value` lines, quoting a value containing
      whitespace or `#`
- [x] T034 [US3] Implement `resolve(projectId, overrides?)` in `backend/src/environments/resolve.ts`
      per data-model.md precedence (`process.env` < project defaults < active profile < overrides),
      returning the effective list with each key's source and a `missingRequired` list
- [x] T035 [US3] Implement environment routes in `backend/src/environments/routes.ts`: profile
      CRUD, set-active, variables `GET` (masked by default, `?reveal=true` unmasks) / `PUT`
      (bulk replace), project-defaults `GET`/`PUT`, `variables/import` (conflict preview only, no
      write), `variables/export` (`.env` text, unmasked), `resolve` (`GET` with `overrides` query)
      — per contracts/environment-api.md
- [x] T036 [US3] Wire environment routes into `backend/src/server.ts`
- [x] T037 [P] [US3] Backend unit test in `backend/tests/unit/dotenv.test.ts`: parser/serializer
      round-trip including quoted values and comments
- [x] T038 [P] [US3] Backend unit test in `backend/tests/unit/environment-resolve.test.ts`:
      precedence order (system < project default < profile < override) and `missingRequired`
      detection
- [x] T039 [P] [US3] Backend integration test in `backend/tests/integration/environments.test.ts`:
      profile/variable CRUD, secret masking on default `GET` vs. `reveal=true` vs. export,
      deleting the active profile returns `wasActive: true` and clears the project's pointer,
      switching the active profile 5 times leaves every profile's variables unchanged (SC-004)
- [x] T040 [US3] Implement `EnvironmentEditor` (profile list with create/rename/delete,
      per-profile variable table with required/secret toggles, a resolve preview showing each
      key's effective value and source, `.env` import conflict-resolution UI, `.env` export
      download) in `frontend/src/modules/environments/EnvironmentEditor.tsx`, replacing the
      Environments placeholder
- [x] T041 [P] [US3] Add `frontend/src/api/environments.ts` client functions per
      contracts/environment-api.md
- [x] T042 [P] [US3] Frontend unit test in `frontend/tests/unit/environment-editor.test.tsx`:
      effective-variable-with-source rendering and `.env` import conflict-resolution state logic

**Checkpoint**: User Story 3 is independently testable — environment resolution and masking work
correctly. Depends on Foundational and US1's project existing; independent of US2.

## Phase 6: User Story 4 - Define reusable terminal profiles (P4)

**Goal**: terminal profile CRUD as pure configuration, with a non-blocking "shell not found on
this machine" flag.

**Independent Test**: create one profile naming an installed shell and one naming a shell that
isn't installed; confirm both save successfully and only the second is flagged (spec.md US4).

- [x] T043 [US4] Extend `ShellDetector` in `backend/src/host/types.ts` with
      `isShellAvailable(shell: TerminalShellId): boolean`
- [x] T044 [P] [US4] Implement `isShellAvailable` for Windows in
      `backend/src/host/windows/index.ts`: map each of the 10 shell ids to its expected
      executable (`powershell.exe`, `pwsh.exe`, `cmd.exe`, `wsl.exe`, `docker.exe`, `ssh.exe`,
      with `git-bash`/`zsh`/`fish` checked via common install-path heuristics, documented inline
      since they aren't native to Windows) and check `PATH`
- [x] T045 [P] [US4] Implement `isShellAvailable` for Linux in `backend/src/host/linux/index.ts`:
      `linux-bash`/`zsh`/`fish`/`docker-exec`/`ssh-remote` via `PATH` lookup;
      `windows-cmd`/`powershell`/`powershell7`/`wsl-ubuntu` always report unavailable on Linux
- [x] T046 [US4] Implement `TerminalProfileRepository` in
      `backend/src/terminal-profiles/repository.ts`: CRUD, `UNIQUE(name)`, `CHECK` against the 10
      allowed `shell` values, `arguments`/`envVars` (de)serialized to/from JSON text at the
      repository boundary
- [x] T047 [US4] Implement terminal profile routes in `backend/src/terminal-profiles/routes.ts`
      per contracts/terminal-profiles-api.md, computing `shellAvailable` via the host abstraction
      on every read (never stored)
- [x] T048 [US4] Wire terminal profile routes into `backend/src/server.ts`
- [x] T049 [P] [US4] Backend unit test in
      `backend/tests/unit/terminal-profiles-repository.test.ts`: rejects an unrecognized `shell`
      value, enforces `UNIQUE(name)`, round-trips `arguments`/`envVars` JSON (de)serialization
- [x] T050 [P] [US4] Backend integration test in
      `backend/tests/integration/terminal-profiles.test.ts`: CRUD round-trip, `shellAvailable`
      reflects a stubbed host for both an available and unavailable shell, cascade delete when an
      associated project is removed
- [x] T051 [US4] Implement `TerminalProfileEditor` (list with create/edit/delete, shell dropdown
      over the 10 named values, unavailable-shell warning badge, font/theme fields reusing
      design-system primitives) in
      `frontend/src/modules/terminal-profiles/TerminalProfileEditor.tsx`
- [x] T052 [P] [US4] Add `frontend/src/api/terminalProfiles.ts` client functions

**Checkpoint**: User Story 4 is independently testable — terminal profiles are configurable and
correctly flag unavailable shells. Depends on Foundational only; independent of US2/US3.

## Phase 7: User Story 5 - Adjust application settings (P5)

**Goal**: a real Settings screen, extending Phase 1's persisted configuration with a default
terminal profile selection.

**Independent Test**: change the default terminal profile setting, restart the application, and
confirm it is still selected (spec.md US5).

- [x] T053 [US5] Extend `GET`/`PUT /api/config` in `backend/src/api/config.ts` to read/write
      `defaultTerminalProfileId` (the column added in Foundational T003), alongside Phase 1's
      `sidebarCollapsed`/`bottomPanelSize`
- [x] T054 [US5] Implement `SettingsScreen` (basic application-level preferences, including a
      default-terminal-profile dropdown sourced from `GET /api/terminal-profiles`) in
      `frontend/src/modules/settings/SettingsScreen.tsx`, replacing the Settings placeholder
- [x] T055 [P] [US5] Backend integration test (extending
      `backend/tests/integration/config.test.ts`): `PUT /api/config` persists
      `defaultTerminalProfileId`; deleting that terminal profile clears it to `null`
      (`ON DELETE SET NULL`)
- [x] T056 [P] [US5] Frontend unit test in `frontend/tests/unit/settings-screen.test.tsx`:
      `SettingsScreen` renders the persisted `defaultTerminalProfileId` as the selected dropdown
      value

**Checkpoint**: User Story 5 is independently testable — Settings is a real, persisted screen.
Depends on Foundational and on US4's terminal profiles existing for the dropdown to be meaningful.

## Phase 8: Polish & Cross-Cutting Concerns

- [x] T057 [P] Playwright scenario in `frontend/tests/e2e/import-and-manage.spec.ts`: import a
      fixture project, confirm its detected fields, create an environment profile with a
      variable, and see it reflected in the resolve preview
- [x] T058 [P] Update `backend/README.md` and `frontend/README.md` with a Phase 2 module overview
- [x] T059 Execute quickstart.md validation scenarios 1–11 on Windows (and Linux if available);
      record results and any platform-specific limitation per the constitution's Definition of Done
- [x] T060 [P] Visual-consistency pass confirming `ProjectListScreen`, `ProjectDetailScreen`,
      `ImportProjectDialog`, `EnvironmentEditor`, `TerminalProfileEditor`, and `SettingsScreen` all
      reuse Phase 1's design-system primitives with no one-off styling (Constitution VII)

## Dependencies & Execution Order

- **Setup (Phase 1)**: no dependencies; T001/T002 run in parallel.
- **Foundational (Phase 2)**: depends on Setup; blocks every user story. T003 → T004 → T005
  (sequential — each depends on the previous existing).
- **User Story 1 (Phase 3)**: depends only on Foundational. This is the MVP: reliable project
  CRUD.
- **User Story 2 (Phase 4)**: depends on Foundational **and** US1 (`POST /api/projects`,
  `ProjectDetailScreen`). The 7 detector tasks (T016–T022) are mutually parallel.
- **User Story 3 (Phase 5)**: depends on Foundational and on a project existing (US1); independent
  of US2.
- **User Story 4 (Phase 6)**: depends on Foundational only; independent of US2/US3. Its frontend
  editor's optional "associated project" field benefits from US1's project list existing but does
  not block on it (the association is just an optional id).
- **User Story 5 (Phase 7)**: depends on Foundational (the migration) and on US4 (terminal
  profiles must exist for the Settings dropdown to be meaningful).
- **Polish (Phase 8)**: depends on all user story phases being complete.

## Parallel Execution Examples

- Within Foundational: T005 (test) can be written alongside T003/T004 but only passes once they
  land — treat as sequential in practice.
- Within US1: T009, T010, T013, T015 run in parallel once their respective implementation tasks
  (T006–T008, T011, T012, T014) exist.
- Within US2: T016–T022 (all 7 ecosystem detectors) run fully in parallel — independent files, no
  shared state; T026–T028 (tests) run in parallel once T023–T025 exist.
- Within US3: T037, T038 can be written in parallel with T032/T034 (different files); T039 depends
  on T035 existing.
- Within US4: T044 and T045 run in parallel; T049 and T050 run in parallel once T046–T048 exist.
- Within Polish: T057, T058, T060 run in parallel; T059 is a manual pass best done last.

## Implementation Strategy

**MVP first**: complete Setup → Foundational → Phase 3 (User Story 1) and stop there to validate
reliable project CRUD before investing in import/detection, environment resolution, terminal
profiles, or settings.

**Incremental delivery**: ship US1 → US2 → US3 and US4 (parallelizable with each other) → US5 →
Polish. Each checkpoint is an independently demonstrable increment, culminating in all of spec.md's
success criteria (SC-001 through SC-007) being met by the end of Phase 7.
