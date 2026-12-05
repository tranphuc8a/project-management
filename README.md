# Developer Workspace Portal

[![CI](https://github.com/tranphuc8a/project-management/actions/workflows/ci.yml/badge.svg)](https://github.com/tranphuc8a/project-management/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/tranphuc8a/project-management?sort=semver)](https://github.com/tranphuc8a/project-management/releases)
[![License: MIT](https://img.shields.io/github/license/tranphuc8a/project-management)](LICENSE)
![Node.js >= 22](https://img.shields.io/badge/node-%3E%3D22-3c873a)

English | [Tiếng Việt](README.vi.md)

A **local-first control center for the software projects on your machine**. Import your repositories, build and run them, watch their output, manage processes and ports, drive Git, switch environments, and orchestrate multi-service workspaces from one web UI. Everything runs on your computer and listens on loopback only.

![Projects screen](docs/ux-reviews/assets/phase10/projects-light-en-1280.jpg)

## Features

| Area                       | What you get                                                                                                                                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Projects**               | Import a folder; stack auto-detection (Maven/Gradle, .NET, npm/pnpm/yarn, pip/uv/Poetry, Go, Rust, Docker); build/run/stop actions with env profiles, favorites, pins, tags, search and filters.                                   |
| **Executions & output**    | Parallel executions with a strict state machine, cancel that cleans the whole process tree, history and re-run, ANSI output with filter/search/copy, plain or terminal-style view, URL and port detection (open web apps/Swagger). |
| **Terminals**              | Real PTY sessions (`@lydell/node-pty` + xterm.js): tabs, split, resize, Ctrl+C, reconnect after a browser refresh.                                                                                                                 |
| **Processes & Ports**      | Managed process list with tree and CPU/RAM, safe stop/kill, orphan detection; TCP port scan, port-to-process mapping, conflict detection before start. _(Linux only for now.)_                                                     |
| **Git**                    | Status, log with graph, diff (including untracked files), branches, stash, merge/rebase, cherry-pick, reset/revert, conflict handling; virtualized for 10,000+ commits. Destructive operations always ask first.                   |
| **Environments**           | Profiles with inheritance, `.env` import/export, required-variable validation, secrets encrypted at rest (AES-256-GCM) and masked everywhere.                                                                                      |
| **Workspaces & Workflows** | Group projects, dependency DAG with edge conditions, retry/timeout/failure policy, a live canvas with node status, retry, skip/mark-success with audit, and an edit mode.                                                          |
| **Files**                  | Path-guarded explorer and editor with automatic backup before each write.                                                                                                                                                          |
| **Monitoring**             | Dashboard, metrics, notifications for failures, crashes and port conflicts.                                                                                                                                                        |
| **Backup**                 | Export/import projects, workspaces, actions and profiles; secrets are excluded unless you opt in.                                                                                                                                  |
| **UX**                     | Vietnamese and English UI, dark/light themes, keyboard-first (command palette `Ctrl/⌘+K`), WCAG AA contrast checked with axe, responsive down to 390 px.                                                                           |

<p>
  <img src="docs/ux-reviews/assets/phase10/repository-light-en-1280.jpg" alt="Repository view" width="49%">
  <img src="docs/ux-reviews/assets/phase10/terminals-light-en-1280.jpg" alt="Terminals" width="49%">
</p>

## Quick start

Requirements: **Node.js ≥ 22** (22.13+ recommended) and **npm**; Git for the repository features. Docker, Java, .NET, Python, Go and Rust are only needed to run projects of that kind.

```bash
git clone https://github.com/tranphuc8a/project-management.git
cd project-management
./start.sh            # Windows: start.bat
```

Open <http://127.0.0.1:5180/>. The first run installs dependencies and builds the web bundle; later runs rebuild only when the sources changed.

| Command                 | What it does                                                  |
| ----------------------- | ------------------------------------------------------------- |
| `./start.sh`            | Production build served by `vite preview` (default, fastest). |
| `./start.sh --dev`      | Vite dev server with HMR, for development.                    |
| `./start.sh --rebuild`  | Production, forcing a fresh build.                            |
| `npm run dev` / `start` | Same as `--dev` / default, without the shell wrapper.         |

Data lives in `~/.local/share/dev-workspace-portal` (Linux) or `%APPDATA%\dev-workspace-portal` (Windows). Ports and limits are configurable through `DWP_*` environment variables — see the environment-variable table in the [quickstart](specs/001-developer-workspace-portal/quickstart.md) (Vietnamese).

## Platform support

| Platform       | Status                                                                                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux (Ubuntu) | Fully supported and tested (unit, integration and Playwright e2e).                                                                                                                     |
| Windows        | API, UI, executions, Git, Files and Backup run by design and the platform-independent test suites pass in CI. Processes and Ports return `501`; ConPTY terminals are not verified yet. |
| macOS          | Not verified.                                                                                                                                                                          |

Details and known gaps: [docs/13-ci-and-platform-notes.md](docs/13-ci-and-platform-notes.md).

## Security model

The portal is a **single-user, local tool**. It binds to `127.0.0.1` only, checks `Host` and `Origin`, uses a random `httpOnly`/`SameSite=Strict` session cookie, confines file access to allowed roots, never touches processes outside its own management without explicit acknowledgement, and encrypts secrets at rest. **Do not expose it to a network.** Reporting a vulnerability: see [SECURITY.md](SECURITY.md).

## Architecture

npm-workspaces monorepo, TypeScript throughout:

```
apps/server      Fastify API + WebSocket realtime
apps/web         React 19, Ant Design 6, TanStack Query, Vite 7
packages/contracts  zod schemas shared by server and web
packages/core       pure domain logic (state machines, DAG, scheduling)
packages/host       OS integration: processes, ports, PTY, Git
packages/storage    SQLite (node:sqlite) repositories and migrations
packages/modules    application services
```

Design documents live in [docs/](docs/) (start with [01-product-spec](docs/01-product-spec.md) and [02-architecture](docs/02-architecture.md)); current state is in [docs/STATUS.md](docs/STATUS.md).

## Development

```bash
npm install
npm run typecheck     # tsc --noEmit for every package
npm run lint          # ESLint + i18n ratchet
npm test              # Vitest (packages, server, web)
npm run build && npm run check:bundle
npm run test:e2e      # Playwright, isolated API/Vite ports and temp data dir
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for conventions and the pull-request flow, and [CHANGELOG.md](CHANGELOG.md) for release notes.

## License

[MIT](LICENSE) © 2026 Trần Văn Phúc
