# Quickstart and Validation — Developer Workspace Portal

This guide covers the current Ubuntu foundation and the planned product acceptance scenarios. The local-first workspace, API security foundation, storage migration runner, contracts, host boundaries, and web shell exist; the project-management and execution user stories are still pending.

## Prerequisites

- Ubuntu 26.04 or a supported Windows installation.
- Node.js 22 or newer and npm.
- Git for repository-management scenarios.
- A browser supported by the end-to-end test setup.
- Optional project tools (for example, Java, Python, Go, Rust, Docker, or .NET) only for testing those project types. Missing tools must be shown as unavailable.

## Start the foundation

From the repository root:

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5180/`. The API listens on `127.0.0.1:7800`; both ports can be overridden with the documented `DWP_*_PORT` environment variables. The development launcher starts both workspaces and does not use a fixed token. The `/_ds` gallery is enabled in development or with `VITE_DS=1`.

## Automated validation

From the project root:

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
```

Expected result: type checking and linting pass; unit/integration tests pass; end-to-end tests exercise a real local server and browser with temporary project, database, filesystem, process, and Git fixtures. Tests must clean up temporary files and processes.

Current Ubuntu foundation verification:

```bash
npm test
npm run typecheck
npm run lint
npm run build
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e
```

The E2E command uses installed system Chrome when `PLAYWRIGHT_CHANNEL=chrome` is set. Otherwise install Playwright's Chromium with `npx playwright install chromium`. Product acceptance scenarios below are not implemented yet. Run the complete product suite independently on Ubuntu/Linux and Windows before claiming cross-platform support.

## Primary end-to-end scenarios

1. Import a temporary supported project, review detector suggestions, run an accepted action, inspect output, and stop it.
2. Run two actions with distinct stdout/stderr, cancel one process tree, and verify history and rerun behavior.
3. Use a real terminal session for input, resize, Ctrl+C, and reconnect after browser refresh.
4. Bind a known port, detect a conflict, and verify that an unmanaged process cannot be terminated without acknowledgement.
5. Use a temporary Git repository with dirty and clean states; verify destructive-operation confirmation and no silent loss.
6. Resolve layered environment values and verify secret masking in UI, logs, history, and default exports.
7. Start a dependency graph with a deliberate service failure; verify partial state and reverse-order stop.
8. Run local workflow script/action nodes with conditions, retry, timeout, cancellation, and output passing.
9. Edit a permitted temporary file, verify its prior copy, then attempt a path escape and verify rejection.
10. Export configuration without secrets, validate an intentionally invalid backup, and restore a valid snapshot with confirmation.

## Performance and UX checks

- Generate at least 10,000 output lines per second and verify the UI remains interactive.
- Search and navigate a retained log with up to one million lines; verify the measured outcomes in the feature spec.
- Verify refresh recovery within two seconds for still-running managed process state.
- Capture primary screens in dark and light modes at 1,280, 1,024, and 768 pixel widths; verify keyboard use, accessible states, and the UX rubric.

## Current limitation

The foundation shell and local server security boundary are verified on Ubuntu, but user stories US1–US7, real PTY/process execution, and Windows verification remain incomplete. The future acceptance scenarios above are not evidence of implemented functionality.
