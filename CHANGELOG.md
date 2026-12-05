# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.1] - 2026-12-05

### Added

- **Workspace timeline and run comparison:** Gantt view with the measured critical path, and a side-by-side comparison of two runs; **per-node notifications** (a failed node after its retries, run completed/cancelled) with a link that opens the run and selects the node.
- **Run in Terminal (interactive):** run an action in a real PTY, type into it from the execution view (input switch off by default, key bar, paste confirmation), resize and reconnect; on by default on Linux, off on Windows (`DWP_EXEC_TTY`).
- **Workspace DAG dry-run and portability:** preview the plan (order, waves, skipped steps, critical path, estimate from history) and export/import a workspace as JSON with a review step that never overwrites silently.
- **Workspace DAG canvas:** run/view and edit modes on `@xyflow/react`, live node status over WebSocket, edge conditions (`on_ready`, `on_success`, `on_complete`, `on_failure`), per-node retry/timeout/error policy, node detail panel with attempts and logs, retry/skip/mark-success actions with audit, undo/redo, optimistic-lock conflict handling (`baseRevision`), graph locked while a run is active.
- Event-driven workspace scheduler with persisted runs and restart recovery (interrupted runs are marked failed).
- Project output: filter by channel/level/text/regex, search, copy, client-side clear, read-only terminal view, URL/port detection with safe open for web apps and Swagger.
- Diff view now shows the content of untracked files (read-only, size-limited, binary-aware, symlink-safe).
- Truncated long cell content with ellipsis and a hover/focus popup with copy.
- Bundle-size budget (`npm run check:bundle`).

### Changed

- Tables and lists restyled (padding, rounded frame, header, zebra/hover states).
- `./start.sh` now serves the production build by default (rebuilding only when sources changed); use `--dev` for the Vite dev server.
- Faster navigation: lazy routes with idle prefetch, vendor chunk splitting, non-blocking `/proc` scans, extra indexes on execution and workflow-run history.
- `start.bat` now goes through `npm run start`.

### Fixed

- Overlapping text in grid cards (for example Ports with a very long owner command).
- Windows CI: temporary-path comparison in project detection test; accessible hover contrast of danger buttons.

## [1.0] - 2026-12-05

First release.

- Projects with stack auto-detection, actions and executions, real PTY terminals, processes and ports (Linux), Git v2, environments with encrypted secrets, workspaces and workflows, file explorer/editor with backups, monitoring and notifications, backup/export.
- Redesigned layout system (Page/Panel/Focus/Fullscreen, ListView v2) and Vietnamese/English UI.
- CI on Ubuntu and Windows with sharded Playwright e2e.

[Unreleased]: https://github.com/tranphuc8a/project-management/compare/v1.1...HEAD
[1.1]: https://github.com/tranphuc8a/project-management/compare/v1.0...v1.1
[1.0]: https://github.com/tranphuc8a/project-management/releases/tag/v1.0
