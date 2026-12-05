# Data Model — Developer Workspace Portal

**Source of truth:** `docs/03-database.md` for persisted records and `docs/02-architecture.md` for runtime boundaries. This document consolidates the concepts required by the approved product spec; it does not replace the schema or migration review.

## Core entities

| Entity | Purpose and key information | Relationships |
|---|---|---|
| Project | User-managed record for a local project: name, description, repository path, stack, working directory, default port/environment/actions, tags, favorite/pinned/archive state. | Owns modules and actions; may belong to multiple workspaces; links to repository state. |
| Project Module | A named subdirectory or service within a project, with kind and optional port. | Belongs to one project; actions may target a module. |
| Action | Reusable local operation: category, executable and arguments, explicit shell preference, working directory, environment selection/overrides, port, timeout, mode, prerequisites/follow-ups, success/failure conditions, retry, output destination, confirmation preference. | May belong to a project/module; produces executions. |
| Execution | One action attempt: state, attempt number, exit result, signal, start/end/duration, command and working-directory snapshots, masked environment snapshot, trigger, log reference, error. | May reference project/action/workspace/workflow and parent execution; has attempts and managed processes. |
| Execution Attempt | One retry attempt within an execution, with state, result, and timing. | Belongs to one execution; attempt number is unique within that execution. |
| Managed Process | Runtime identity and lifecycle for an OS process controlled by the portal: PID, parent, start identity, command identity, project/execution association, resource use, uptime, orphan/lost state. | Runtime association to project/execution; never inferred as managed solely from a matching port. |
| Terminal Profile | Shell selection and user preferences: executable, arguments, working directory, startup command, environment, appearance, optional project association, detected/available state. | May seed terminal sessions; separate from session lifecycle. |
| Terminal Session | Runtime interactive shell identity, profile, working directory, name, status, dimensions, and reconnect state. | Uses a terminal profile; may be associated with a project; runtime session cannot be assumed recoverable after backend loss. |
| Environment Profile | Named profile with kind, scope, optional parent, working directory, port/options overrides, environment files, and required variable names. | Inherits from another profile; owns environment variables and history snapshots. |
| Environment Variable | Key/value, secret flag, and source within a profile. | Unique by key within its profile; secret values are protected and masked. |
| Environment History | Redacted snapshot, change time, and reason for a profile update. | Belongs to a profile; history does not expose secret plaintext. |
| Workspace | Named group of projects with description and optional shared environment profile. | Has members and project dependency relationships. |
| Workspace Member | Project membership with per-project environment overrides, selected start action, readiness check, and health check. | Joins one workspace and one project. |
| Workspace Dependency | Directed dependency between two member projects in the same workspace. | Must not self-reference; participates in an acyclic startup graph. |
| Workflow | Saved directed graph of local action/script steps, edges, conditions, and execution policies; may be a template. | Has workflow runs. |
| Workflow Run | One workflow execution, with state, timing, and execution context. | Has node runs; may be retained after the workflow definition is removed. |
| Workflow Node Run | One node's state, associated execution, output, and timing for a workflow run. | Unique by node within a run. |
| UI Profile | Application preferences: default workspace, layout, shortcuts, theme/density, and related settings. | At most one profile is active. |
| Repository State | Git working-tree state associated with a project: remotes, branch, ahead/behind, changes, history, and conflicts. | Derived from the project's repository path; the current schema does not require a separate repository record. |
| Port Binding | Expected project/action port and label. | Associates a configured port with a project/action; observed port ownership is runtime data. |
| Event / Notification | Severity, type, title/body, read state, timestamp, and related project/execution data. | May have per-project notification preferences; must not contain secret values. |
| Metrics Sample | Timestamped CPU, memory, disk, process, and port counts. | Retained according to configured limits. |
| File Backup | Original path, backup location, timestamp, and reason for a file write. | Supports restoring the prior version of a permitted file. |
| External Editor | User-configured editor name and safe invocation details. | May open only validated/allowed paths. |
| Backup Snapshot | Validated export of supported configuration and schema version. | Restore replaces configuration only after explicit confirmation; secrets are excluded unless explicitly opted in. |

## State and validation rules

- Execution states are `pending`, `queued`, `starting`, `running`, `succeeded`, `failed`, `cancelled`, and `timed_out`. Only transitions permitted by the execution state machine are valid.
- A retry creates a new attempt under the same execution history; it does not overwrite prior attempt results.
- Action commands default to executable plus argument values. Shell execution is explicit; destructive behavior requires confirmation.
- Project paths identify local folders. Import/detection is suggest-only and may not write into the project directory.
- A configured port, when present, is within the valid TCP port range. A busy port is a preflight conflict, not permission to stop its owner.
- Environment profile inheritance must be acyclic. Variable keys are unique within a profile. Values resolve at spawn time using the precedence in `docs/01-product-spec.md`; subsequent edits do not mutate a running execution.
- Secret values are masked in user-visible history, execution snapshots, logs, and default exports. Restore/import validation must not leak secrets in errors.
- Workspace dependencies must reference members of the same workspace, may not self-reference, and must be acyclic. Startup follows topological order; stop follows reverse order.
- Workflow graphs must be acyclic. User-configured script/action nodes run only on the local machine and obey action safety/confirmation rules.
- A managed process may be adopted after backend restart only when its saved identity still matches; otherwise report it as orphaned/lost rather than claiming control.
- Terminal sessions are runtime entities and are not assumed recoverable after backend process loss.
- File writes require an allowed path and a recoverable prior copy. A restore snapshot is validated before replacement; failed restoration preserves the pre-restore configuration.

## Data lifecycle boundaries

- Persistent configuration and history are distinct from runtime process, terminal, port, and metric snapshots.
- Execution output is retained independently from relational metadata and follows configurable retention.
- Deleting a project record preserves project files and historical execution records.
- Import/export/backup include only supported configuration and exclude secrets by default.
