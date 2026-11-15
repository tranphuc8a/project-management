# Phase 3 Quickstart & Validation Guide

## Prerequisites

Same as Phase 1/2 (`specs/001-foundation-design-system/quickstart.md`), plus: `npm install` in
`backend/` and `frontend/` after this phase's dependencies (`node-pty`; `@xterm/xterm`,
`@xterm/addon-fit`) are added.

**Known residual risk** (research.md): `node-pty` was verified to install and run cleanly on the
machine this phase was implemented and tested on. A different machine's `npm install` could still
attempt a native rebuild if no prebuilt binary matches its Node/OS/arch — if that happens, treat it
the same way Phase 1 treated `better-sqlite3`'s native-build failure: do not assume it is
unfixable, but do not silently work around it either; it is a real environment gap to report.

## Validation scenarios

Each maps to a spec.md Success Criterion; see `contracts/` for exact shapes.

1. **Real execution with live output (SC-001)**: define an action running a command that prints
   several lines with a delay between them (e.g. a small script with `sleep`/`timeout` between
   prints) and trigger it; confirm lines appear in the UI progressively, not all at once after the
   process exits.
2. **Concurrent, non-cross-contaminated executions (SC-002)**: trigger two such actions back to
   back; confirm both streams update live and interleaved lines are never misattributed to the
   wrong execution.
3. **Reliable cancellation (SC-003)**: trigger an action whose command spawns a child process and
   idles indefinitely (e.g. a script that spawns a sleep loop), cancel it from the UI, then
   independently confirm via the OS (Task Manager / `ps`) that neither the original process nor
   its child remains.
4. **Timeout enforcement**: configure an action with a short timeout and a command that runs
   longer than it; confirm it is automatically terminated and reaches Timed Out, not Cancelled.
5. **Duplicate-in-progress conflict (FR-009)**: trigger the same action twice in quick succession;
   confirm the second trigger is rejected with a clear conflict, not silently queued or dropped.
6. **Concurrency queue**: set `max_concurrent_executions` to 1 (Settings), trigger two different
   actions; confirm the second visibly sits in Queued until the first finishes.
7. **History survives a restart (SC-004)**: run an action to completion, restart the backend,
   confirm its history entry and captured output are unchanged.
8. **Backend-restart reconciliation (FR-012)**: trigger a long-running action, kill the backend
   process directly (not via cancel) while it's Running, restart the backend, confirm that
   execution now shows Failed rather than stuck Running.
9. **Retry (FR-023)**: configure an action with `retryCount: 2` and a command that fails; confirm
   history shows 3 distinct attempts (1 original + 2 retries), not just the final outcome.
10. **Two independent terminal tabs (SC-005)**: open two terminal tabs, run a different
    long-running interactive command in each, confirm output never mixes and each accepts its own
    input independently.
11. **Ctrl+C in a real terminal (SC-006)**: in a terminal tab, run a command that ignores normal
    termination casually (e.g. a long `ping`/`sleep` loop) and send Ctrl+C; confirm it stops the
    way it would in a native terminal.
12. **Terminal resize**: resize the bottom panel or the Terminal Workspace pane; confirm a
    full-screen interactive program (e.g. one that reacts to terminal size) redraws at the new
    size, proving the PTY itself was resized, not only the visible viewport.
13. **Session reconnection (SC-008)**: start a long-running or interactive command in a terminal
    tab, refresh the browser page, confirm the same session resumes (same shell, same cwd, command
    still running) rather than a blank new tab appearing; independently confirm via the OS that
    the shell's PID did not change across the refresh.
14. **Scrollback cap (SC-007)**: run an action or terminal command that produces continuous output
    well past the configured scrollback cap; confirm the browser tab's responsiveness does not
    degrade and the oldest lines are the ones dropped, not the newest.

## Automated coverage

- Backend unit tests: execution state-machine transitions, ring-buffer trim (exact cap boundary,
  oldest-first), startup reconciliation query, retry attempt numbering, duplicate-in-progress
  detection logic — all exercised directly against the engine/repository functions, not over HTTP.
- Backend integration tests: trigger a real short-lived process (e.g. `node -e "..."` or a
  platform-neutral script) via the actual REST+engine path and confirm exit code/state/captured
  output; cancel a real process that spawned a child and confirm (via the OS) both are gone;
  trigger past the concurrency limit and confirm queuing; simulate a backend restart (fresh engine
  instance against the same DB) and confirm reconciliation.
- Frontend unit tests: execution state/output rendering, ring-buffer-capped output list behavior.
- Added Playwright scenario: trigger a real action end-to-end and watch it complete, and drive a
  real terminal tab (type a command, see its real output) — not mocked at any layer, since this
  phase's entire value proposition is "this actually runs real things."

Full test-to-requirement mapping is produced in `tasks.md` by `/speckit-tasks`, not duplicated
here.

## Validation results (2026-11-15)

**Platform**: Windows 10 Pro 19045, Node 24. **Linux was not validated** — no Linux environment
was available. The Linux adapter (`host/linux/`) compiles and shares the engine with Windows, but
its process-group termination and PTY path have never run; treat it as unverified until someone
runs this guide on Linux.

**Automated** — all green: backend 118 tests (unit + integration, including a real PTY and real
process trees), frontend 27 unit tests, 5 Playwright scenarios against the real stack (no mocks).

**Manual, in a real browser** (scenario numbers above):

| # | Result |
|---|--------|
| 1 | Pass — lines arrived at ~6s and ~12s while the process ran, not at exit |
| 2 | Pass — two actions streamed side by side, no misattributed lines |
| 3 | Pass — cancel killed the process tree (`taskkill /T /F`); covered by an integration test that checks the child PID is gone |
| 4–9 | Pass via integration tests (timeout, 409 duplicate, queueing at limit 1, history after restart, reconciliation to Failed, 3 retry attempts); 5 and 6 also checked in the UI |
| 10 | Pass — two PowerShell tabs, independent input and output |
| 11 | Pass — Ctrl+C stopped `ping -t` |
| 12 | Pass via integration test — after a resize to 137×41 the shell itself reports 137×41 (the test fails if the resize is removed) |
| 13 | Pass — after a page refresh the shell PID was unchanged (2888) and the running command continued |
| 14 | Cap: pass via unit tests (backend trims oldest-first at exactly 5000 lines; the frontend keeps the newest 5000). Responsiveness under sustained heavy output: **not measured in a browser** — output is applied in 50ms batches for this reason, but no flood test was run |

**Also checked**: ANSI colors and the stderr marker render in the output viewer; regex search
highlights matches; the bottom panel and the Terminals page share one session.

**Bugs found during validation and fixed** (see research.md "Findings during implementation"):
a mistyped command reached Running on Windows; the ConPTY helper crash; replayed terminal
queries injecting `ESC[?1;2c` into the shell; the Terminals page and bottom panel fighting over
one terminal element; replay scrolling to the top; history durations not ticking while running;
placeholder process/port counts in the status bar.

**Security review**: the backend accepted cross-site requests and WebSocket handshakes from any
website open in the browser — with real command execution that is remote code execution. Fixed
with the Origin/Host guard (`contracts/actions-executions-api.md` → "Security"), covered by
`tests/integration/origin-guard.test.ts`. Re-run also bypassed an action's "requires
confirmation" setting; both Re-run buttons now ask first.
