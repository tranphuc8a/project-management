# Phase 4 Quickstart & Validation Guide

## Prerequisites

Same as Phase 3 (`specs/003-execution-terminal-engine/quickstart.md`), plus Git 2.25 or newer on
`PATH` (`git --version`). No new npm dependencies.

## Windows process-information probe

The planning gate is closed: task T004 measured it on the development machine (research.md
"Findings during implementation"). The probe below measures the same query on another machine.
Run in a terminal:

```text
powershell -NoProfile -NonInteractive -Command '$s=[Diagnostics.Stopwatch]::StartNew(); $p=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,CreationDate,KernelModeTime,UserModeTime,WorkingSetSize; $j=$p | ConvertTo-Json -Compress; $p.Count; $s.ElapsedMilliseconds; [int]((Get-Date) - (Get-Process -Id $PID).StartTime).TotalMilliseconds'
```

It prints three numbers: process count, milliseconds for the query plus JSON, and milliseconds
since PowerShell started (startup + query). Expected: the second well under 1,000; the gap between
the second and third is the startup cost a long-lived session avoids.

## Validation scenarios

Each maps to a spec.md success criterion; exact shapes are in `contracts/`.

1. **Process tree (SC-001)**: create an action running `node -e` that spawns a child `node` that
   idles, run it, open Processes; the parent and child appear within 5 s, nested, with project,
   execution, PID/parent PID, command line, start time, uptime. Stop the action; both disappear
   within 5 s.
2. **Terminal processes**: open a terminal tab, run a long `ping`; the shell and `ping` appear under
   that terminal.
3. **CPU/memory (SC-002)**: run a busy-loop action; compare CPU % and memory with Task Manager
   (Windows: compare memory with `tasklist /FI "PID eq <pid>"`, which is the same working-set
   figure) or `ps -o %cpu,rss -p <pid>` (Linux).
4. **Stop vs Kill vs Restart**: Stop the child only — the action keeps running; Kill the root — the
   execution ends Cancelled; Restart — a new execution starts. Confirm each through the OS.
5. **Orphan after main process exits (FR-012)**: an action whose `node -e` starts a detached child
   and exits 0; the child is listed as orphaned under that execution; Stop it.
6. **Recovery after backend restart (SC-004)**: start a long-running action, stop the backend
   process directly (not via Cancel), start it again; the process is listed as orphaned with its
   project and the (now Failed) execution.
7. **PID reuse is not claimed (SC-004)**: covered by an integration test that records an execution
   with a live PID but a start time 1 hour off — the process must not be listed.
8. **Ports (SC-005)**: run an action that listens on a port, and separately a `node` HTTP server
   started from a normal terminal outside the portal; both ports appear, the first linked to its
   project and execution, the second unmanaged. Compare PIDs with `netstat -ano` / `ss -ltnp`.
9. **Pre-start conflict (SC-006)**: give a second action `expectedPorts` containing the occupied
   port; Run it — a warning names the holder and offers free ports before anything starts; "Start
   anyway" runs it.
10. **Unmanaged termination needs authorization (SC-003)**: on the unmanaged port, Terminate asks
    for the explicit "not started by the portal" authorization; cancelling leaves it running.
11. **No background scanning (SC-010)**: with Processes and Ports closed, the backend runs no
    snapshot (checked by an integration test on the sampler, and on Windows by no `powershell.exe`
    child of the backend after its idle timeout).
12. **Repository view (SC-007)**: in a scratch repository with staged, unstaged, untracked,
    renamed, and conflicted files and an upstream that is ahead and behind, the portal's status
    matches `git status --porcelain=v2 --branch`.
13. **History and diffs (SC-009)**: on a generated 10,000-commit repository, the first history page
    appears within 2 s; a 5,000-line diff opens without freezing.
14. **Everyday operations**: against a local bare remote — stage, commit, push, branch, switch,
    stash/apply, pull, delete a merged branch; `git` agrees after each step.
15. **Integrity (SC-008)**: hard reset with local changes, force delete of an unmerged branch,
    stash drop, and force push all refuse without confirmation and list what would be lost; force
    push is refused by Git when the remote moved after confirmation.
16. **Conflicts**: a conflicting merge lists the files; Abort restores the previous state;
    resolving, marking resolved, and Continue completes it.

## Automated coverage

- **Backend unit**: snapshot → tree building with PID-reuse guards; orphan classification
  (Windows parent-PID window, Linux process group); CPU % from two samples; netstat and
  `/proc/net/tcp` parsers (including translated netstat output); port grouping, availability, and
  suggestions; Git parsers (porcelain v2, log, diff, branches, stashes); argument validation.
- **Backend integration (real OS, real Git)**: host snapshot finds a spawned process tree with
  correct parents and start times; a real listening socket is attributed to the right PID;
  stop/kill/terminate-by-port against real trees; restart reconciliation with a real surviving
  process; the sampler stops when unsubscribed; every Git operation against temporary repositories
  with a local bare remote (hermetic Git config).
- **Frontend unit**: branch-graph lane layout; process tree view state; monitor subscription store.
- **End-to-end**: Processes shows and stops a running action's tree; Ports shows its port; the
  repository view commits a change and shows it in history.

## Validation results (2026-11-15)

**Platform**: Windows 10 Pro 19045, Node 24, Git 2.53. **Linux was not validated** — no Linux
environment was available. The Linux adapters (`host/linux/procfs.ts`, `proc-net.ts`, process-group
termination) compile and their parsers are unit-tested against sample `/proc` text, but they have
never run against a real `/proc`.

**Automated** — all green: backend 225 tests (41 files; real processes, sockets, PTYs and Git
repositories with a hermetic Git configuration), frontend 34 unit tests, 7 Playwright scenarios
on isolated servers (their own ports and data folder).

| # | Result |
|---|--------|
| 1 | Pass — integration test (parent + child nested, owner, figures) and end-to-end (the action's process linked to its project under Processes). |
| 2 | Pass — integration test: a real PowerShell shell, and the command running in it, under its terminal; Stop closes the session and the command. |
| 3 | Partly — CPU % from two samples is unit-tested and memory is reported; **not compared by hand against Task Manager or `tasklist`**. |
| 4 | Pass — integration tests: stopping a child leaves the action running; Kill ends it Cancelled with nothing left; Restart starts a new execution. |
| 5 | Pass — integration test (Windows: a detached child, since children sharing the parent's console end with it). |
| 6 | Pass — integration test with a real live process and an execution row left `running` (reconcile + the startup look). Not tried by killing a real backend by hand. |
| 7 | Pass — integration test: same PID, start time an hour off → not listed, not stoppable, check cleared. |
| 8 | Pass — integration tests (owner PID from netstat, managed vs not) and end-to-end. |
| 9 | Pass — integration test (409 before anything is spawned, no execution row, "start anyway") and end-to-end (the dialog names the stranger and offers free ports). |
| 10 | Pass — integration test: 403 without authorization (process still alive), wrong port 409, then exactly that process terminated. |
| 11 | Pass — sampler unit test (nothing sampled without subscribers; stops after the last). Two deliberate single looks exist: at startup for the orphan check, and when a browser connects. |
| 12 | Pass — integration tests against real repositories (staged, unstaged, untracked, renamed with spaces, conflicted, detached, unborn, ahead/behind) and end-to-end. |
| 13 | Pass for history: the first page of a generated 10,000-commit repository in 256 ms. The 10,000-line diff cut is tested; **a 5,000-line diff was not timed in the browser**. |
| 14 | Pass — integration tests (stage/unstage/commit, push and pull through a bare remote, blocked switch keeps changes, branches, stash, remotes, clone) and end-to-end (change → diff → stage → commit → history). |
| 15 | Pass — integration tests: hard reset, reset dropping commits, branch delete, stash drop, remote removal all refused without confirmation listing what would be lost; a force push with a stale lease is refused by Git and the remote keeps the other commit. |
| 16 | Pass — integration tests: conflicting merge lists the files; Abort restores HEAD and files; markers left in a file need confirmation; Continue makes the merge commit. Conflicting rebase + Abort too. |

**Also measured**: process snapshots on this machine take 0.2–1.8 s once running and 3–9 s cold
(up to ~16 s while the whole test suite runs in parallel); after the warm-up the Processes view
opens in ~1 s (it took ~11 s before). Checked visually in a real browser at 1440×900: Processes,
Ports, Repositories, and a repository's Changes, History (graph across a merge) and Branches.

**Bugs found during implementation and validation, all fixed** (details in research.md
"Findings during implementation"): `taskkill /T` could reach unrelated processes (latent since
Phase 3); a cold process-information session delayed the first view and the killing of an
action's children; Git waited on an invisible `SSH_ASKPASS` prompt; a reset could drop a commit
without confirmation (`--exclude` pattern); deleting a merged branch did not ask; credentials in
Git output, remote URLs and command lines were shown unmasked; the Terminals page was squeezed by
the bottom panel; the end-to-end tests used the developer's own servers, database and settings.

**Known limitations**:
- Linux unverified (above).
- If no process snapshot can be taken (PowerShell unavailable or blocked), Windows Cancel/Stop
  terminates the action's own process only; its children are left running rather than guessed at.
  Behaviour under PowerShell Constrained Language Mode or AppLocker was not tested.
- On Windows, Stop is in practice a forced kill for console programs (they cannot be asked to exit
  from outside their console).
- Orphans: on Linux a process that leaves the action's process group (`setsid`, daemons) is not
  found; on Windows a grandchild whose parent exited before any snapshot saw it is not attributed.
- Restart is offered only for running action processes, not for orphans.
- Secret masking works by pattern; it narrows leaks, it does not guarantee none.
- Out of scope, as specified: interactive rebase, hunk staging, submodules, LFS, an in-portal
  conflict editor, UDP.
