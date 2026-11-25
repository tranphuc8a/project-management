# Implementation Plan: Developer Workspace Portal

**Branch**: `001-developer-workspace-portal` (not created; no Git repository is present) | **Date**: 2026-11-25 | **Spec**: [spec.md](./spec.md)

**Input**: Product specification from `/specs/001-developer-workspace-portal/spec.md`

## Summary

Deliver the full local-first Developer Workspace Portal in independently verifiable phases. The approved product and architecture docs define the target behavior and stack. The checkout initially had no application source or package manifests; Setup and the non-UI Foundational tasks have now been implemented and verified on Ubuntu. T013 remains subject to its UX-owner gate, and the product stories remain unimplemented.

The delivery order follows the independently testable user stories: foundation and design system; projects with a minimal real run/stop path; full execution tracking; interactive terminals; process and port safety; Git and environment profiles; workspaces and workflows; monitoring and data management; then cross-platform and quality verification. Each slice retains the FR/NFR acceptance criteria and uses real process, terminal, filesystem, database, and Git behavior where applicable.

## Technical Context

**Language/Version**: Node.js `>=22` and TypeScript strict; current Ubuntu host has Node.js `22.22.1`.

**Primary Dependencies**: npm workspaces; Fastify 5 and WebSocket support; shared Zod contracts; React 19, Vite, Ant Design 6; xterm.js for interactive terminals; `@lydell/node-pty`; TanStack Query and Zustand; Vitest and Playwright. These choices are already recorded in `docs/02-architecture.md` and the constitution.

**Storage**: SQLite through `node:sqlite`; execution output and runtime state remain outside the relational configuration store as described in `docs/02-architecture.md` and `docs/03-database.md`.

**Testing**: Vitest unit and integration tests; Playwright end-to-end tests; real local processes, PTY sessions, temporary Git repositories, and temporary filesystem fixtures. Windows and Ubuntu/Linux require separate verification.

**Target Platform**: Local single-user web application on Windows and Linux/Ubuntu; active development environment is Ubuntu 26.04. macOS is not a verified v1 target.

**Project Type**: Local-first web application with a backend host-control service and browser UI.

**Performance Goals**: Maintain interactivity at 10,000 output lines/second; support navigating/searching up to one million retained lines; restore visible execution state within two seconds after browser refresh; satisfy the user-task thresholds in the spec.

**Constraints**: Local-only access; host operations authenticated and origin/host checked; OS operations isolated behind host adapters; shell use explicit; unmanaged process termination requires acknowledgement; secrets masked and omitted from default exports; no remote execution; preserve project files and uncommitted Git changes; no macOS verification claims. Foundation packages and a runnable web/server shell now exist; product capabilities are still staged by user story.

**Scale/Scope**: 15 documented product modules delivered in staged vertical slices; one user and one local machine; v1 targets Windows and Ubuntu/Linux.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Gate | Plan |
|---|---|---|
| I. Local-first, Localhost-only | Pass | Keep the app single-user/local-only; host operations require a local session and origin/host validation. |
| II. Host Abstraction | Pass | Put process, PTY, port, filesystem, shell, and external-launch behavior behind platform adapters. |
| III. Safe Execution | Pass | Prefer executable plus arguments; shell is explicit; unmanaged process termination requires acknowledgement; stop managed process trees. |
| IV. Process ≠ Browser | Pass | Preserve managed process lifecycle independently of browser refresh/close; report terminal recovery limits. |
| V. Spec-Driven & Traceable | Pass | Trace FR/NFR identifiers to phase tasks and tests; report only verified outcomes. |
| VI. Test-First for Core Logic | Pass | Add focused unit tests for pure core logic and integration tests against real local resources. |
| VII. Real over Mock | Pass | Mocks are limited to prototypes; production flows use real process, PTY, storage, and Git behavior. |
| VIII. UX Acceptance | Pass | Follow Ant Design 6 and the UX rubric; each screen includes required states, accessibility, keyboard, dark/light, responsive and UX-gate evidence. |
| IX. Non-destructive & Secrets-safe | Pass | Detection is suggest-only; writes have recovery; secrets are masked; exports exclude secrets by default. |

No constitution violations are planned. Custom workflow script/action steps remain local and use the same safe-execution rules as individual actions.

## Project Structure

### Documentation (this feature)

```text
specs/001-developer-workspace-portal/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── api.md
│   └── realtime.md
└── tasks.md
```

### Source Code (repository root)

```text
apps/
├── server/
│   ├── src/
│   │   ├── routes/
│   │   ├── realtime/
│   │   └── modules/
│   └── test/
└── web/
    ├── src/
    │   ├── api/
    │   ├── design-system/
    │   ├── shell/
    │   └── screens/
    ├── test/
    └── e2e/
packages/
├── contracts/src/
├── core/src/
├── host/src/
│   ├── win32/
│   └── linux/
├── storage/src/
│   └── migrations/
└── modules/
    ├── src/
    │   ├── projects/
    │   ├── actions/
    │   ├── executions/
    │   ├── terminals/
    │   ├── processes/
    │   ├── ports/
    │   ├── git/
    │   ├── environments/
    │   ├── workspaces/
    │   ├── workflows/
    │   ├── monitoring/
    │   ├── files/
    │   ├── notifications/
    │   ├── profiles/
    │   └── backup/
    └── test/
        └── **/*.test.ts
```

**Structure Decision**: Use the modular monorepo layout already specified in `docs/02-architecture.md`. Shared contracts are consumed by the server and web app; pure domain logic stays separate from host and storage I/O. Unit/integration tests live in each workspace package's `test/` directory. Setup and the base workspaces now exist; user-story source directories are created as their corresponding tasks are implemented.

## Delivery Phases

### Phase 1 — Re-establish foundation and design system

Establish the minimal monorepo, shared contracts, core/host/storage boundaries, localhost-authenticated server, realtime envelope, web app shell, and governed design system. T001–T012 are complete; T013 awaits the UX-owner decision. The Ubuntu dev launcher and base safety tests have been exercised.

### Phase 2 — Projects and basic execution (US1)

Implement project CRUD/import/detection, action definitions, and the minimum real local run/stop path required to independently verify project import. Detection remains non-destructive; filesystem access stays within allowed roots; deleting a record never deletes project files.

### Phase 3 — Execution tracking (US2)

Expand the basic run/stop path with the complete execution state machine, scheduling, process-tree cancellation, separate output channels, retained logs, retries, history, and realtime recovery. Preserve the distinction between action, execution, managed process, and terminal session.

### Phase 4 — Interactive terminals (US3)

Implement real interactive PTY sessions, profiles, resize/input/control, multiple views, and reconnect/lost-session disclosure.

### Phase 5 — Process and port safety (US4)

Implement managed process inspection/re-adoption, orphan reporting, port checks/conflict handling, and acknowledgement-gated unmanaged process termination.

### Phase 6 — Repositories and environment profiles (US5)

Implement Git status/history/diff/operations with explicit confirmations and layered environment profiles with immutable execution snapshots and secret masking.

### Phase 7 — Workspaces and workflows (US6)

Implement workspace dependency planning, readiness checks, partial-failure reporting, reverse-order stop, and saved workflow graphs with local action/script steps and documented execution controls.

### Phase 8 — Monitoring and data management (US7)

Implement dashboard and analytics, in-app/browser notifications, safe file browsing/editing with backups, and import/export/validated snapshot backup and restore.

### Phase 9 — Quality and platform verification

Run cross-platform tests on Ubuntu/Linux and Windows; verify success-criteria thresholds, security boundaries, a11y, responsive screens, usability outcomes, and UX gates. Document any unverified capability as partially verified or not implemented.

The Specify task artifact adds a preliminary Setup phase and a blocking Foundational phase; its later user-story phases follow the product delivery order above.

## Phase 0 Research and Phase 1 Design Artifacts

Phase 0 will record evidence for the selected stack on the current Ubuntu runtime and document any supported-version constraints. Phase 1 will describe entities, user-facing REST/realtime contracts, and runnable validation flows. No additional stack decisions are planned unless research identifies a compatibility blocker.

## Post-design Constitution Check

All principles remain satisfied after defining the phase structure. Prior implementation notes remain historical because they describe a different checkout; the current foundation is rebuilt from the approved artifacts and verified independently. No principle is waived.
