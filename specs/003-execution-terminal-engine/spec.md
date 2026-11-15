# Feature Specification: Execution & Terminal Engine

**Feature Branch**: `003-execution-terminal-engine`

**Created**: 2026-11-15

**Status**: Draft

**Input**: User description: "Scope this spec to Phase 3 (Execution & Terminal Engine) per
prompt.md section 8 Phase 3, MODULE 02 (Action & Execution Engine), and MODULE 03 (Terminal &
Output Management). Deliver: configurable Action definitions attached to a project, covering the
built-in categories named in the brief as plain configurable commands rather than hardcoded
special-cased logic; a real process execution engine with the full execution state machine, safe
cancellation/termination including child processes, configurable concurrency limits, and
persisted execution history separate from live process state; real-time stdout/stderr streaming
with ANSI support, ring-buffered scrollback, search/filter in the output viewer; and a real
interactive terminal with actual PTY sessions, multiple tabs, resizing, and Ctrl+C/signal
handling. Do not include process/port dashboards beyond what's needed to show an execution's own
process, git operations, workspaces, or workflows."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Run a configured action and watch it happen (Priority: P1)

A developer defines an action on a project (for example "Build", running `npm run build` in the
project's working directory with its active environment applied), triggers it, and watches its
real stdout and stderr stream in live as the real command runs, ending in a clear
succeeded-or-failed outcome.

**Why this priority**: this is the product's core promise — everything else in this phase exists
to make this single interaction reliable, visible, and safe. Without it, nothing else in this
phase has anything to operate on.

**Independent Test**: define an action running a real, observable command (e.g. one that prints
several lines with a delay and exits 0), trigger it, and confirm the output appears progressively
(not all at once at the end) and the final state is Succeeded; define a second action that exits
non-zero and confirm it ends Failed.

**Acceptance Scenarios**:

1. **Given** a project with no actions yet, **When** the developer defines an action with a name,
   command, arguments, and working directory, **Then** it is saved and appears as something they
   can trigger.
2. **Given** a defined action, **When** the developer triggers it, **Then** its state visibly
   progresses through starting to running and its real command's stdout/stderr appears
   incrementally as it is produced, not only after the process exits.
3. **Given** a running action whose command exits with code 0, **When** it finishes, **Then** its
   state becomes Succeeded and the exit code and duration are shown.
4. **Given** a running action whose command exits with a non-zero code, **When** it finishes,
   **Then** its state becomes Failed, with the exit code shown and stderr visibly distinguished
   from stdout.
5. **Given** an action names a command that cannot be started at all (e.g. the executable does not
   exist), **When** the developer triggers it, **Then** it immediately and clearly becomes Failed
   rather than appearing stuck in Running.

---

### User Story 2 - Run several actions at the same time (Priority: P2)

A developer triggers actions on two different projects (or two independent actions on the same
project) and both run concurrently, each streaming its own output independently, up to a
configured concurrency limit beyond which further triggers wait in a visible queue instead of
silently piling up.

**Why this priority**: concurrent, independent work is a named product requirement and a
frequent real workflow (building a backend while testing a frontend); it is second only to a
single execution working at all.

**Independent Test**: trigger two long-running actions back to back and confirm both show live,
independently updating output at the same time; configure a concurrency limit of 1 and confirm a
third trigger queues visibly rather than starting immediately or being dropped.

**Acceptance Scenarios**:

1. **Given** two independent actions, **When** both are triggered within the configured
   concurrency limit, **Then** both run at the same time, each with its own correctly attributed
   live output.
2. **Given** the configured concurrent-execution limit has been reached, **When** another action
   is triggered, **Then** it is placed in a visible Queued state and begins Starting only once a
   slot frees up, rather than being silently dropped or started anyway.
3. **Given** the same action is triggered twice in quick succession while its first run is still
   in progress, **When** the second trigger arrives, **Then** the system applies one consistent,
   visible policy (queue the second run or reject it as a duplicate-in-progress) rather than
   starting two overlapping processes for the same action unpredictably.

---

### User Story 3 - Cancel a running execution and trust that it actually stopped (Priority: P3)

A developer cancels an execution that is taking too long or was started by mistake, and the
underlying real process — and anything it spawned — is actually terminated, not left running
invisibly in the background.

**Why this priority**: an execution engine that cannot be trusted to actually stop what it started
is unsafe to use for real commands; this is a safety-critical capability, not a nice-to-have, but
it only matters once US1/US2 give you something running to cancel.

**Independent Test**: trigger an action whose command spawns a child process and runs
indefinitely, cancel it, and confirm (via the OS, independent of this product) that neither the
original process nor its child is still running afterward.

**Acceptance Scenarios**:

1. **Given** a running execution, **When** the developer cancels it, **Then** its state becomes
   Cancelled and its process (and any child processes it spawned) are confirmed terminated.
2. **Given** an execution configured with a timeout, **When** that timeout elapses while it is
   still running, **Then** it is automatically terminated the same way and its state becomes
   Timed Out, distinct from a manual Cancelled.
3. **Given** the developer cancels an execution that has already finished, **When** the system
   processes the request, **Then** it is handled gracefully (no error, no effect) rather than
   acting on a process that no longer exists.

---

### User Story 4 - Look back at what ran before (Priority: P4)

A developer opens an action's or project's execution history and sees prior runs — their outcome,
duration, and captured output — and can re-run any of them without reconfiguring anything.

**Why this priority**: history matters once there is a meaningful number of past executions to
look back on, which depends on US1–US3 already working; it is valuable but not blocking for the
engine's core safety or concurrency behavior.

**Independent Test**: run the same action three times with different outcomes (success, failure,
cancelled), then confirm the history list shows all three with correct status, duration, and that
selecting one shows its captured output; re-run one from history and confirm it behaves like a
fresh trigger.

**Acceptance Scenarios**:

1. **Given** an action has been triggered multiple times, **When** the developer opens its
   history, **Then** every past execution is listed with its outcome, start time, duration, and
   exit code.
2. **Given** a past execution in history, **When** the developer opens it, **Then** its captured
   output is available to review.
3. **Given** a past execution in history, **When** the developer chooses to re-run it, **Then** a
   new execution is started with the same action configuration, without the developer re-entering
   anything.

---

### User Story 5 - Work in a real interactive terminal (Priority: P5)

A developer opens a terminal tab and gets an actual interactive shell session — they can run
arbitrary commands, see colored output, interrupt a running command with Ctrl+C, resize the pane,
and open more than one tab at once — not a read-only view of command output.

**Why this priority**: a professional interactive terminal is explicitly called out as a core,
non-secondary feature of the product, but it is architecturally closer to a parallel capability
than a dependency of the action-execution stories above, so it is sequenced last to let the
riskier, more central execution engine land first.

**Independent Test**: open a terminal tab, run an interactive command (e.g. one that prompts for
input), respond to the prompt, interrupt a long-running command with Ctrl+C, resize the pane, and
open a second independent tab — all without leaving the terminal destination.

**Acceptance Scenarios**:

1. **Given** the developer opens the terminal destination, **When** they open a new tab, **Then**
   a real, independent interactive shell session starts (not a view of someone else's output).
2. **Given** an open terminal tab, **When** the developer types a command and presses enter,
   **Then** it executes for real and its output, including ANSI colors, renders in the pane.
3. **Given** a terminal session is running a long command, **When** the developer sends Ctrl+C,
   **Then** the running command is interrupted the way it would be in a native terminal.
4. **Given** an open terminal tab, **When** the developer resizes the application's bottom panel
   or pane, **Then** the underlying shell session is resized to match, not merely the visible
   viewport.
5. **Given** one terminal tab is already open, **When** the developer opens another, **Then** both
   exist independently and switching between them preserves each one's state.
6. **Given** an open terminal tab with a command running in it, **When** the page is refreshed (or
   the connection briefly drops and reconnects), **Then** the same session resumes — the
   developer did not lose the running shell — rather than a brand-new, empty session appearing.

---

### Edge Cases

- What happens when the browser tab is closed or the connection drops while an execution is
  running? → The execution keeps running on the backend (Constitution I: non-intrusive); its
  current state and buffered output are available again once the frontend reconnects.
- What happens when the backend itself restarts while executions were in flight? → Per
  Constitution VI, the backend reconciles its tracked state against reality on startup rather than
  assuming continuity: an execution that was Running cannot be silently treated as still running
  after a restart (the engine lost its handle on it), so it is reconciled to a terminal state
  (Failed) rather than left stuck in Running forever or double-started.
- What happens when an execution's output is extremely large or never-ending (e.g. a runaway log
  loop)? → The scrollback is ring-buffered to a configurable size; older lines are discarded from
  the live buffer rather than the browser or backend memory growing unbounded.
- What happens when a terminal session's shell process exits on its own (e.g. the developer typed
  `exit`)? → The tab visibly reflects that the session has ended rather than appearing frozen or
  silently blank.
- What happens when a terminal session is never reattached within its reconnect grace period
  (FR-025) — e.g. the developer just closed the browser for good? → It is cleaned up (the shell
  process is terminated) rather than left running forever as an invisible leak.
- What happens when a pre-action or post-action itself fails? → The dependent action does not
  proceed as if it succeeded; the overall execution is marked Failed and which step failed is
  visible.
- What happens when a retry is configured and an execution fails? → It is retried up to the
  configured count with the configured behavior, and the history shows each attempt distinctly
  rather than hiding the earlier failures.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST let a developer define an Action on a project with: name, description,
  command and arguments, working directory, environment profile selection, environment variable
  overrides, execution timeout, execution mode (sequential or allowed to run concurrently with
  others), pre-actions, post-actions, success/failure conditions, retry configuration, output
  destination, and an optional confirmation-required flag.
- **FR-002**: System MUST support the built-in action categories named in the product scope
  (Build, Clean, Compile, Package, Run, Stop, Restart, Test, Checkstyle, Lint, Format, Docker
  Build, Docker Start, Docker Stop, Custom) as the same configurable command shape — none of these
  categories may require category-specific hardcoded logic in the execution engine.
- **FR-003**: System MUST execute an action's real command and capture its real stdout and stderr
  separately, streaming both to the developer incrementally as they are produced.
- **FR-004**: System MUST track every execution through the states Pending, Queued, Starting,
  Running, Succeeded, Failed, Cancelled, and Timed Out, and MUST NOT skip a terminal state
  silently (e.g. a timed-out execution must reach Timed Out, not just disappear).
- **FR-005**: System MUST distinguish, as separate concepts, an action's configuration, one
  specific execution instance of it, the underlying operating-system process it started, and (for
  terminal sessions) the session a developer is interacting with.
- **FR-006**: System MUST let a developer cancel a running execution, and cancellation MUST
  terminate the real underlying process and any processes it spawned, not merely stop tracking it.
- **FR-007**: System MUST automatically terminate an execution that exceeds its configured
  timeout, marking it Timed Out rather than leaving it running past the limit.
- **FR-008**: System MUST support running multiple independent executions concurrently, up to a
  configurable concurrency limit; a trigger beyond that limit MUST be visibly queued rather than
  silently dropped or forced to start anyway.
- **FR-009**: System MUST apply one consistent, visible policy when the same action is triggered
  again while an execution of it is already in progress (queuing the new one or rejecting it as a
  duplicate-in-progress), never silently starting two overlapping processes for the same action
  unpredictably.
- **FR-010**: System MUST persist execution history (outcome, start time, duration, exit code, and
  captured output) separately from live in-memory process state, so history remains available
  after the originating process has long since ended.
- **FR-011**: System MUST let a developer re-run a past execution from history using its original
  action configuration without re-entering anything.
- **FR-012**: System MUST reconcile execution state against the real operating system after a
  backend restart: an execution that was Running when the backend stopped MUST NOT be presented as
  still running once the backend is back, since its process is no longer being tracked.
- **FR-013**: System MUST render ANSI escape sequences (colors and styles) correctly in the output
  viewer for both executions and terminal sessions.
- **FR-014**: System MUST cap retained output per execution/session to a configurable scrollback
  size, discarding the oldest content first, rather than growing memory or the rendered view
  without bound.
- **FR-015**: System MUST let a developer search and filter within an execution's or terminal
  session's captured output.
- **FR-016**: System MUST let a developer open a real interactive terminal session backed by an
  actual shell process, not a read-only view of command output.
- **FR-017**: System MUST deliver a terminal session's real stdin to its real shell process,
  including control sequences such as Ctrl+C, with the same effect they would have in a native
  terminal.
- **FR-018**: System MUST support multiple independent terminal tabs open at the same time, each
  with its own session, output, and state.
- **FR-019**: System MUST resize a terminal session's underlying shell process (not only the
  visible rendering) when the developer resizes the pane it occupies.
- **FR-020**: System MUST visibly reflect when a terminal session's underlying shell process has
  exited, rather than appearing to hang or silently go blank.
- **FR-025**: System MUST let a terminal session survive a transient disconnect (e.g. a page
  refresh or brief network blip) for a grace period: the underlying real shell process keeps
  running, and reopening the same session within that window resumes it rather than losing the
  running shell and whatever state it held (current directory, running command, shell history).
  A session not reattached within the grace period MAY be cleaned up.
- **FR-021**: System MUST require confirmation before triggering an action whose configuration has
  the optional confirmation flag set, and MUST NOT require it for actions that do not.
- **FR-022**: System MUST run pre-actions and post-actions as part of the same overall execution,
  and MUST mark the overall execution Failed — without proceeding as though it succeeded — if a
  pre-action or post-action itself fails.
- **FR-023**: System MUST retry a failed execution according to its configured retry count/policy,
  and MUST record each attempt in history distinctly rather than only the final outcome.
- **FR-024**: System MUST prefer passing a command and its arguments as a literal argument list
  over constructing and executing a shell string, and MUST document and justify any case where
  shell execution is genuinely required.

### Key Entities *(include if feature involves data)*

- **Action**: a project-scoped, reusable configuration (FR-001) — what to run, how, and under
  what conditions. Does not itself represent a run.
- **Execution**: one specific triggered instance of an Action, carrying its own state (FR-004),
  timestamps, exit code, and a reference to its captured output; independent of whether its
  underlying OS process is still alive.
- **Process Handle**: the live, in-memory association between a Running execution and its actual
  OS process (and process group, for safe termination of children); exists only while the process
  is alive and is not itself persisted history.
- **Execution Output**: the captured, ring-buffered stdout/stderr content for one execution,
  persisted separately from live process state (FR-010) with a configurable retention/size limit
  (FR-014).
- **Terminal Session**: an interactive PTY-backed session independent of the Action/Execution
  concepts above; has its own lifecycle, buffered scrollback, and size (rows/columns) that tracks
  the pane it is displayed in. Survives a transient disconnect for a grace period (FR-025) but is
  not durably persisted — it does not survive a backend restart.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A developer can define and trigger an action and see its first line of real output
  appear within the same order of time the underlying command itself would normally take to
  produce it — not only after the whole command finishes.
- **SC-002**: Two independently triggered executions run at the same time with zero output
  cross-contamination between them, verified across repeated concurrent runs.
- **SC-003**: Cancelling a running execution results in its OS process (and any child process it
  spawned) no longer existing, verified independently of the application, in 100% of manual
  verification runs.
- **SC-004**: An execution's history entry, including its captured output, remains available and
  correct after the application has been fully restarted.
- **SC-005**: A terminal session supports at least two concurrent independent tabs with correct,
  non-mixed output and independent interactive input in each.
- **SC-006**: Sending Ctrl+C to a terminal session interrupts a running command the same way a
  native terminal would, verified against a real long-running command.
- **SC-007**: An execution or terminal session producing output continuously for an extended
  period does not cause the browser tab's memory usage or responsiveness to degrade, due to the
  configured scrollback cap.
- **SC-008**: Refreshing the page while a terminal session has a command running resumes the same
  session (the shell process is confirmed, independent of the application, to still be the same
  OS process) in 100% of verification runs within the reconnect grace period.

## Assumptions

- "Real" process execution in this phase uses the host's own shell/executable resolution for the
  configured command, but the command and its arguments are passed as a literal list rather than
  concatenated into a shell string wherever the underlying platform API allows it (Constitution V).
- Action configuration (FR-001) is built in this phase; a visual workflow/dependency-graph builder
  across multiple actions is out of scope here — that is the Phase 5 Workflow Engine's job. This
  phase's "pre-actions/post-actions" are a simple ordered list attached to one action, not a
  general graph.
- Docker-category actions (Docker Build/Start/Stop) are plain configurable commands in this phase
  (e.g. invoking the `docker` CLI the developer already has installed) — a dedicated Docker
  integration/API client is out of scope here.
- The interactive terminal's default shell per terminal profile was already modeled in Phase 2
  (`TerminalProfile`); this phase is what finally opens a real session from one.
- Execution and terminal output size is bounded by a configurable scrollback limit applied
  uniformly; this phase does not implement per-user customizable retention policies beyond that
  single limit.
- Process-group-based termination (FR-006) is platform-appropriate (e.g. process groups on Linux,
  job objects or tree-kill semantics on Windows) via the existing host abstraction, consistent
  with Constitution III — this phase does not invent a new cross-platform process API outside it.
