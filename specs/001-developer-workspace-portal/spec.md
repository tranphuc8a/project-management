# Feature Specification: Developer Workspace Portal

**Feature Branch**: Not created (the current workspace is not a Git repository)

**Created**: 2026-11-25

**Status**: Draft

**Input**: User request to read the project prompt and documentation, use Specify, and implement the full product; the user selected full-product scope and confirmed Ubuntu as the current development environment.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Import and run a project (Priority: P1)

A developer imports a local project, reviews detected build and run suggestions, and starts the project without overwriting existing project configuration or changing files on disk.

**Why this priority**: This is the shortest path to the product's central value: organizing a project and operating it from one place.

**Independent Test**: Import a supported local project, accept a suggested action, run it, observe its status and output, then stop it.

**Acceptance Scenarios**:

1. **Given** a supported project directory that has not been imported, **When** the user asks the portal to detect it, **Then** the portal presents suggested project details and actions without saving or changing files.
2. **Given** the user has reviewed those suggestions, **When** they import the project and accept selected actions, **Then** the project and only the accepted actions are added, and any pre-existing configuration remains unchanged.
3. **Given** an imported project with a runnable action, **When** the user starts and then stops it, **Then** the portal shows each resulting state and its output, and deleting the project record never deletes the project directory.
4. **Given** several imported projects, **When** the user searches, filters, sorts, groups, favorites, or pins them, **Then** the listing reflects the chosen organization without changing project files.

### User Story 2 - Configure and track command executions (Priority: P1)

A developer configures build, test, run, or custom actions, executes them concurrently or in sequence, and can understand, cancel, or rerun each attempt.

**Why this priority**: Reliable execution tracking is essential to the build-run-debug loop and supports workspaces and workflows.

**Independent Test**: Run two actions with distinct standard output and error, verify their exit results and histories, then cancel a long-running action and rerun a completed one.

**Acceptance Scenarios**:

1. **Given** configured actions, **When** the user starts concurrent and sequential work, **Then** the portal respects the requested ordering and concurrency limit while keeping each action's output and result distinct.
2. **Given** an execution in progress, **When** the user cancels it or its timeout is reached, **Then** the execution reaches the matching terminal state and its managed child processes are stopped.
3. **Given** a completed or failed execution, **When** the user opens its history or selects rerun, **Then** the original result remains available and the new attempt is tracked separately.

### User Story 3 - Work in an interactive terminal (Priority: P1)

A developer opens a real shell in a chosen project directory, interacts with it, resizes or splits the view, and returns to a session after refreshing the browser when the session remains available.

**Why this priority**: Developers need an interactive terminal, not only a viewer for captured command output.

**Independent Test**: Open a shell, run an interactive program or REPL, send input and Ctrl+C, resize the terminal, and refresh the browser to verify reconnection behavior.

**Acceptance Scenarios**:

1. **Given** an available terminal profile, **When** the user opens a terminal, **Then** shell input, output, control keys, and resizing work interactively in the selected working directory.
2. **Given** multiple open terminal sessions, **When** the user names, switches, or splits sessions, **Then** each session retains its own working directory and identity.
3. **Given** a browser refresh while a terminal session is still available, **When** the portal reconnects, **Then** it restores the session view and indicates when a session cannot be recovered.
4. **Given** ANSI-formatted output containing Vietnamese text, **When** the user searches, pauses, copies, or downloads it, **Then** the displayed and exported text remains readable and the viewer remains responsive.

### User Story 4 - Safely manage processes and ports (Priority: P2)

A developer sees processes and listening ports associated with projects, detects conflicts before starting work, and can stop managed processes without accidentally terminating unrelated applications.

**Why this priority**: Process and port visibility prevents common multi-project failures and is a core safety boundary.

**Independent Test**: Start a managed process that listens on a known port, confirm it appears in process and port views, create a conflict, and verify that an unmanaged process cannot be stopped without explicit acknowledgement.

**Acceptance Scenarios**:

1. **Given** managed processes and active ports, **When** the user opens the relevant views, **Then** the portal shows available identity, ownership, runtime, and project associations.
2. **Given** a requested port is already in use, **When** the user starts the associated action, **Then** the portal warns before execution and offers an available alternative.
3. **Given** a process is not managed by the portal, **When** the user requests a stop or kill, **Then** the portal requires explicit acknowledgement before acting.

### User Story 5 - Manage repositories and environment profiles safely (Priority: P2)

A developer reviews repository changes and environment settings, performs Git operations with clear consequences, and can inspect resolved configuration without exposing secrets.

**Why this priority**: Git and environment mistakes can cause irreversible work loss or disclose credentials.

**Independent Test**: Use a temporary repository with uncommitted changes and two environment profiles; verify safe Git confirmations, profile resolution, and secret masking.

**Acceptance Scenarios**:

1. **Given** a repository with uncommitted changes, **When** the user requests a destructive Git operation, **Then** the portal describes the affected work and requires confirmation; no changes are discarded silently.
2. **Given** inherited, project, workspace, file, and action environment values, **When** the user previews or runs an action, **Then** the resolved values follow the documented precedence and the execution uses a stable snapshot.
3. **Given** an environment variable marked secret, **When** the user views execution details, history, logs, or a default export, **Then** its value is masked or omitted unless the user explicitly opts in where supported.
4. **Given** a repository with branches, remotes, and file changes, **When** the user inspects or performs supported Git operations, **Then** the resulting repository state is visible and destructive operations remain confirmed.

### User Story 6 - Orchestrate related projects (Priority: P2)

A developer groups projects into a workspace or workflow, starts dependent services in a safe order, observes partial failures, and stops services in reverse dependency order.

**Why this priority**: Multi-service development is a primary use case and removes repetitive manual startup steps.

**Independent Test**: Create a workspace with dependent and independent services, start it, force one dependency to fail, inspect the resulting states, and stop the services.

**Acceptance Scenarios**:

1. **Given** a workspace dependency graph, **When** the user starts all services, **Then** dependencies start before dependents and independent services may start together.
2. **Given** one service fails during workspace startup, **When** other services are already running, **Then** the portal preserves their visible state, marks blocked dependents, and does not roll back silently.
3. **Given** a workflow containing action and user-configured local script steps, **When** the user runs it, **Then** dependencies, conditions, parallel steps, retry, timeout, failure handling, cancellation, and output passing follow the saved workflow definition.

### User Story 7 - Observe, edit, and back up work (Priority: P3)

A developer reviews system and project status, receives actionable notifications, edits allowed project files with recovery support, and exports or restores portal configuration.

**Why this priority**: Monitoring and recovery improve day-to-day reliability after the primary project and execution flows work.

**Independent Test**: Trigger a failed action and a port conflict, inspect notifications and dashboard status, edit a permitted text file, then export and restore a configuration snapshot.

**Acceptance Scenarios**:

1. **Given** recent executions, processes, ports, and resource samples, **When** the user opens the dashboard, **Then** visible summaries correspond to the current or explicitly identified last-known state.
2. **Given** a supported text file in an allowed project directory, **When** the user edits and saves it, **Then** a recoverable prior copy exists and paths outside allowed roots are rejected.
3. **Given** an exportable project, workspace, action, environment, terminal profile, workflow, or application profile, **When** the user exports and imports it, **Then** the portal validates the data and reports conflicts without silently overwriting existing configuration.
4. **Given** a valid backup, **When** the user confirms a restore, **Then** the portal restores the snapshot without silently merging conflicting records and preserves the existing state if restoration fails.
5. **Given** application and terminal profiles including a profile that refers to an unavailable shell, **When** the user switches profiles, **Then** available settings are applied and unavailable tools are identified without silent substitution.
6. **Given** a screen whose data is loading, empty, unavailable, offline, or in error, **When** the user opens or refreshes it, **Then** the portal communicates the state and a recovery action where one is possible.
7. **Given** browser notification permission is denied or unavailable, **When** a portal event occurs, **Then** the in-app notification remains available and the portal does not claim that a desktop notification was delivered.

### Edge Cases

- A project path is missing, unreadable, a file rather than a directory, or already registered.
- Detection finds no known stack, finds conflicting manifests, or finds actions that could be destructive.
- Two requests attempt to start the same action at once, or the concurrency limit is already reached.
- An action exits before readiness, never opens its declared port, times out, or spawns child processes.
- Output arrives rapidly, contains ANSI control sequences or Vietnamese text, or exceeds the configured retained history.
- The backend restarts while processes or terminal sessions are active; process identity cannot be verified.
- A port is occupied by a process outside portal management or becomes occupied after the preflight check.
- Git reports conflicts, an operation is interrupted, or the working tree is dirty before a destructive operation.
- An environment profile has a missing required value, an inheritance cycle, or a secret that must not appear in logs or exports.
- A workspace dependency fails while independent services continue successfully.
- A workflow condition or script step fails, is cancelled, or exceeds its timeout.
- Browser notifications are denied, backup data is invalid or incompatible, or disk space is insufficient to save a backup.

### Acceptance Coverage

| Requirements | Acceptance coverage |
|---|---|
| FR-001–FR-003 | User Story 1, scenarios 1–4 |
| FR-004–FR-008 | User Story 2, scenarios 1–3 |
| FR-009–FR-010 | User Story 3, scenarios 1–4 |
| FR-011–FR-013 | User Story 4, scenarios 1–3 |
| FR-014–FR-016 | User Story 5, scenarios 1–4 |
| FR-017–FR-019 | User Story 6, scenarios 1–3 |
| FR-020–FR-027 | User Story 7, scenarios 1–7 |

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Users MUST be able to create, view, update, archive, and delete project records; deleting a record MUST NOT delete project files.
- **FR-002**: Users MUST be able to detect and import supported local projects, review suggested settings and actions, and choose which suggestions to save without overwriting existing configuration.
- **FR-003**: Users MUST be able to organize, search, filter, sort, group, favorite, and pin projects and their modules.
- **FR-004**: Users MUST be able to configure project actions with a name, command, arguments, working directory, environment selection and overrides, port, timeout, execution mode, prerequisites, follow-up actions, result conditions, retries, output destination, and confirmation preference.
- **FR-005**: Users MUST be able to run actions concurrently or sequentially, view queued work, and enforce a configurable concurrency limit.
- **FR-006**: Each execution MUST expose valid, observable transitions among Pending, Queued, Starting, Running, Succeeded, Failed, Cancelled, and Timed Out; invalid transitions MUST be rejected.
- **FR-007**: The portal MUST keep standard output and standard error distinguishable, retain the exit result and duration, and provide live and historical output.
- **FR-008**: Users MUST be able to cancel, time out, retry, and rerun executions; stopping managed executions MUST also stop their managed process trees.
- **FR-009**: Users MUST be able to use real interactive terminal sessions with input, control keys, resizing, multiple tabs, split views, naming, and reconnection where the session remains available.
- **FR-010**: Users MUST be able to search, filter, pause viewing, copy, download, and navigate terminal or execution output, including ANSI-formatted and Vietnamese text.
- **FR-011**: Users MUST be able to inspect managed processes and their parent/child relationships, project and execution associations, resource use, and orphan or lost status.
- **FR-012**: The portal MUST NOT stop or kill an unmanaged process unless the user explicitly acknowledges that action.
- **FR-013**: Users MUST be able to inspect TCP port use, check availability, associate ports with projects, receive conflict warnings before starting, and choose suggested alternatives.
- **FR-014**: Users MUST be able to inspect repository state and perform the documented Git operations; destructive or history-rewriting operations MUST require clear confirmation and MUST NOT silently discard uncommitted work.
- **FR-015**: Users MUST be able to manage environment profiles, inheritance, required values, environment files, and project/workspace/action overrides using the precedence defined in `docs/01-product-spec.md`.
- **FR-016**: Secret environment values MUST be masked in ordinary views, execution snapshots, logs, history, and default exports; changing a profile MUST NOT change an already running execution.
- **FR-017**: Users MUST be able to group projects into workspaces, define service dependencies and readiness checks, start in dependency order, stop in reverse order, and inspect partial success or failure.
- **FR-018**: Users MUST be able to create and run directed workflows with sequential and parallel steps, conditions, dependencies, retry, timeout, failure handling, cancellation, and output passing, including user-configured local script/action steps.
- **FR-019**: Workflow script/action steps MUST execute only on the local machine and follow the same confirmation and process-safety rules as other actions; workflows MUST NOT provide remote execution targets.
- **FR-020**: Users MUST be able to view project, execution, process, port, workspace, and system summaries, recent failures, and actionable alerts.
- **FR-021**: Users MUST be able to browse and search permitted project files, edit supported text files, create a recoverable prior copy before each write, and open files in a configured external editor.
- **FR-022**: Users MUST be able to configure in-app notifications and opt into desktop notifications while the portal is open; notification permission denial MUST NOT suppress in-app history.
- **FR-023**: Users MUST be able to create and switch application profiles and terminal profiles; unavailable shells or tools MUST be identified rather than silently substituted.
- **FR-024**: Users MUST be able to export and import supported project, workspace, action, environment, terminal profile, workflow, and application configuration.
- **FR-025**: Users MUST be able to create and restore validated configuration backups; restore MUST be an explicitly confirmed snapshot replacement, MUST NOT silently merge conflicts, and MUST preserve the pre-restore state if restoration fails.
- **FR-026**: Exports MUST omit secrets by default and include them only after explicit user opt-in.
- **FR-027**: The portal MUST provide clear loading, empty, error, offline, and unavailable states for applicable screens and actions.

### Non-functional Requirements

- **NFR-001**: The product MUST operate as a single-user local application, default to local-only access, and provide no remote or multi-user access in v1.
- **NFR-002**: Host-affecting actions MUST require an authenticated local session and reject requests from untrusted origins or hosts.
- **NFR-003**: File access MUST remain within explicitly allowed project and application data locations; traversal and symlink escapes MUST be rejected.
- **NFR-004**: The application MUST remain interactive while handling output rates of at least 10,000 lines per second and retained logs of up to one million lines.
- **NFR-005**: The application MUST support Windows and Linux/Ubuntu in v1; macOS support is not considered verified by this requirement.
- **NFR-006**: Primary flows MUST be usable at viewport widths of 768 pixels and above, with the layout optimized for 1,024 pixels and wider.
- **NFR-007**: Text and controls MUST meet the documented accessibility contrast targets, support keyboard navigation and visible focus, and avoid using color as the sole status indicator.
- **NFR-008**: Closing or refreshing the browser MUST NOT unexpectedly terminate managed processes.
- **NFR-009**: The portal MUST disclose whether live state, output, terminal sessions, or desktop notifications could not be restored or delivered.

### Key Entities

- **Project**: A local project record with its directory, descriptive details, modules, tags, and preferred configuration.
- **Action**: A reusable definition of a build, test, run, stop, or custom local operation.
- **Execution**: One attempt to perform an action, with state, timing, result, environment snapshot, and output.
- **Managed Process**: An operating-system process associated with an execution or project and tracked for safe lifecycle management.
- **Terminal Session**: An interactive shell session with a selected profile, working directory, presentation state, and reconnect status.
- **Environment Profile**: A named set of variables and options, optionally inherited or scoped, with secret values protected from ordinary display.
- **Workspace**: A group of projects with shared settings, per-project overrides, dependencies, and startup/readiness behavior.
- **Workflow**: A saved graph of local action/script steps, relationships, conditions, and execution policies.
- **Repository**: A Git working tree associated with a project, including its current state, references, and pending changes.
- **Port Binding**: A project or action's expected port and its observed availability or process ownership.
- **Notification**: A user-visible event about execution, process, port, workflow, health, or configuration state.
- **Backup**: A validated snapshot of supported portal configuration that can replace the active configuration after confirmation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user can import a supported Node project, review its suggestions, and reach a successful run in under 60 seconds and no more than 8 deliberate interactions.
- **SC-002**: Build, Run, and Stop each take no more than one action from the project listing and no more than three actions from another primary screen.
- **SC-003**: A five-service workspace starts from one user action; the user sees each service's startup state within one second, and dependencies start before dependents.
- **SC-004**: A user can move from a failed-execution alert to the first relevant error in no more than two actions and five seconds.
- **SC-005**: A user can resolve a port conflict through a safe alternative in no more than two actions.
- **SC-006**: A user can stage and commit a routine change in no more than four interactions; every destructive Git operation presents an explicit consequence and confirmation, with zero silent loss of uncommitted work.
- **SC-007**: Users can search, copy, and download output containing up to one million lines without the portal becoming unresponsive; 95% of searches return usable results within one second.
- **SC-008**: After a browser refresh, a still-running managed process and its latest available execution state are visible within two seconds.
- **SC-009**: A valid backup restores all included configuration; 100% of default exports exclude secret values.
- **SC-010**: At least 80% of 3–5 usability-test participants complete the five primary journeys without facilitator guidance.
- **SC-011**: Every primary screen passes all documented UX rubric criteria at a score of at least 4/5, has no critical or serious automated accessibility findings, and remains usable at 768, 1,024, and 1,280 pixel widths.

## Assumptions

- The primary user is one developer working on one computer; shared accounts and remote access are outside v1.
- Windows and Linux/Ubuntu are supported targets. Ubuntu 26.04 is the current development and verification environment, but its code paths are not considered verified until tests run successfully there.
- The user has permission to access selected local project directories and can install or configure the tools required by their own projects.
- Project detection proposes changes; the user decides what to import or replace.
- The browser may deny desktop notification permission; in-app notifications remain available.
- Restore replaces the active configuration as a validated snapshot after confirmation; merge behavior is not part of v1.
- User-configured workflow scripts run locally and follow the same safety controls as individual actions.
- `docs/01-product-spec.md` through `docs/13-ci-and-platform-notes.md` and the design documents are the product requirements source; their historical implementation claims are not assumed to describe files present in the current workspace.
- The current workspace has no application source or package manifests, so implementation must re-establish the documented foundation before dependent modules can be built.
- Remote access, multi-user operation, plugin marketplaces, Kubernetes, cloud CI/CD, and verified macOS support are out of scope for v1.
