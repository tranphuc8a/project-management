# Implementation Plan: Process, Port & Git Management

**Branch**: `004-process-port-git` | **Date**: 2026-11-15 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-process-port-git/spec.md`

## Summary

Three read-mostly views over live state, plus the control actions on top of them:

1. **Processes** — every process the portal started (executions, terminal shells) and all their
   descendants, as a tree with CPU/memory, with Stop/Kill/Restart; orphans (left behind by an ended
   execution or a backend restart) are recognized without ever claiming a reused PID.
2. **Ports** — all listening TCP ports with their holder, linked to projects; availability checks;
   a pre-start conflict check for actions that declare ports.
3. **Git** — repository status, history graph, commits, diffs, and the brief's full operation list
   through the real `git` CLI, with Git's native safety kept and destructive operations confirmed
   against a server-computed list of what would be lost.

The design drivers are Constitution I (never touch a process the portal cannot prove it owns,
except with explicit authorization) and the phase criterion "Git operations preserve repository
integrity". Breadth comes second.

## Technical Context

**Language/Version**: unchanged — TypeScript 5.x, Node.js ≥22.5 (backend); TypeScript 5.x +
React 18 (frontend).

**Primary Dependencies**: **no new dependencies**. Process data: PowerShell CIM on Windows
(long-lived session, research.md), `/proc` on Linux. Ports: `netstat` on Windows, `/proc/net/tcp*`
on Linux. Git: the `git` CLI (≥ 2.25). UI: the existing design system.

**Storage**: `node:sqlite`, same file. Additive columns only: `executions.process_pid`,
`process_started_at`, `orphan_check`; `actions.expected_ports_json` (data-model.md). Processes,
ports, and repository state are never stored.

**Testing**: Vitest — unit tests for parsers, tree/orphan logic, and graph layout; integration tests
against **real** processes, sockets, and Git repositories (temporary repos with a local bare remote
and hermetic Git config). Playwright for the three screens end to end.

**Target Platform**: Windows 10+ and Linux. Windows is verified on this machine; Linux has no test
environment here (same limitation as Phase 3) and will be documented as unverified unless one
becomes available.

**Performance Goals**: process/port views refresh every 3 s while open (SC-001: changes visible
within 5 s); first history page of a 10,000-commit repository within 2 s; 5,000-line diff without
freezing (SC-009).

**Constraints**: no periodic scanning while no view is open (SC-010); never terminate a process
without verifying PID + start time immediately beforehand; Git only via argv with `--` before
paths; no credential prompts or storage.

**Scale/Scope**: one developer; tens of managed processes, a few hundred system processes and
listening sockets, repositories up to tens of thousands of commits.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|---|---|---|
| I. Local-First & Non-Intrusive | PASS | Stop/Kill only for processes proven managed (PID + start time, re-checked right before acting). Unmanaged processes can be terminated only from the Ports screen with a separate explicit authorization (FR-020) — the constitution forbids *silent* termination, and the brief allows it with explicit authorization. Every Stop/Kill/Restart and every destructive Git operation needs confirmation; the server refuses without `confirm: true`. |
| II. Specification-Driven Development | PASS (one open gate) | The riskiest platform dependency — Windows process data without `wmic` — was researched before planning. Its cost on this machine could not be measured from this session, so it is the first implementation task and a stop-point (research.md). |
| III. Cross-Platform Host Abstraction | PASS | `ProcessHost` gains `snapshot()` and `terminateTree()`; `PortHost` (a Phase 1 stub) becomes real with `listListening()`. All OS commands (PowerShell, netstat, `/proc`, taskkill, signals) stay in `host/windows` and `host/linux`. Git is the same CLI on every OS and lives in `git/`, using the host's process spawning. |
| IV. Configurable Over Hardcoded | PASS | Expected ports are action configuration; no project or tool is special-cased. |
| V. Safety by Default (NON-NEGOTIABLE) | PASS | Git runs as argv with `--` before paths, ref names validated, values starting with `-` rejected (FR-039). The PowerShell session only ever receives the fixed built-in query, never developer input. Credentials are never prompted for or stored. All new endpoints are behind the Phase 3 Origin/Host guard. |
| VI. Reliable Process & Execution Lifecycle | PASS | Stopping an execution's process goes through the engine (ends Cancelled); orphans and restart recovery are reconciled against real OS state (FR-011/FR-012); reconciliation still never kills on its own. Executions, processes, terminal sessions, and Git operations stay distinct concepts. |
| VII. UX Quality as Acceptance Criterion | PASS | The four new screens (Processes, Ports, Repositories, Repository) reuse design-system primitives and define loading, empty, error, and "not available" (no Git / not a repository / owner unknown) states. |

No violations. Complexity Tracking is not needed.

## Project Structure

### Documentation (this feature)

```text
specs/004-process-port-git/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── processes-ports-api.md
│   └── git-api.md
└── tasks.md
```

### Source Code (repository root)

```text
backend/
├── src/
│   ├── host/
│   │   ├── types.ts                 # + ProcessInfo, snapshot(), terminateTree(); PortHost.listListening()
│   │   ├── windows/
│   │   │   ├── index.ts             # wires the pieces below
│   │   │   ├── cim-session.ts       # long-lived PowerShell session, idle shutdown (research.md)
│   │   │   └── netstat.ts           # netstat parsing (locale-independent)
│   │   └── linux/
│   │       ├── index.ts
│   │       ├── procfs.ts            # /proc process snapshot
│   │       └── proc-net.ts          # /proc/net/tcp* + fd inode mapping
│   ├── processes/                   # new
│   │   ├── tree.ts                  # snapshot → managed trees, PID-reuse guards, orphan classification
│   │   ├── sampler.ts               # 3 s sampling while subscribed; CPU % from deltas
│   │   ├── control.ts               # stop/kill/restart routing (engine / terminals / direct)
│   │   └── routes.ts
│   ├── ports/                       # new
│   │   ├── ports.ts                 # grouping, association, availability, suggestions
│   │   └── routes.ts
│   ├── monitor/ws-handlers.ts       # monitor.subscribe/unsubscribe → sampler
│   ├── git/                         # new
│   │   ├── runner.ts                # spawn git (argv, env), per-repo lock, cancel, streaming
│   │   ├── parsers.ts               # porcelain v2, log, diff, branches, stashes, remotes
│   │   ├── validate.ts              # paths, ref names, option-injection guards
│   │   ├── service.ts               # reads + operations + "what would be lost"
│   │   └── routes.ts
│   ├── executions/                  # + identity record, orphan_check, restart, port check, cancel force
│   ├── actions/                     # + expectedPorts
│   └── terminals/sessions.ts        # + terminate(sessionId) not tied to a connection
└── tests/
    ├── helpers/git-fixture.ts       # temp repos, bare remote, hermetic config
    ├── unit/                        # tree/orphans, cpu, netstat/procnet parsers, ports, git parsers, validate
    └── integration/                 # real snapshot, real sockets, stop/kill, restart recovery, sampler, git ops

frontend/
├── src/
│   ├── modules/
│   │   ├── processes/ProcessesScreen.tsx       # tree table + Stop/Kill/Restart
│   │   ├── ports/PortsScreen.tsx               # port table, availability check, terminate flows
│   │   ├── repositories/
│   │   │   ├── RepositoriesScreen.tsx          # projects that are repositories + Clone
│   │   │   ├── RepositoryScreen.tsx            # tabs: Changes · History · Branches · Stashes · Remotes
│   │   │   ├── ChangesPanel.tsx, HistoryPanel.tsx, CommitGraph.tsx, DiffViewer.tsx, …
│   │   │   └── confirmLoss.tsx                 # renders a 428 `willLose` as the confirmation dialog
│   │   └── executions/                         # + expected ports in ActionForm, port-conflict dialog
│   ├── state/monitor.ts                        # subscription-driven processes/ports store
│   ├── lib/graph-lanes.ts                      # branch-graph lane layout (pure, unit-tested)
│   └── api/                                    # + processes.ts, ports.ts, git.ts
└── tests/
    ├── unit/                                   # graph lanes, monitor store
    └── e2e/                                    # processes-and-ports.spec.ts, repository.spec.ts
```

**Structure Decision**: `processes/`, `ports/`, and `git/` are separate backend modules — three
distinct concepts with different sources of truth (OS process table, OS socket table, Git). Ports
depend on processes (managed/unmanaged comes from the process trees); Git depends on neither. OS
specifics stay in `host/`. The Phase 1 sidebar already has Processes, Ports, and Repositories
destinations; their placeholders are replaced.

## Complexity Tracking

*No Constitution Check violations — table intentionally omitted.*

## Post-Design Constitution Re-Check

Re-evaluated after data-model.md, contracts/, and quickstart.md: no new violations. Two choices
were made specifically for Principle I: process actions carry PID **and** start time and are
re-verified before acting, and "what would be lost" for destructive Git operations is computed by
the server (`428 willLose`) rather than trusted from the client. Gate: **PASS**, with the Windows
process-data measurement as the one open item, scheduled first.
