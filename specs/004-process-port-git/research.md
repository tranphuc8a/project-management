# Phase 0 Research: Process, Port & Git Management

## Windows process information (the risky one)

- **Need**: for every process — PID, parent PID, name, command line, creation time, CPU time,
  memory. Parent PID and creation time are required, not optional: they are how descendants are
  found (FR-003) and how a reused PID is told apart (FR-010).
- **Findings on this machine** (Windows 10 22H2, Node 24):
  - Node has no API for listing processes.
  - `tasklist /FO CSV` took **840 ms** and has no parent PID, command line, or creation time.
  - `wmic process` has everything, but Microsoft deprecated it and newer Windows 11 releases ship
    without it by default. Building on it would break on current machines.
  - `Get-CimInstance Win32_Process` (PowerShell 5.1, present on every supported Windows) has every
    field, needs no admin rights (command lines of other users' processes come back empty), and
    is what `wmic` was a front end for.
- **Decision**: the Windows adapter reads processes through **one long-lived PowerShell process**
  (`powershell.exe -NoLogo -NoProfile -NonInteractive -Command -`) that the backend writes a fixed,
  built-in query to on stdin and reads one JSON document back per request. It is started on first
  use and stopped after 30 s without requests, so it costs nothing when no process or port view is
  open (FR-004, SC-010). Output encoding is forced to UTF-8 at session start, so non-ASCII command
  lines survive.
- **Rationale**: starting PowerShell costs several hundred milliseconds of CPU; doing that every
  3 s while a view is open would make the portal itself a noticeable load. A long-lived session
  pays that once. Only the fixed query text is ever written to it — never developer input — so it
  is not a shell-injection surface (Constitution V).
- **Alternatives considered**: `systeminformation` (npm) — pure JS, but on Windows it also drives
  PowerShell, so it adds a large dependency without removing the mechanism; a native addon or a
  bundled helper `.exe` — native build and binary-trust risk, the exact problem Phase 1 hit;
  spawning PowerShell per snapshot — simpler, rejected for CPU cost (to be confirmed by the probe
  below).
- **Verification status — OPEN, gate before implementation**: this session cannot launch
  `powershell.exe` directly, so the query's real cost on this machine is not yet measured. The
  first foundational task (tasks.md) is an integration test of this adapter against real
  processes; if it is too slow or fails, implementation stops there and the alternatives above
  are revisited. A manual probe the developer can run is in quickstart.md.

## Linux process information

- **Decision**: read `/proc` directly: `/proc/<pid>/stat` (parent PID, process group, start time,
  CPU ticks), `/proc/<pid>/cmdline`, `/proc/<pid>/comm`, `/proc/<pid>/status` (`VmRSS`), plus
  `/proc/stat` (`btime`) and the clock-tick rate (`getconf CLK_TCK`, read once) to turn start
  ticks into a wall-clock time. No dependency and no process spawned per snapshot.
- **Alternatives considered**: parsing `ps` output — locale- and version-dependent and an extra
  process every few seconds, for data `/proc` gives directly.

## Process identity and PID reuse (FR-010)

- **Decision**: a process is identified by **PID + start time**. Every action/stop/kill request
  carries both; the backend re-reads the process immediately before acting and refuses if the
  start time no longer matches ("process has exited").
- Executions get a permanent identity record: the PID and the wall-clock time at spawn are stored
  on the execution row and, unlike the existing live-only `pid` column, are never cleared. A
  process matches an execution's record if its PID is equal and its OS start time is within
  **2 s** of the recorded spawn time (OS start time and the spawn call are milliseconds apart;
  Linux's boot-time base only has one-second precision).
- **Why not the existing columns**: `executions.pid` is set to null when the execution ends and at
  startup reconciliation (Phase 3), and `started_at` is not the process start time — for an action
  with pre-steps it is set before the steps run, possibly minutes before the main process starts.

## Finding descendants and orphans (FR-003, FR-011, FR-012)

- **Live trees**: from one snapshot, descendants of a managed root are found by walking parent
  PIDs. A process only counts as a child if it started **after** its parent; otherwise its parent
  PID refers to an earlier, dead process whose PID was reused (Windows does not re-parent, so
  stale parent PIDs are common there).
- **Orphans** — processes left behind after the root ended (normally, by crash, or because the
  backend restarted):
  - **Windows** keeps the dead parent's PID as the parent PID, so survivors of an ended execution
    are processes whose parent PID is the recorded root PID and whose start time lies between the
    root's spawn time and the execution's end time (+2 s). The end-time bound excludes children
    of an unrelated process that later reused the root's PID.
  - **Linux** re-parents orphans to init, but they keep the **process group** Phase 3 created
    (`detached: true` makes the root a group leader, PGID = root PID). Linux never hands out a PID
    equal to a process group that still has members, so "PGID = recorded root PID and started after
    the root" is exact. Processes that deliberately leave the group (`setsid`, daemons) are not
    tracked — a documented limitation.
- **When the check runs**: every execution that spawned a process is flagged "orphan check pending"
  when it ends and when startup reconciliation fails it. Each process snapshot (while a view is
  open, and once at backend startup) evaluates all pending flags: survivors are listed as orphaned,
  and the flag is cleared once nothing survives. This finds orphans without any periodic scanning
  when nobody is looking (FR-004).
- **Terminal sessions** are not persisted (Phase 3). After a backend restart their shells are gone
  (closing the PTY ends them); anything a shell started in the background is not recovered —
  documented limitation.

## CPU and memory (SC-002)

- **CPU** is the change in total CPU time (user + kernel) between two snapshots divided by elapsed
  time and the number of logical CPUs: **percent of the whole machine**, the way Windows Task
  Manager shows it. The first snapshot after opening a view has no CPU value yet ("—").
- **Memory** is the working set (Windows `WorkingSetSize`) / resident set (Linux `VmRSS`) — the
  same figure `tasklist` "Mem Usage" and `ps -o rss` report, which is what SC-002 is checked
  against. (Task Manager's default column is private working set, a different number.)

## Stop vs Kill

- **Linux**: Stop sends SIGTERM to the subtree (the process group for execution roots), waits up to
  3 s, then SIGKILL. Kill sends SIGKILL immediately.
- **Windows**: Stop runs `taskkill /T /PID <pid>` without `/F`, which asks windowed programs to
  close; console programs (node, java, python) cannot be asked this way from outside their console,
  so Windows refuses and Stop escalates to `/F` — in practice Stop is a forced kill for console
  programs. Delivering Ctrl+C to another console would need a native helper; rejected for now and
  documented.
- Stopping or killing an **execution's own process** goes through the engine's existing cancel
  path (extended with a force flag), so the execution ends Cancelled exactly as from the execution
  views (FR-008). A **terminal shell** is closed through the terminal session registry. Only
  descendants and orphans are terminated directly by PID (after re-verifying identity).

## Ports

- **Windows**: `netstat -ano -p TCP` and `-p TCPv6` — built in, **128 ms** here, and shows owning
  PIDs without admin rights. Listening sockets are recognized by a foreign address of `0.0.0.0:0` or
  `[::]:0`, **not** by the `LISTENING` text, because netstat translates the state name on
  non-English Windows.
- **Linux**: `/proc/net/tcp` and `/proc/net/tcp6` (state `0A` = listen) give socket inodes; the
  owning PID comes from matching `socket:[inode]` links under `/proc/<pid>/fd`. Only the
  developer's own processes are readable without root, so other owners show as unknown (FR-014).
- **Availability** is answered from the same snapshot: a port is taken if any listening socket uses
  it on any address. Test-binding the port was rejected: it briefly occupies the port, and on
  Windows binding `0.0.0.0` can succeed while another process holds `127.0.0.1` on the same port.
- **Suggested alternatives**: the first three ports above the requested one (skipping below 1024)
  with no listener.
- **Extensibility (FR-021)**: every socket record carries `protocol: "tcp"`; adding UDP means adding
  a source, not changing the record or its consumers.

## Updates while a view is open (FR-004, SC-010)

- **Decision**: the client subscribes over the existing WebSocket (`monitor.subscribe` with
  `processes` and/or `ports`). While any connection is subscribed, the backend takes a snapshot every
  **3 s** and sends it only to subscribers. Subscriptions end on unsubscribe or disconnect; with
  none left, sampling stops (and the Windows PowerShell session exits after its idle timeout).
- One snapshot feeds both views, because the ports view needs process names and managed/unmanaged
  status anyway.
- **Alternatives considered**: REST polling from the browser — works, but each open tab would drive
  its own scans; the subscription lets one sampler serve all of them and stop cleanly.

## Port conflicts before starting an action (FR-017)

- **Decision**: actions get an optional `expectedPorts` list. `POST /api/actions/:id/trigger` checks
  them (one port snapshot) before creating the execution; if any is taken it returns `409` with
  `code: "port-conflict"`, the holders, and suggestions. The frontend shows that in a dialog with
  "Start anyway", which re-sends the trigger with `ignorePortConflicts: true`.
- The check is server-side so every entry point (Run, Re-run, Restart) gets it. The existing
  duplicate-in-progress `409` gains `code: "duplicate-in-progress"` so the two can be told apart.

## Git: CLI, not a library

- **Decision**: run the `git` executable (argv arrays, no shell). Installed here: 2.53. Minimum
  supported: **2.25** (needs `switch`/`restore` 2.23, `--no-optional-locks` 2.15,
  `status --porcelain=v2` 2.11). Checked once with `git --version`; older or missing Git shows an
  explanation (FR-026).
- **Rationale**: "preserve Git's native behavior" (brief, FR-035) is only fully true when Git itself
  does the work — hooks, the developer's config, credential helpers, line-ending rules.
  `isomorphic-git` lacks rebase, cherry-pick, and stash and reimplements the rest; `simple-git` is a
  thin wrapper over the same CLI, adding a dependency for argument plumbing done here in a few
  lines. Phase 2 already reads `.git` directly for detection; this phase is the first to run Git.
- **Parsing** uses machine formats only, never translated messages: `status --porcelain=v2 -z
  --branch`, `log` with `%x00`/`%x1e`-separated fields, `for-each-ref --format`, `stash list` with a
  format, `diff` unified patches (`--no-color --no-ext-diff`). In-progress operations are detected
  from the files Git leaves in its directory (`MERGE_HEAD`, `rebase-merge/`, `rebase-apply/`,
  `CHERRY_PICK_HEAD`, `REVERT_HEAD`), not from message text.

## Git: environment and safety

- `GIT_TERMINAL_PROMPT=0` — there is no terminal to answer a username prompt; Git fails with its
  own message instead of hanging (FR-038). Credential helpers still run; a helper that opens its
  own sign-in window (Git Credential Manager) is Git's native behavior.
- `GIT_EDITOR=true` and `GIT_SEQUENCE_EDITOR=true` plus `--no-edit` where supported, so merge,
  revert, and `rebase --continue` never wait for an editor nobody can see.
- Read-only commands use `--no-optional-locks`, so the portal's status refreshes never fight with
  the developer's own Git or editor over `index.lock` (FR-037). Lock files are never deleted.
- **Option injection (FR-039)**: paths always come after `--`; branch names are checked with
  `git check-ref-format --branch`; refs, remote names, and URLs starting with `-` are rejected;
  file paths must be relative and stay inside the repository after normalization.
- **Destructive operations (FR-036)** require a `confirm: true` flag server-side, and the
  confirmation dialog lists what will be lost (files from `status`, commits from `log
  <upstream>..<branch>`). Force push always uses `--force-with-lease=<branch>:<sha>` with the
  remote-tracking SHA the developer saw when confirming — plain `--force-with-lease` would be
  defeated by the portal's own background fetches.
- **One operation per repository** (FR-037): an in-memory lock keyed by the repository's top-level
  path (lower-cased on Windows); a second request gets `409`.
- **Long operations** (clone, fetch, pull, push) run with `--progress` and stream output to the
  requesting views over the WebSocket; they can be cancelled (process-tree termination). A cancelled
  clone leaves its folder in place and says so.
- **Considered and not done**: forcing `core.fsmonitor=false` / `core.hooksPath` off for hardening.
  The portal only runs Git in directories the developer imported as projects — the same trust as
  their own terminal or editor running Git there — and overriding those settings would change
  Git's native behavior (hooks are part of committing).

## Git views

- **History** pages of 100 commits (`git log --topo-order --skip`); the branch graph's lanes are
  computed in the browser from each commit's parent list. `--topo-order` walks the whole history
  before printing the first page; for 10,000 commits that is expected to stay well under the 2 s
  target (SC-009) — to be measured by a test on a generated repository, not assumed.
- **Diffs** are parsed on the backend into files → hunks → lines; binary files are flagged; a patch
  over 1 MB or 10,000 lines is truncated with a notice (FR-025).
- **Conflicts** (FR-034): conflicted files are listed from status; the developer resolves them in
  their editor or the portal's terminal and marks each resolved (stage — the portal warns if the
  file still contains conflict markers), then Continue or Abort. Continue is Git's own
  `--continue`, which refuses while unresolved files remain — the portal does not stage anything
  on its own.

## New dependencies

None. Process, port, and Git access use OS tools, `/proc`, and the `git` CLI; the UI uses the
existing design system.

## Findings during implementation

Discovered while building and verifying on Windows; each changed the design above.

### The Windows gate: measured (T004)

The process query works and is correct (parent PIDs, start times, command lines, CPU time,
memory). On this machine, with ~290 processes, the first snapshot took 3–9 s (PowerShell plus
Windows' management service starting cold; up to 16 s while the whole test suite ran in
parallel), and later ones 0.2–1.8 s (up to ~6 s under that same load). The gate (warm under 1 s)
was met when measured. Two adjustments followed:

- When a browser connects, the backend takes one look in the background, so the Processes view
  opens in ~1 s instead of ~11 s. One look per connection, never repeated on its own (SC-010).
- While a process the portal started is running, the session is kept ready, so Cancel and Stop
  never wait for a cold start; idle sessions close after 5 minutes (30 s was too short to help).

### `taskkill /T` can kill unrelated processes

`taskkill /T` walks the tree by parent PID alone. On this machine 18 of 280 processes had a dead
parent, and in 2 cases that parent PID already belonged to a newer process — exactly the case
where `/T` on our process would also kill a stranger. This was latent in Phase 3's cancel.
Windows termination now kills the process the portal spawned at once (its PID is ours while Node
holds its handle) and then exactly the processes a snapshot shows it started — named as parent
*and* started after it and before it was killed (`startedBy` in `host/process-tree.ts`), with a
second pass for children started mid-kill. If no snapshot can be taken at all, only the action's
own process is terminated; its children are left rather than guessed at.

### Children sharing a console end with their parent (Windows)

A child that shares its parent's console exits when the parent does; only a detached child (its
own console) outlives the action. Real leftovers on Windows are therefore detached processes —
background servers, `start`-ed programs — and those are what the orphan rules find.

### Git can prompt through SSH_ASKPASS

With `GIT_ASKPASS` unset, Git falls back to `SSH_ASKPASS` for credentials, and this environment
had it set: a fetch that needed credentials waited on a prompt window nobody could see. The
runner now removes both askpass variables and blanks `core.askPass`; `GIT_TERMINAL_PROMPT=0`
alone was not enough. Credential helpers (Git Credential Manager) still run.

### `--exclude` for `--branches` is relative

"Commits a reset would leave unreachable" excluded the current branch with
`--exclude=refs/heads/main`, which Git silently ignores for `--branches` (it wants `main`). The
branch then counted as keeping its own commits, the list was empty, and a reset dropped a commit
without confirmation. Found by the integration test, fixed, and the test stays.

### Branch delete always asks

The constitution lists branch delete among destructive operations. The first version asked only
when the branch had commits no other branch has; deleting now always needs confirmation, which
names the branch and lists any such commits (`-D` is used only for commits the developer was just
shown).

### Secrets in output

Git prints remote URLs — embedded tokens included — in errors and in `remote -v`; process command
lines often carry `--password=…`. `security/redact.ts` masks both before anything leaves the
backend (Constitution V). It works by pattern, so it narrows leaks rather than guaranteeing
none.

### End-to-end tests depended on the developer's own setup

The browser tests reused the developer's running dev servers and therefore their database and
saved UI settings: a bottom panel saved at 575 px left 73 px for the page, xterm (correctly)
stopped painting off-screen output, and three tests failed. They now run their own backend and
frontend on separate ports with a separate data folder (`DWP_DATA_DIR`), and a test that fails
midway still removes what it started. The same investigation found a real UI bug: on the
Terminals page the bottom panel kept its full height just to say the terminals were elsewhere.
