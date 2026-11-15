# Phase 0 Research: Execution & Terminal Engine

## `node-pty` native-module risk

- **Decision**: use `node-pty` directly as a normal dependency.
- **Rationale**: Phase 1 hit a real native-build-toolchain problem with `better-sqlite3` on this
  Windows machine (no Visual Studio Build Tools), discovered only *during* implementation.
  Applying that lesson forward, `node-pty` was installed and exercised in an isolated scratch
  directory *before* committing to it in this plan: `npm install node-pty` completed with zero
  native-build errors and zero vulnerabilities, and a real PowerShell PTY was spawned
  programmatically, captured genuine ANSI-colored shell output ("Windows PowerShell\r\nCopyright
  (C) Microsoft Corporation...") via `onData`, and was cleanly killed — proving both install and
  runtime behavior work on this exact machine/Node version, not just that the package resolved.
- **Alternatives considered**: a prebuilt-binary fork (e.g. a `*-prebuilt-multiarch` variant) —
  unnecessary once the direct package was confirmed working; a non-PTY "fake terminal" that only
  replays command output — explicitly rejected by spec.md FR-016 ("not a read-only view of
  command output") and the product brief's "do not implement a fake terminal."
- **Residual risk**: this verification covered this machine only. If a future contributor's
  machine lacks node-pty's prebuilt binary for their Node/OS/arch combination, `npm install` will
  attempt a native build there, which could reproduce a Windows-build-toolchain problem like
  Phase 1's. This is called out in quickstart.md's validation notes rather than hidden, since it
  could not be fully ruled out for every possible environment, only this one.

## Spawning `.cmd`/`.bat` commands on Windows without `shell: true`

- **Finding (verified on this machine before planning tasks)**: with Node 24 on Windows,
  `child_process.spawn('npm', [...])` without a shell fails with `ENOENT` (Windows does not
  resolve `npm` → `npm.cmd` the way a shell does), and `spawn('npm.cmd', [...])` fails with
  `EINVAL` — Node's CVE-2024-27980 hardening forbids launching `.cmd`/`.bat` files without
  `shell: true`. Nearly every real developer command on Windows (`npm`, `pnpm`, `yarn`, `mvn`,
  `gradlew.bat`) is such a shim, so a naive "argv only, never a shell" engine would fail on the
  majority of real Windows actions.
- **Decision**: the Windows `ProcessHost` adapter spawns via **`cross-spawn`** (new backend
  dependency, pure JavaScript, no native build). For a `.cmd`/`.bat` target it resolves the
  command through `PATH`/`PATHEXT` and invokes `cmd.exe` with every argument escaped for `cmd.exe`
  metacharacters; for a real `.exe` it spawns directly with no shell at all. The Linux adapter keeps
  using plain `child_process.spawn` (no shell needed — scripts with a shebang are directly
  executable).
- **Rationale**: Constitution V says "when shell execution is unavoidable, justify it explicitly."
  This is that case: `cmd.exe` is unavoidable for `.cmd`/`.bat` targets on Windows. Correctly
  escaping arbitrary arguments for `cmd.exe` is notoriously error-prone and security-sensitive
  (it is a command-injection surface), so using the battle-tested library npm itself and `execa`
  depend on is safer than hand-rolling the escaping. The caller still passes an argv array — the
  engine never accepts or builds a free-form shell string — so the injection boundary stays
  inside one well-tested escaping routine. **Verified**: `cross-spawn` ran `npm --version`
  successfully here, and an argument containing `x & echo INJECTED` reached `npm` literally rather
  than executing `echo INJECTED` as a second command.
- **Alternatives considered**: `shell: true` with a concatenated string — rejected outright
  (Constitution V, FR-024); hand-written `cmd.exe` escaping — rejected for the injection risk
  above; requiring developers to configure `cmd.exe /c npm ...` themselves — rejected as pushing
  the same escaping hazard onto every action configuration instead of solving it once.

## Process termination strategy (`ProcessHost.terminate`)

- **Decision**: platform-specific tree-kill, both using explicit argv (never a shell string):
  - **Linux**: spawn the action's process with `detached: true`, making it the leader of its own
    process group (its PGID equals its PID). To terminate: send `SIGTERM` to `-pid` (the negative
    PID targets the whole group), wait a short grace period, then send `SIGKILL` to `-pid` if
    anything in the group is still alive.
  - **Windows**: Windows has no POSIX process-group concept Node can target directly. Use the
    built-in `taskkill /PID <pid> /T /F` (kill the process tree, forcefully), invoked via
    `execFile` with an explicit argument array — never string-interpolated into a shell command.
    This is the same pragmatic, dependency-free approach widely used by cross-platform Node
    tooling (e.g. the long-standing `tree-kill` package does exactly this internally on Windows);
    reusing the same OS facility directly avoids taking a dependency for roughly one line of logic.
- **Alternatives considered**: the `tree-kill` npm package — rejected in favor of invoking the
  same two platform primitives directly, since the entire value of that package for this project's
  two platforms is the two branches just described, and Constitution II favors not adding a
  dependency for logic this small and already owned by the host abstraction layer.

## Duplicate-in-progress policy (FR-009)

- **Decision**: triggering an action that already has an execution in `pending`, `queued`,
  `starting`, or `running` state is rejected with a `409 Conflict`, not silently queued.
- **Rationale**: Constitution I/VI both favor visible, predictable process state over implicit
  convenience. Silently queuing a second run of the *same* action risks surprising a developer who
  re-clicked "Build" expecting a fresh build, not a second one stacked behind the first with stale
  inputs; an explicit, clearly worded conflict ("Build is already running") is both simpler to
  implement correctly and more honest about what will happen. Queuing remains the behavior for
  *different* actions competing for the shared concurrency limit (FR-008) — only same-action
  duplication is rejected outright.
- **Alternatives considered**: silently queuing the duplicate — rejected per above; silently
  dropping it — rejected outright by FR-009 itself ("never silently").

## Output retention as a line-capped ring buffer, not a byte-capped one

- **Decision**: `execution_output` stores one row per output line (not per raw byte chunk), and
  retention trims the *oldest lines* once an execution's row count exceeds a configurable cap
  (default 5,000 lines) — applied the same way to terminal sessions' in-memory buffers on the
  frontend (xterm.js's own `scrollback` option, not a second backend-side cap, since terminal
  sessions are never persisted at all, see data-model.md).
- **Rationale**: FR-014 requires capping without corrupting what remains. Capping at an arbitrary
  *byte* boundary risks truncating output mid-ANSI-escape-sequence, which would corrupt rendering
  (an orphaned `\x1b[` with no terminator can visibly break color state for everything after it).
  Capping by whole line avoids that failure mode entirely, matches how real terminals describe
  "N lines of scrollback," and gives search/filter (FR-015) a natural unit to operate on.
- **Alternatives considered**: a single growing TEXT blob per execution trimmed by byte count —
  rejected for the corruption risk above; an external log-rotation mechanism — rejected as
  unnecessary structure for a single local SQLite file already capped per-row.

## One rendering engine for both execution output and terminals

- **Decision**: render an execution's output in a read-only `xterm.js` instance — the same engine
  the interactive terminal uses — rather than a separate ANSI-to-HTML list. Search/filter (FR-015)
  uses `@xterm/addon-search` (substring and **regex**, with in-place match highlighting) over the
  retained buffer; a stream filter (stdout / stderr / both) re-renders the xterm instance from the
  stored lines. stderr lines are written with a red gutter marker so they are visibly distinct
  (US1 Scenario 4) without overwriting the line's own ANSI colors.
- **Rationale**: the product brief requires ANSI color, regex search, keyword highlighting, and
  explicitly forbids rendering unlimited output into the DOM. xterm.js already provides all of
  these with bounded scrollback and a virtualized renderer, so using it for execution output
  removes the need for a second ANSI parser, a virtualized list, and a highlighter. It also means
  the retained frontend buffer and the persisted backend buffer use the same line cap, so a
  client-side search covers exactly the retained output.
- **Contract impact**: the backend substring-search endpoint drafted earlier in
  `contracts/actions-executions-api.md` is dropped — it would duplicate, less capably (no regex,
  no highlighting), what the search addon already does over the same retained lines.
- **Alternatives considered**: an ANSI-to-HTML library plus a virtualized list — rejected as two
  extra components duplicating capabilities xterm.js already ships with.

## WebSocket event schema: extending, not replacing, Phase 1's channel

- **Decision**: add typed event `type` discriminants to the existing single `/ws` socket
  (`execution.state`, `execution.output`, `terminal.output`, `terminal.exit` server→client;
  `terminal.open`, `terminal.input`, `terminal.resize`, `terminal.close` client→server) rather than
  opening new sockets. This phase introduces the **first** client→server messages on this socket —
  Phase 1's contract explicitly reserved that extension point ("later phases will add client →
  server event types to this same socket").
- **Rationale**: Constitution III/IV — one realtime channel, message-type-driven, not a
  socket-per-feature proliferation. Execution *triggering* and *cancellation* stay on REST (they
  are one-shot commands with a clear response), while execution *output streaming* and all
  terminal I/O go over the WebSocket (continuous, push-driven) — the same REST/WebSocket split
  Phase 1 established for configuration vs. realtime state.
- **PTY data framing**: `node-pty`'s `onData` already delivers decoded JS strings (not raw bytes),
  so `terminal.output`/`terminal.input` carry plain JSON string fields — no base64/binary framing
  is needed; JSON's string escaping already round-trips arbitrary control characters and Unicode
  correctly.
- **Alternatives considered**: a dedicated second WebSocket endpoint for terminals — rejected as
  the kind of proliferation Constitution IV's "one channel, many event types" guards against; this
  is a single local-user app, so there is no isolation/scaling reason to split the channel.

## Terminal session reconnection (FR-025)

- **Decision**: a terminal session's PTY is owned by an in-memory registry keyed by a
  client-generated `sessionId`, independent of any one WebSocket connection — not torn down the
  instant a socket disconnects. On disconnect, the engine starts a grace-period timer (default 60s)
  for each session that connection owned; a `terminal.open` for the same `sessionId` within that
  window cancels the timer and resumes streaming to the new connection. A small in-memory-only
  raw output tail (capped at ~256 KB, trimmed at a newline boundary, never written to SQLite) is
  replayed on reattach so the pane doesn't come back blank. It is capped by size rather than by
  line count because PTY output is a raw stream with cursor movement, not a sequence of lines. If the grace period elapses with no reattach, the PTY is killed and
  the entry removed.
- **Rationale**: "Session reconnection" is explicitly named as a desired Interactive Terminal
  capability in the product brief, not an incidental nice-to-have — an initial design that killed
  every session on any WebSocket disconnect (including a mere page refresh) would silently drop
  this named requirement. Keeping the PTY alive independent of the socket, with a bounded grace
  period, delivers the real capability (the shell process, its cwd, its running command, its shell
  history all survive) without claiming durability this phase never promised (a backend restart
  still loses all sessions — they are explicitly not persisted, data-model.md).
- **Alternatives considered**: killing the PTY immediately on disconnect (the original draft of
  this plan) — rejected once cross-checked against the product brief's explicit "Session
  reconnection" item; persisting terminal output to SQLite so a reattach after a *backend* restart
  could also replay history — rejected as over-scoping a feature that was asked for at the
  WebSocket-reconnect level, not the backend-restart level, and would blur the Terminal Session
  entity's intentionally ephemeral nature (unlike Execution history, which genuinely must survive
  a restart).

## Concurrency limit as an app-level setting

- **Decision**: add `max_concurrent_executions` (default 4) to the existing `app_configuration`
  singleton (same additive-migration pattern Phase 2 used for `default_terminal_profile_id`), not
  a new table.
- **Rationale**: it is exactly one more scalar application-level preference, the same shape as the
  setting Phase 2 already added this way; a new table for one integer would be unjustified extra
  structure (Constitution II).
- **Alternatives considered**: a hardcoded constant — rejected since the spec explicitly calls for
  it to be configurable (FR-008); a per-project limit — not asked for by spec.md, which scopes the
  limit at the engine level, not per project.

## Findings during implementation

Discovered while building and verifying on Windows; each changed the design above.

### Resolve the executable before spawning (Windows)

`cross-spawn` launches `.cmd` shims through `cmd.exe`, so a mistyped command did not fail at
spawn time: `cmd.exe` started fine, the execution reached Running, and only then did `cmd` print
"is not recognized". `ProcessHost.findExecutable` (`host/path-lookup.ts`) now resolves the
command against `PATH` before spawning, and the engine fails the execution in Starting with a
clear message if it is not found. On Windows only files with a `PATHEXT` extension count, matching
Windows itself: npm installs an extensionless `npm` Bash script next to `npm.cmd`, and matching
it would have resolved `npm` to a file Windows cannot execute.

### ConPTY helper crash under node-pty

With the system ConPTY, node-pty's console-list helper crashed with "AttachConsole failed"
during the integration tests on this machine. The Windows adapter passes `useConptyDll: true`
(the ConPTY build bundled with node-pty), after which spawn, input, resize, and kill all pass.
Linux is unaffected (`useConptyDll: false`).

### Replayed terminal queries

Shells such as PowerShell send "report device attributes" (`ESC[c`) at startup. When the
reconnect tail was replayed into a fresh xterm, xterm answered that query again and the answer
(`ESC[?1;2c`) was forwarded as `terminal.input`, appearing as typed garbage that broke the next
command. The server now marks the tail `replay: true`, and the client suppresses xterm's
automatic replies while writing replayed data. Verified: same shell PID across a page refresh,
no injected input.

### Localhost is not a trust boundary against the browser

Binding to `127.0.0.1` stops other machines, but any website open in the developer's browser can
still reach `http://127.0.0.1:4317`: a cross-site WebSocket handshake (browsers do not apply CORS
to WebSockets), a `text/plain` POST (no CORS preflight), or a DNS-rebinding hostname. With this
phase the backend can run arbitrary commands and drive a real shell, so any of those would be
remote code execution. `security/origin-guard.ts` rejects (`403`) any request whose `Host` is
not this server or whose `Origin` is not the app's own (`ALLOWED_ORIGINS` adds more). Constitution
V forbids exposing host execution through an unauthenticated interface; this guard is what keeps
the localhost interface from being one.
