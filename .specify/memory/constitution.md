<!--
Sync Impact Report
Version change: (none, new) → 1.0.0
Modified principles: n/a (initial ratification)
Added sections:
  - Core Principles I–VII (Local-First & Non-Intrusive; Specification-Driven Development;
    Cross-Platform Host Abstraction; Configurable Over Hardcoded; Safety by Default
    (NON-NEGOTIABLE); Reliable Process & Execution Lifecycle; UX Quality as Acceptance
    Criterion)
  - Reliability, Security & Resource Constraints
  - Development Workflow & Definition of Done
  - Governance
Removed sections: none
Templates requiring follow-up: none — plan/spec/tasks templates reference this file at
  runtime and do not embed principle text, so no sync edits needed there.
Deferred TODOs: none
-->

# Developer Workspace Portal Constitution

## Core Principles

### I. Local-First & Non-Intrusive
The application runs primarily on the user's own machine and binds to localhost by default.
It MUST NOT require administrator/root privileges for normal operation. It MUST NOT
silently terminate a process it does not manage, nor silently modify a project's files or
an already-running process's environment. Every destructive or irreversible action
(process kill, force push, reset, delete) requires explicit user confirmation.
**Rationale**: this is a developer's daily control plane; a tool that surprises or damages
the environment it manages is worse than no tool at all.

### II. Specification-Driven Development
Every feature flows through Constitution → Specify → (Clarify) → Plan → Tasks → (Analyze) →
Implement, with explicit, testable acceptance criteria and traceability from requirement to
task to test. Before building, inspect the existing repository, installed skills, and
available tooling; reuse what already exists rather than reinventing it. Resolve ambiguity
by choosing the most maintainable option and documenting the assumption and trade-off made;
escalate to the user only when a decision carries significant architectural, security,
operational, or product-irreversibility risk.
**Rationale**: the product brief is large and multi-phase; without enforced traceability and
a bias toward autonomous, documented decisions, the project drifts or stalls on avoidable
questions.

### III. Cross-Platform Host Abstraction
All operating-system-specific behavior — process execution, process inspection and
termination, PTY sessions, port inspection, filesystem operations, shell detection, and
external application launching — MUST sit behind a common interface with platform-specific
adapters (Windows and Linux at minimum, architecture extensible to macOS). OS-specific
commands or branching MUST NOT be scattered through business logic or UI code.
**Rationale**: the product explicitly targets Windows and Linux today and macOS later;
abstraction at the boundary is the only way to add a platform without rewriting the engine.

### IV. Configurable Over Hardcoded
Actions, terminal profiles, environment profiles, workflows, and framework detectors are
data-driven configuration, not per-project hardcoded logic. Adding a new action type,
terminal profile, or detected ecosystem MUST be possible without modifying the core
execution, process, or workflow engines.
**Rationale**: the product must serve arbitrary developer projects and stacks; hardcoding
project-specific behavior defeats that purpose and multiplies maintenance cost.

### V. Safety by Default (NON-NEGOTIABLE)
Prefer `executable + argv[]` over shell-string execution; when shell execution is
unavoidable, justify it explicitly. Validate and normalize filesystem paths against
traversal before any read/write. Mask secrets in logs, terminal output, and exported
configuration unless the user explicitly opts in to exposing them. Never expose
unrestricted host execution over an unauthenticated network interface; if remote access is
ever introduced, authentication and authorization MUST be designed before network exposure
is enabled.
**Rationale**: this tool executes arbitrary commands and holds credentials/secrets on a
developer machine; a safety lapse here is a local privilege-escalation or data-leak vector,
not a cosmetic bug.

### VI. Reliable Process & Execution Lifecycle
Every execution instance has a well-defined state machine (Pending → Queued → Starting →
Running → Succeeded / Failed / Cancelled / Timed Out). Task definitions, execution
instances, OS processes, and terminal sessions are distinct concepts and MUST NOT be
conflated. Child processes are tracked and terminated via OS process groups/job objects, not
best-effort single-PID kills. A browser refresh or disconnect MUST NOT terminate managed
processes. A backend restart MUST reconcile tracked state against actual OS state rather
than assume continuity or orphan running processes.
**Rationale**: process and execution bugs are the hardest class to retrofit safely; getting
the state model right first avoids data loss, zombie processes, and duplicate spawns later.

### VII. UX Quality as Acceptance Criterion
A shared design system (tokens, typography, spacing, component variants, interaction
patterns) is established before screens are built on top of it, and no two modules may
implement visually or behaviorally divergent components for the same purpose. Every
interactive surface MUST define its loading, empty, error, and success states. A screen
that is functionally correct but has unhandled states or inconsistent interaction is not
considered complete, and neither is a polished screen with no working functionality behind
it.
**Rationale**: the product brief treats UI/UX as a first-class, non-negotiable acceptance
criterion, not a cosmetic pass — correctness and usability are both required, not traded
off against each other.

## Reliability, Security & Resource Constraints

- Bind network listeners to localhost by default; do not require admin/root privileges for
  normal operation.
- Never silently terminate a process the application does not manage, and never silently
  mutate the environment of an already-running managed process.
- Enforce configurable limits on concurrent executions and terminal output buffering
  (scrollback); large output MUST be virtualized/paginated rather than rendered unbounded
  into the DOM or stored unbounded in the primary database.
- Enforce configurable execution timeouts and prevent duplicate process spawning for the
  same action/target pairing.
- Destructive Git operations (reset, force push, branch delete, discard changes),
  destructive file operations, and killing a managed process all require explicit user
  confirmation before execution.
- Exported or backed-up configuration (projects, workspaces, environment profiles, action
  configs) MUST NOT include secret values unless the user explicitly opts in at export time.

## Development Workflow & Definition of Done

- Before implementing, inspect the existing repository, architecture, dependencies,
  installed tooling/skills, and OS capabilities. Preserve useful existing conventions and
  code in an existing project rather than rewriting without cause; in a new project, state
  the proposed stack and its trade-offs explicitly before committing to it.
- Work through the Spec Kit flow per feature (Specify → Clarify where warranted → Plan →
  Tasks → Analyze where warranted → Implement), maintaining explicit traceability between
  requirement, task, and test. Do not skip stages to save time on a feature with
  architectural, security, or data-integrity weight.
- A feature is **Done** only when all of the following hold: the functional implementation
  is complete; backend validation is implemented; frontend loading/empty/error/success
  states are handled; unit and integration tests exist where the logic warrants them;
  relevant end-to-end tests pass; no critical errors remain; a UX review has been performed
  against Principle VII; documentation is updated; and cross-platform behavior (Windows and
  Linux, at minimum) is either verified or its limitations are explicitly documented.
- Mock data and stubbed behavior are acceptable only as throwaway, explicitly-labeled
  prototyping aids. They MUST NOT remain in place of real functionality in anything
  reported as complete.

## Governance

This constitution supersedes ad hoc practice and prior informal conventions for this
project. Amendments are proposed with an explicit rationale, recorded in a Sync Impact
Report at the top of this file, and versioned using semantic versioning: MAJOR for backward
-incompatible removal or redefinition of a principle, MINOR for adding a principle or
section or materially expanding guidance, PATCH for wording and clarification only. Every
`/speckit-plan` and `/speckit-implement` run MUST verify compliance with these principles;
an unresolved conflict with a principle — especially Principle V or Principle VI — blocks
progress rather than being noted as advisory. This file is the single source of governance
truth; feature specs and plans reference it and MUST NOT restate or fork its rules.

**Version**: 1.0.0 | **Ratified**: 2026-11-14 | **Last Amended**: 2026-11-14
