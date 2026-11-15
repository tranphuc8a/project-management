# Phase 4 Quickstart & Validation Guide

## Prerequisites

Same as Phase 3 (`specs/003-execution-terminal-engine/quickstart.md`), plus Git 2.25 or newer on
`PATH` (`git --version`). No new npm dependencies.

## Windows process-information probe (research.md, open gate)

Measures what the Windows adapter's query costs on a given machine. Run in a terminal:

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

## Validation results

*Recorded at the end of implementation (tasks.md final task).*
