# Feature Specification: Process, Port & Git Management

**Feature Branch**: `004-process-port-git`

**Created**: 2026-11-15

**Status**: Draft

**Input**: User description: "Start phase 4" — scoped to prompt.md section 8 Phase 4 (Process,
Port & Git Management) and the modules it draws on: MODULE 04 (Process Management), MODULE 05
(Port Management), and MODULE 06 (Repository & Git Management). Phase acceptance criteria from the
brief: managed processes are accurately tracked; ports are correctly associated with processes;
Git operations preserve repository integrity. Workspaces, workflows, the dashboard, the file
explorer, and notifications are later phases.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See and control everything the portal is running (Priority: P1)

A developer opens the Processes screen and sees every process the portal started — each running
action and each terminal shell, plus every child process those started — with its PID, parent
PID, name, command line, project, execution or terminal it belongs to, CPU and memory use, start
time, uptime, and status. Processes are shown as a tree, so a dev server's worker processes appear
under the dev server. From here the developer can stop a process gracefully, kill it outright, or
restart an action's process.

**Why this priority**: the portal already starts real processes (Phase 3); until the developer can
see all of them, including the children they spawn, and control them in one place, they cannot
trust the portal with long-running services. Everything else in this phase (ports, orphans)
builds on knowing which processes are the portal's.

**Independent Test**: run an action whose command starts a child process that keeps running, and
open a terminal tab that runs a long command; confirm both trees appear with correct parent/child
structure, project and execution/terminal association, and changing CPU/memory figures; stop one
and kill the other's child, and confirm via the OS that exactly those processes are gone.

**Acceptance Scenarios**:

1. **Given** an action is running a command that has started a child process, **When** the
   developer opens the Processes screen, **Then** both appear, the child nested under its parent,
   each with PID, parent PID, name, command line, project, execution, CPU, memory, start time,
   uptime, and status.
2. **Given** a terminal tab is open, **When** the developer opens the Processes screen, **Then** the
   shell and any command running inside it appear, associated with that terminal.
3. **Given** a running managed process, **When** the developer chooses Stop and confirms, **Then**
   the process (with its children) is asked to exit and, if it has not exited within a grace
   period, is forcefully terminated; if it was an action's process, that execution ends as
   Cancelled.
4. **Given** a running managed process, **When** the developer chooses Kill and confirms, **Then**
   it and its children are terminated immediately.
5. **Given** a process that belongs to an action's execution, **When** the developer chooses
   Restart and confirms, **Then** the current run is stopped and the action runs again as a new
   execution.
6. **Given** a child process exits while the screen is open, **When** the next refresh happens,
   **Then** it disappears from the tree (or shows as exited) without a manual reload.

---

### User Story 2 - Don't lose track of processes after a restart or a crash (Priority: P2)

A developer's backend restarts (crash, update, reboot of the portal only) while a dev server it
started is still running, or an action's main process exits but leaves a child behind. The portal
recognizes these processes as its own leftovers, marks them as orphaned, and lets the developer
stop them — while never mistaking an unrelated process that happens to reuse the same PID for one
of its own.

**Why this priority**: the brief requires recovery of process tracking after a backend restart and
orphan detection, and the constitution requires reconciliation against real OS state. Without it,
a restart leaves invisible processes holding ports, which is exactly the problem this phase is
meant to solve.

**Independent Test**: start a long-running action, stop the backend without cancelling it, start
the backend again, and confirm the still-running process is listed as orphaned with its original
project and execution; then confirm a process that merely has the same PID (simulated) is not
claimed.

**Acceptance Scenarios**:

1. **Given** an action's process was running when the backend stopped, **When** the backend starts
   again and the process is still alive, **Then** it appears in the Processes screen marked as
   orphaned, still associated with its project and its (now Failed) execution, and the developer
   can stop or kill it.
2. **Given** an execution's recorded PID now belongs to a different, unrelated process, **When**
   the backend starts, **Then** that process is not listed as managed and cannot be stopped from
   the managed list.
3. **Given** an action's main process exits while one of its children keeps running, **When** the
   portal next refreshes, **Then** the surviving child is listed as orphaned under that execution
   rather than silently dropped.
4. **Given** an orphaned process, **When** the developer stops it, **Then** it is terminated the
   same way as any managed process, after confirmation.

---

### User Story 3 - Know what is listening on which port and avoid conflicts (Priority: P3)

A developer opens the Ports screen and sees every TCP port in use on the machine, with the process
holding it (PID, name, and — when it is the portal's — project and execution). They can check
whether a specific port is free, open a local service in the browser, and stop the portal-managed
process holding a port. When an action is set up to use specific ports, starting it while one of
them is taken warns the developer first, names the process holding it, and suggests free
alternatives.

**Why this priority**: "port already in use" is one of the most common reasons a dev server fails
to start, and the cause is usually a process the developer forgot about. This builds on US1/US2:
a port can only be "correctly associated" once the portal knows which processes are its own.

**Independent Test**: start an action that listens on a port, and separately start an unrelated
process listening on another port; confirm both ports appear with correct owners (the first linked
to its project and execution, the second marked as not managed); declare the occupied port on a
second action and confirm starting it warns before any process is spawned and offers alternatives.

**Acceptance Scenarios**:

1. **Given** processes are listening on TCP ports, **When** the developer opens the Ports screen,
   **Then** each listening port is shown with its address, protocol, PID, process name, and — for
   ports held by managed processes — the project and execution.
2. **Given** a port number, **When** the developer checks its availability, **Then** they are told
   whether it is free, and if not, which process holds it.
3. **Given** an action configured with expected ports, one of which is occupied, **When** the
   developer starts that action, **Then** they are warned before any process is started, shown the
   occupying process, and offered at least one free alternative port; they can cancel or start
   anyway.
4. **Given** a port held by a managed process, **When** the developer chooses to stop it and
   confirms, **Then** that process (and its children) is terminated and the port is shown free on
   the next refresh.
5. **Given** a port held by a process the portal does not manage, **When** the developer chooses to
   terminate it, **Then** they must explicitly authorize terminating a process the portal did not
   start, with the process named in the confirmation; it is never terminated otherwise.
6. **Given** a listening port on the local machine, **When** the developer chooses Open, **Then**
   the corresponding local URL opens in a new browser tab.

---

### User Story 4 - See a repository's state, history, and changes (Priority: P4)

For a project that is a Git repository, a developer sees its current branch, whether it is ahead
of or behind its upstream, and its working-tree status (staged, unstaged, untracked, and
conflicted files). They browse commit history with a branch graph, open a commit to see its
details and changed files, and view diffs for working-tree changes, staged changes, and any
commit.

**Why this priority**: reading repository state is the foundation every Git operation relies on —
the developer must see what will be affected before they commit, pull, or reset. It is also
entirely read-only, so it carries no integrity risk.

**Independent Test**: on a test repository with commits on two branches, staged, unstaged,
untracked, and conflicted files, confirm the branch, ahead/behind counts, file statuses, history
graph, commit details, and diffs all match what Git itself reports for the same repository.

**Acceptance Scenarios**:

1. **Given** a project that is a Git repository, **When** the developer opens its repository view,
   **Then** the current branch (or detached commit), upstream, ahead/behind counts, and every
   changed file with its status are shown.
2. **Given** a repository with history, **When** the developer opens the history, **Then** commits
   are listed newest first with author, date, message, and a branch graph showing merges and
   branch points, loading more as they scroll.
3. **Given** a commit in the history, **When** the developer opens it, **Then** its full message,
   author, committer, dates, parents, and changed files are shown, and each file's diff can be
   opened.
4. **Given** a modified file in the working tree, **When** the developer opens it, **Then** a diff
   shows the added and removed lines; binary files are reported as binary rather than rendered.
5. **Given** the repository is in the middle of a merge or rebase with conflicts, **When** the
   developer opens it, **Then** the in-progress operation and the conflicted files are clearly
   flagged.
6. **Given** the project directory is not a Git repository, or Git is not installed, **When** the
   developer opens the repository view, **Then** a clear explanation is shown instead of an error.

---

### User Story 5 - Do everyday Git work without leaving the portal (Priority: P5)

A developer stages and unstages files, writes a commit, fetches, pulls, pushes, creates, switches,
and deletes branches, stashes and re-applies changes, manages remotes, and clones a repository
into a new project — and sees each operation's progress and Git's own messages.

**Why this priority**: this is the bulk of daily Git use. It comes after US4 because every one of
these operations needs the status view to show its effect, and it comes before US6 because these
operations are frequent and mostly non-destructive.

**Independent Test**: on a test repository with a local bare "remote", stage and commit a change,
push it, create and switch to a branch, stash a change and re-apply it, pull a commit made
directly in the remote, and delete a merged branch; confirm after each step that Git itself
reports the expected state.

**Acceptance Scenarios**:

1. **Given** changed files, **When** the developer stages some, writes a message, and commits,
   **Then** exactly the staged changes are committed and the status and history update.
2. **Given** a repository with a remote, **When** the developer fetches, pulls, or pushes, **Then**
   progress and Git's output are shown live, and on failure (e.g. rejected push, authentication
   needed) Git's message is shown and nothing is forced.
3. **Given** uncommitted changes that would be overwritten by switching branches, **When** the
   developer switches, **Then** Git's refusal is shown and nothing is discarded.
4. **Given** a branch that is not fully merged, **When** the developer deletes it, **Then** they
   must confirm a forced delete that names the branch and states its unmerged commits will be
   lost.
5. **Given** uncommitted changes, **When** the developer stashes them and later applies the stash,
   **Then** the changes return; dropping a stash requires confirmation.
6. **Given** a repository URL and a target folder, **When** the developer clones it, **Then** the
   repository is cloned with live progress and offered for import as a new project.
7. **Given** a repository, **When** the developer adds, renames, or removes a remote, **Then** the
   change is applied and shown; removing a remote requires confirmation.

---

### User Story 6 - Rewrite and combine history safely (Priority: P6)

A developer merges a branch, rebases onto another branch, cherry-picks or reverts a commit, and
resets a branch — with conflicts detected and surfaced, the option to continue or abort an
in-progress operation, and explicit confirmation before anything that can lose work.

**Why this priority**: these are the operations most able to damage a repository, so they come
last, once status, history, and diffs (US4) make their effects visible and verifiable.

**Independent Test**: on test repositories, run a clean merge, a merge with a conflict (then
abort, and separately resolve and continue), a rebase, a cherry-pick, a revert, and a hard reset;
confirm Git's own view of the repository afterwards matches the expected result, and that the hard
reset was refused without confirmation and listed the changes it would discard.

**Acceptance Scenarios**:

1. **Given** two branches that merge cleanly, **When** the developer merges one into the current
   branch, **Then** the merge completes and appears in the history graph.
2. **Given** a merge, rebase, cherry-pick, or revert that conflicts, **When** it stops, **Then** the
   conflicted files are listed, and the developer can abort (returning the repository to its prior
   state) or, after resolving the files, continue.
3. **Given** uncommitted changes, **When** the developer requests a hard reset, **Then** they are
   shown which changes will be permanently discarded and must confirm before anything happens.
4. **Given** a push rejected because the remote has new commits, **When** the developer chooses to
   force push, **Then** they must confirm, and the push still refuses to overwrite remote commits
   they have not fetched.
5. **Given** any of these operations is running on a repository, **When** another Git operation is
   requested on the same repository, **Then** it is refused with a clear message rather than run
   concurrently.

---

### Edge Cases

- **PID reuse**: a PID recorded earlier now belongs to an unrelated process — it MUST NOT be shown
  as managed or be stoppable from the managed list (US2 scenario 2).
- **Process exits between refresh and action**: stopping or killing a process that has already
  exited reports that it is gone, not an error.
- **Insufficient permission**: terminating a process owned by another user or the system fails
  with a clear "not permitted" message; the portal never asks for elevated privileges.
- **Port owner not visible**: without admin rights the OS may hide which process owns a port; the
  port is still listed, with the owner shown as unknown.
- **Same port on IPv4 and IPv6, or on several addresses**: each listening address is a separate
  entry; they are grouped by port number.
- **Port freed or taken between check and start**: the pre-start conflict check is advisory; if the
  process then fails to bind, the failure is reported as usual by the execution.
- **Git not installed or too old**: repository features explain what is missing; nothing else in
  the portal is affected.
- **Repository locked by another Git process** (e.g. an editor running Git): the operation reports
  Git's lock message; the portal never deletes lock files.
- **Detached HEAD, unborn branch (no commits yet), no upstream**: shown as such, not as errors.
- **Huge diffs and binary files**: very large diffs are truncated with a notice; binary changes are
  shown as binary.
- **Network operations needing credentials**: the portal does not ask for or store credentials; it
  relies on the developer's existing Git credential setup and shows Git's message when
  authentication fails.
- **A long clone or fetch the developer wants to stop**: it can be cancelled; a partially cloned
  folder is reported, not silently deleted.
- **Submodules**: shown as changed entries in status; managing submodules is out of scope.

## Requirements *(mandatory)*

### Functional Requirements

**Process management**

- **FR-001**: System MUST list every managed process — each process started for an action
  execution or a terminal session, and every descendant of those — with PID, parent PID, name,
  command line, associated project, associated execution or terminal session, CPU usage, memory
  usage, start time, uptime, and status.
- **FR-002**: System MUST show managed processes as a tree reflecting parent/child relationships.
- **FR-003**: System MUST discover child processes started by managed processes without the
  developer registering them, including grandchildren and deeper descendants.
- **FR-004**: System MUST refresh process information automatically while a process or port view
  is open, at least every 5 seconds, and MUST NOT scan processes or ports periodically when no
  such view is open.
- **FR-005**: Users MUST be able to Stop a managed process: request a graceful exit of it and its
  descendants, then terminate forcefully if it has not exited within a grace period.
- **FR-006**: Users MUST be able to Kill a managed process and its descendants immediately.
- **FR-007**: Users MUST be able to Restart a process that belongs to an action execution, which
  stops that execution and runs the action again as a new execution.
- **FR-008**: Stopping or killing the main process of an action execution MUST end that execution
  as Cancelled, consistent with cancelling it from the execution views.
- **FR-009**: Stop, Kill, and Restart MUST require explicit confirmation that names the process
  and states how many descendant processes will also be terminated.
- **FR-010**: System MUST identify a process by more than its PID (e.g. together with its start
  time), so that a reused PID is never treated as a managed process.
- **FR-011**: On backend start, System MUST check each execution that was active when the backend
  last stopped; if its process is still alive and is verifiably the same process, it MUST be listed
  as orphaned, associated with its project and execution, and stoppable after confirmation.
- **FR-012**: System MUST detect descendants of a managed process that outlive it and list them as
  orphaned under the execution or terminal they came from.
- **FR-013**: System MUST NOT terminate any process that is not managed or orphaned-managed,
  except through the explicit port-authorization flow in FR-020.

**Port management**

- **FR-014**: System MUST list all listening TCP ports on the machine (IPv4 and IPv6) with local
  address, port, PID, and process name where the OS makes them visible, and the owner shown as
  unknown where it does not.
- **FR-015**: System MUST mark each port as held by a managed process (with its project and
  execution or terminal) or by an unmanaged process.
- **FR-016**: Users MUST be able to check whether a given port is available and, if not, see which
  process holds it.
- **FR-017**: Users MUST be able to declare expected ports on an action. Before such an action
  starts, System MUST check those ports and, if any is occupied, warn the developer before
  spawning anything, name the occupying process, and suggest at least one free alternative port;
  the developer can cancel or start anyway.
- **FR-018**: System MUST associate ports with projects both through declared ports and through
  observing which ports managed processes actually listen on.
- **FR-019**: Users MUST be able to open a local listening port's URL in a new browser tab.
- **FR-020**: Users MUST be able to terminate the managed process holding a port (with the same
  confirmation as FR-009). Terminating an unmanaged process holding a port MUST require a separate,
  explicit authorization stating that the portal did not start that process and naming it.
- **FR-021**: Port inspection MUST be structured so that protocols other than TCP can be added
  later without changing how ports are presented or associated.

**Git: repository state (read-only)**

- **FR-022**: For a project whose directory is inside a Git repository, System MUST show the
  current branch or detached commit, the upstream branch, ahead/behind counts, and an in-progress
  merge, rebase, cherry-pick, or revert if any.
- **FR-023**: System MUST show working-tree status: staged, unstaged, untracked, and conflicted
  files, including renames.
- **FR-024**: System MUST show paginated commit history with author, date, message, refs, and a
  branch graph; and commit details with full message, author, committer, parents, and changed
  files.
- **FR-025**: System MUST show diffs for unstaged changes, staged changes, and any commit, per
  file; binary files MUST be reported as binary; diffs above a size limit MUST be truncated with a
  notice.
- **FR-026**: When Git is not installed, too old, or the directory is not a repository, System MUST
  explain this instead of failing.

**Git: operations**

- **FR-027**: Users MUST be able to stage and unstage files, and commit staged changes with a
  message.
- **FR-028**: Users MUST be able to fetch, pull, and push, seeing progress and Git's output live,
  and cancel a running network operation.
- **FR-029**: Users MUST be able to create, switch to, and delete branches, and check out a commit.
- **FR-030**: Users MUST be able to stash changes, list stashes, apply or pop a stash, and drop a
  stash.
- **FR-031**: Users MUST be able to list, add, rename, and remove remotes and change their URLs.
- **FR-032**: Users MUST be able to clone a repository into a chosen folder and then import it as
  a project.
- **FR-033**: Users MUST be able to merge a branch, rebase the current branch onto another
  (non-interactively), cherry-pick a commit, revert a commit, and reset the current branch (soft,
  mixed, or hard).
- **FR-034**: When a merge, rebase, cherry-pick, revert, or stash apply stops on conflicts, System
  MUST list the conflicted files and offer to abort, or to continue once the developer has
  resolved them.

**Git: integrity and safety**

- **FR-035**: Git operations MUST keep Git's native behavior: the portal MUST NOT add options that
  discard work or bypass Git's own safety checks unless the developer explicitly chose that
  option after confirmation.
- **FR-036**: Hard reset, force push, forced branch delete, stash drop, remote removal, and
  discarding working-tree changes MUST require explicit confirmation that names what will be lost
  (files, commits, or branch). Force push MUST refuse to overwrite remote commits the developer has
  not fetched.
- **FR-037**: System MUST run at most one Git operation per repository at a time and refuse a
  second with a clear message; read-only status refreshes MUST NOT block or interfere with the
  developer's own Git usage outside the portal.
- **FR-038**: System MUST NOT prompt for, store, or log Git credentials; network operations use the
  developer's existing Git credential configuration and fail with Git's message when
  authentication is required but unavailable.
- **FR-039**: All Git commands MUST be run as an executable with an argument list, with
  developer-supplied values (branch names, messages, URLs, paths) passed as arguments that Git
  cannot interpret as options.

### Key Entities

- **Managed Process**: a live OS process the portal is responsible for — the main process of an
  action execution, a terminal session's shell, or a descendant of either. Identified by PID plus
  start time; linked to a project and to an execution or terminal session; carries live CPU,
  memory, uptime, and status. Not stored as history; rebuilt from OS state.
- **Orphaned Process**: a managed process whose owning execution or parent has ended (or whose
  backend restarted) but which is still running; keeps its project and execution association.
- **Process Identity Record**: the persisted PID and start time of an execution's main process,
  kept so a restarted backend can recognize it (US2).
- **Listening Port**: a protocol, local address, and port number held by a process; linked to a
  managed process when the holder is one.
- **Expected Port**: a port number declared on an action as one it will listen on; used for
  pre-start conflict checks and project association.
- **Repository**: the Git repository containing a project's directory; its state (branch,
  upstream, status, history) is always read from Git, never stored by the portal.
- **Git Operation**: one Git command the developer requested on a repository, with live output,
  outcome, and — for conflicting operations — the conflicted files.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every process the portal starts, and every descendant of it, appears in the process
  view within 5 seconds of starting, and its exit is reflected within 5 seconds.
- **SC-002**: Reported CPU and memory for a managed process agree with the operating system's own
  tools within 10% (memory) and 10 percentage points (CPU) when sampled at the same moment.
- **SC-003**: In testing, no process that the portal did not start is ever terminated without the
  explicit authorization of FR-020 (zero occurrences).
- **SC-004**: After a backend restart, 100% of still-running processes started by the previous run
  are listed as orphaned with their original project, and 0 unrelated processes with a reused PID
  are claimed.
- **SC-005**: For listening TCP ports owned by the developer's own processes, the owning PID shown
  matches the operating system's own listing 100% of the time.
- **SC-006**: Starting an action whose declared port is occupied produces a warning before any
  process is spawned, naming the occupying process and offering at least one port that is free at
  that moment.
- **SC-007**: For test repositories covering staged, unstaged, untracked, renamed, and conflicted
  files, detached HEAD, and ahead/behind upstream, the portal's view matches Git's own report
  exactly.
- **SC-008**: In testing, no portal Git operation discards uncommitted changes or remote commits
  unless the developer confirmed a dialog naming them (zero occurrences).
- **SC-009**: The first page of history for a repository with 10,000 commits appears within 2
  seconds, and opening a 5,000-line diff does not freeze the interface.
- **SC-010**: With no process or port view open, the portal performs no periodic process or port
  scanning.

## Assumptions

- Git (a reasonably recent version, to be fixed during planning) is installed and on the
  developer's PATH; the portal does not bundle Git.
- Credentials for remotes come from the developer's existing Git setup (credential helper, SSH
  agent); if that helper shows its own sign-in window, that is Git's native behavior.
- "Managed processes" means processes the portal started and their descendants; the Processes
  screen is not a general system task manager. The Ports screen does show all listening ports,
  because a conflict is usually caused by a process the portal did not start.
- Only listening TCP ports are in scope this phase; established connections and UDP are not.
- Graceful stop asks a process to exit using the mechanism its platform offers; some programs
  ignore it on some platforms, which is why Stop escalates to a forced kill after a grace period.
- Interactive rebase, submodule management, Git LFS, hunk-level staging, and an in-portal conflict
  editor are out of scope; conflicts are resolved by editing files in the developer's editor or the
  portal's terminal, then continued or aborted from the portal.
- Without admin rights some port owners and other users' processes are not visible or not
  terminable; the portal reports this rather than asking for elevation.
- Restart applies to action executions only; terminal shells and descendant processes have no
  stored definition to restart from.
