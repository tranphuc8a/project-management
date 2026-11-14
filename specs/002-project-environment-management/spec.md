# Feature Specification: Project & Environment Management

**Feature Branch**: `002-project-environment-management`

**Created**: 2026-11-15

**Status**: Draft

**Input**: User description: "Scope this spec to Phase 2 (Project & Environment Management) per
prompt.md section 8 Phase 2 and the relevant parts of MODULE 01 (Project Management), MODULE 07
(Environment Management), MODULE 10 (Terminal Profiles), and a basic Application Settings screen
(not the full MODULE 09 profile/workspace UI — workspaces don't exist until Phase 5). Deliver: full
Project CRUD (all fields from MODULE 01); project import from a local directory with
non-destructive auto-detection of project type/stack across Java(Maven/Gradle/Spring Boot), .NET,
JS/TS(npm/pnpm/yarn/React/Vue/Next.js), Python(pip/uv/Poetry/FastAPI/Django), Go, Rust,
Docker/Compose, plus git repo/branch detection; Environment profiles
(Development/Testing/Staging/Production/Custom) with variables, .env import/export, defined
precedence, secret masking, missing-variable detection; Terminal profiles as pure configuration
entities, explicitly separate from terminal sessions which don't exist until Phase 3; and a real
Settings screen. Acceptance criteria must match prompt.md's Phase 2 acceptance criteria. Do not
include execution/action engine, terminal sessions, process management, port management, git
operations beyond branch/remote detection, workspaces, or workflows."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Manage a project's details reliably (Priority: P1)

A developer creates a project record describing one of their local codebases — name,
description, repository path, remote URL, default branch, type/language/framework, working
directory, default port, default environment, default build/run commands, tags, and an icon —
and can find, review, edit, or remove it later with confidence nothing was lost or corrupted.

**Why this priority**: every other capability in this phase (environment profiles, terminal
profiles) and every later phase (execution, processes, workspaces) attaches to a project record;
without reliable CRUD none of it has anywhere to live.

**Independent Test**: create a project with every field populated, close and reopen the
application, and confirm every field reads back exactly as entered; edit one field and confirm
only that field changed; delete the project and confirm it no longer appears anywhere.

**Acceptance Scenarios**:

1. **Given** no projects exist yet, **When** the developer creates one with a name and the rest of
   the fields left at defaults, **Then** it appears in the project list immediately with sensible
   defaults shown for the fields they skipped.
2. **Given** an existing project, **When** the developer edits its default port, **Then** every
   other field (name, tags, git info, etc.) is unchanged.
3. **Given** an existing project with environment and terminal profiles attached, **When** the
   developer deletes the project, **Then** they are asked to confirm, and afterward neither the
   project nor its profiles appear anywhere in the application.
4. **Given** the developer tries to create a second project with a name identical to an existing
   one, **When** they submit it, **Then** they are shown the conflict and asked to choose a
   different name rather than silently getting two projects with the same name.

---

### User Story 2 - Import an existing project without retyping everything (Priority: P2)

A developer points the application at a local directory containing a codebase they already have
on disk, and the application proposes the project's type, language, framework, and Git
branch/remote based on what it finds there — which the developer reviews and confirms rather than
having to determine and type in by hand.

**Why this priority**: most of a developer's projects already exist on disk; forcing manual entry
of information the filesystem already reveals is exactly the "generic CRUD" friction this product
is meant to avoid. It is still secondary to US1 because import produces the same Project record
US1 already knows how to manage.

**Independent Test**: point the import flow at a handful of real local projects — one per
supported ecosystem (Java/Maven, .NET, a JS/TS front end, Python, Go, Rust, a Dockerized service)
— and confirm each one's type/language/framework and Git info is correctly proposed and nothing is
saved until the developer confirms it.

**Acceptance Scenarios**:

1. **Given** a directory containing a recognizable project (e.g., a `package.json` with a React
   dependency), **When** the developer imports it, **Then** the proposed type/language/framework
   match that ecosystem and the developer can accept or edit any proposed field before it is saved.
2. **Given** a directory with a `.git` folder, **When** the developer imports it, **Then** the
   current branch and configured remote URL are proposed as the project's Git fields.
3. **Given** a directory that matches signals for more than one ecosystem (e.g., both a `pom.xml`
   and a `package.json`), **When** the developer imports it, **Then** they are shown every matching
   candidate to choose from, rather than the system silently picking one.
4. **Given** a directory that matches no known ecosystem, **When** the developer imports it,
   **Then** it is still imported, with type/language left as "Unknown" rather than the import
   being blocked.
5. **Given** an existing, already-configured project, **When** the developer re-runs import against
   its directory, **Then** nothing already stored is overwritten until the developer explicitly
   reviews and confirms each proposed change.

---

### User Story 3 - Configure environments with variables that resolve correctly (Priority: P3)

A developer defines one or more environment profiles for a project (e.g., Development,
Production, or a custom one), fills in variables for each, and can see exactly which value will
actually be used once system defaults, project defaults, the active profile, and any override are
all taken into account — with secrets kept masked and missing required variables flagged before
they cause a problem.

**Why this priority**: environment configuration is a prerequisite for the Execution Engine
(Phase 3) to run anything correctly; getting precedence and masking right now avoids a much more
dangerous retrofit once real processes are consuming these variables.

**Independent Test**: define a project default, then a profile variable with the same key but a
different value, then an override with that same key again; confirm the displayed effective value
is the override's, and confirm removing the override reveals the profile's value, then the
project's, in the correct order.

**Acceptance Scenarios**:

1. **Given** a project with a default variable and an active profile defining the same key
   differently, **When** the developer views the effective configuration, **Then** the profile's
   value is shown as the one that will be used, with the project default visible as overridden
   rather than hidden entirely.
2. **Given** a profile is missing a variable the project has marked required, **When** the
   developer views that profile, **Then** it is clearly flagged as missing that variable.
3. **Given** a variable is marked secret, **When** the developer views the profile or exports it,
   **Then** its value is masked by default and only shown in plaintext after an explicit reveal
   action.
4. **Given** a `.env` file whose variables partly overlap with ones already in a profile, **When**
   the developer imports it, **Then** they are shown the conflicts and choose how to resolve each
   one rather than the import silently discarding either side.
5. **Given** two profiles exist on a project, **When** the developer switches which one is active
   and then switches back, **Then** every variable in both profiles reads exactly as it did before
   the switch.

---

### User Story 4 - Define reusable terminal profiles (Priority: P4)

A developer defines a named terminal profile — target shell, executable, arguments, working
directory, environment variables, startup command, font, and theme, optionally tied to a specific
project — that is stored and ready to be used once real terminal sessions exist (Phase 3).

**Why this priority**: terminal profiles are pure configuration with no running behavior yet in
this phase, so they carry the least user-facing urgency of the four stories, but having the
configuration model in place now means Phase 3 attaches real sessions to existing, already-tested
profiles instead of inventing the data model under time pressure.

**Independent Test**: create a terminal profile naming a shell that is not installed on the
current machine and confirm it is flagged; create one naming a shell that is installed and confirm
no such warning appears. In both cases, confirm the profile is still saved either way (an
unavailable shell is a warning, not a block) and nothing executes.

**Acceptance Scenarios**:

1. **Given** no terminal profiles exist, **When** the developer creates one targeting PowerShell
   with a custom font and theme, **Then** it is saved and appears in the terminal profile list with
   those settings intact.
2. **Given** a terminal profile names a shell not found on the current machine, **When** the
   developer views the profile list, **Then** that profile is visibly flagged as potentially
   unavailable here, without blocking its creation or use elsewhere.
3. **Given** a terminal profile is associated with a specific project, **When** that project is
   deleted, **Then** the terminal profile is deleted with it (per US1 Scenario 3); a terminal
   profile with no project association is unaffected by any project's deletion.

---

### User Story 5 - Adjust application settings (Priority: P5)

A developer opens the Settings destination (a placeholder since Phase 1) and finds a real screen
where they can view and change basic application-level preferences, which persist across restarts
the same way Phase 1's shell preferences already do.

**Why this priority**: lowest priority because it is the smallest, most self-contained piece of
this phase and depends on nothing else in it; it mainly exists to retire the last Phase 1
placeholder that this phase has a natural reason to replace.

**Independent Test**: change a setting, restart the application, and confirm the changed value is
still in effect.

**Acceptance Scenarios**:

1. **Given** the developer opens Settings for the first time, **When** the screen loads, **Then**
   it shows real, editable application-level preferences rather than the Phase 1 "not yet
   implemented" placeholder.
2. **Given** the developer changes a setting, **When** they restart the application, **Then** the
   changed value is still in effect.

---

### Edge Cases

- What happens when a project's working directory can no longer be found on disk (moved, renamed,
  or deleted outside the app)? → The project is visibly flagged in the project list rather than
  the application silently behaving as though the directory is fine.
- What happens when an imported directory matches signals for more than one ecosystem? → Every
  matching candidate is shown for the developer to choose from (US2 Scenario 3), never a silent
  guess.
- What happens when a `.env` import's variables overlap with variables already in the target
  profile? → The conflicts are surfaced for the developer to resolve per variable (US3 Scenario
  4), never silently resolved in either direction.
- What happens when a terminal profile names a shell not installed on this machine? → It is
  flagged, not blocked (US4 Scenario 2) — the profile may still be valid on another machine or once
  the shell is installed later.
- What happens when the developer tries to delete an environment profile or terminal profile that
  is currently the active/default one for its project? → They are asked to confirm and, if
  deleting the active environment profile, the project is left with no active profile (effective
  configuration falls back to project defaults) rather than the deletion being silently blocked or
  another profile being silently activated in its place.
- What happens when detection is run against a directory with no read access? → The import flow
  reports that it could not read the directory rather than proceeding as if it were empty.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST allow creating, viewing, editing, and deleting a project with the
  following fields: name, description, repository path, Git remote URL, default branch, project
  type, programming language, framework, working directory, default port, default environment,
  default build command, default run command, tags, and an icon.
- **FR-002**: System MUST require a project name and MUST reject creating a second project with a
  name identical to an existing one.
- **FR-003**: System MUST let the developer search, filter, sort, and group the project list by
  name, type, language, framework, and tags.
- **FR-004**: System MUST let the developer favorite/pin a project, and MUST visually distinguish
  and allow surfacing favorited/pinned projects ahead of others.
- **FR-005**: System MUST let the developer import a project by selecting a local directory, after
  which the system proposes field values from what it finds there rather than requiring the
  developer to type them from scratch.
- **FR-006**: System MUST detect, from filesystem contents alone, at least: Java (Maven `pom.xml`,
  Gradle `build.gradle`/`build.gradle.kts`, Spring Boot dependency markers), .NET (`.csproj`/
  `.sln`), JavaScript/TypeScript (`package.json` plus an npm/pnpm/yarn lockfile, and React/Vue/
  Next.js dependency markers), Python (`requirements.txt`/`pyproject.toml`, pip/uv/Poetry markers,
  FastAPI/Django dependency markers), Go (`go.mod`), Rust (`Cargo.toml`), and Docker/Docker Compose
  (`Dockerfile`/`docker-compose.yml`).
- **FR-007**: System MUST present every matching ecosystem as a separate candidate when an imported
  directory's contents match more than one, rather than silently selecting one.
- **FR-008**: System MUST detect the current Git branch and configured remote URL from a `.git`
  directory present in the imported path and propose them as the project's Git fields.
- **FR-009**: System MUST NOT persist any auto-detected or re-imported value until the developer
  has reviewed and confirmed it; detection MUST NOT silently overwrite a project's existing stored
  configuration.
- **FR-010**: System MUST allow creating, editing, and deleting environment profiles per project,
  supporting the built-in names Development, Testing, Staging, and Production as well as
  arbitrarily named custom profiles.
- **FR-011**: System MUST resolve and display an effective set of environment variables for a
  project following this precedence, lowest to highest: system environment, project defaults,
  active environment profile, explicit override — and MUST show which source produced each
  effective value, not only the final value.
- **FR-012**: System MUST flag, before use, any environment profile that is missing a variable the
  project has declared as required.
- **FR-013**: System MUST mask the value of any variable marked secret everywhere it is displayed
  or exported by default, requiring an explicit reveal action to view it in plaintext.
- **FR-014**: System MUST support importing variables from a `.env` file into a profile and
  exporting a profile's variables to a `.env` file, and MUST surface any key that exists in both
  the import and the target profile as a conflict for the developer to resolve rather than
  silently keeping or discarding either side.
- **FR-015**: System MUST NOT alter or delete any environment profile's stored variables as a
  side effect of switching which profile is active for a project.
- **FR-016**: System MUST allow creating, editing, and deleting terminal profiles with: name,
  target shell, executable, arguments, working directory, environment variables, startup command,
  font, theme, and an optional associated project. Terminal profiles are configuration only; this
  phase does not open or run a terminal session from one.
- **FR-017**: System MUST let the developer choose a terminal profile's target shell from the set
  named in the product scope (Windows CMD, PowerShell, PowerShell 7, Git Bash, WSL Ubuntu, Linux
  Bash, Zsh, Fish, Docker Exec, SSH remote shell), and MUST flag — without blocking — a profile
  whose target shell is not found on the current machine.
- **FR-018**: System MUST provide a Settings screen, replacing the Phase 1 placeholder, where the
  developer can view and change basic application-level preferences that persist across restarts.
- **FR-019**: System MUST ask for confirmation before deleting a project, and MUST delete that
  project's own environment profiles and terminal profiles as part of the same operation, leaving
  no orphaned records.
- **FR-020**: System MUST visibly flag, in the project list, any project whose working directory
  cannot currently be found on disk.

### Key Entities *(include if feature involves data)*

- **Project**: the central record from US1; owns zero or more Environment Profiles and Terminal
  Profiles; carries the fields listed in FR-001 plus favorite/pin state and a working-directory
  health flag (FR-020).
- **Environment Profile**: belongs to exactly one project; has a name/kind (built-in or custom) and
  an ordered set of Environment Variables; exactly zero or one profile per project may be "active"
  at a time.
- **Environment Variable**: a key/value pair within a profile, carrying a "required" flag (used for
  FR-012) and a "secret" flag (used for FR-013 masking).
- **Detection Candidate**: a transient, non-persisted suggestion produced during import — proposed
  type/language/framework and proposed Git branch/remote, with which ecosystem produced it — that
  only becomes part of a Project once the developer confirms it (FR-009).
- **Terminal Profile**: a reusable terminal configuration (FR-016/FR-017); optionally associated
  with one project; independent of any project if unassociated.
- **Application Settings**: extends the Phase 1 persisted shell configuration with the additional
  basic preference fields exposed by the Settings screen (FR-018).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A developer can create a fully-specified project and see it appear correctly in the
  project list without leaving the creation flow or losing any entered field.
- **SC-002**: Importing one representative sample project per supported ecosystem (Java, .NET,
  JS/TS, Python, Go, Rust, Docker) correctly proposes that ecosystem's type/language/framework in
  100% of the 7 samples.
- **SC-003**: A project's effective environment variables are resolved and displayed correctly
  across all four precedence levels in 100% of manual verification cases.
- **SC-004**: Switching a project's active environment profile back and forth 5 times leaves every
  profile's stored variables unchanged in 100% of verification runs.
- **SC-005**: A variable marked secret is never shown in plaintext anywhere in the UI or in an
  exported file without an explicit reveal/opt-in action, verified across every display and export
  surface this phase adds.
- **SC-006**: Deleting a project removes 100% of its environment profiles and terminal profiles,
  confirmed by direct inspection of persisted data, with zero orphaned records.
- **SC-007**: A project whose working directory is missing is visibly flagged within one
  application load, with zero silent failures across verification runs.

## Assumptions

- Detection is read-only inspection of common manifest/marker files (e.g., `package.json`,
  `pom.xml`, `go.mod`) and never executes a build tool, package manager, or any project command
  during detection itself (Constitution V — command execution is out of scope until the Phase 3
  Execution Engine).
- The multi-candidate confirmation flow for an ambiguous directory (FR-007) is a single selection
  step, not a multi-stage wizard.
- Project search/filter/sort/group (FR-003) covers the fields named there; saved or custom filter
  views are out of scope for this phase.
- A terminal profile's "shell not found" flag (FR-017) is based on checking common install
  locations/PATH for the named shell; this phase does not launch a shell to verify it actually
  works, only that something matching its name appears to be present.
- The Settings screen in this phase (FR-018) covers only the basic application-level preferences
  that exist by this phase; it is not the full multi-profile "UI & Application Profiles" system
  (favorite projects, dashboard layout, workspace selection), which depends on Workspaces
  (Phase 5) and is out of scope here.
- Project icons are chosen from a small built-in icon set in this phase; custom image upload is
  out of scope.
- "Required" and "secret" are per-variable flags the developer sets explicitly when defining a
  variable; this phase does not attempt to infer either automatically (e.g., by guessing a key
  named `*_SECRET` is sensitive).
