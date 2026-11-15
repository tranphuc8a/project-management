import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/config/migrations.js";
import { TerminalProfileRepository } from "../../src/terminal-profiles/repository.js";
import { ProjectRepository } from "../../src/projects/repository.js";
import { TerminalSessionRegistry } from "../../src/terminals/sessions.js";
import { host } from "../../src/host/index.js";
import type { ServerEvent } from "../../src/ws/hub.js";
import { waitFor } from "../helpers/engine-fixture.js";

// The shell computes the marker, so seeing "ptymarker" proves the command ran —
// the typed input itself only ever contains the two halves.
const COMPUTE_MARKER =
  process.platform === "win32" ? "Write-Output ('pty' + 'marker')\r" : "echo pty''marker\r";
const GRACE_MS = 400;

describe("Terminal sessions with a real PTY (US5)", () => {
  let registry: TerminalSessionRegistry;
  const delivered = new Map<string, ServerEvent[]>();

  function received(connectionId: string): ServerEvent[] {
    return delivered.get(connectionId) ?? [];
  }
  function outputFor(connectionId: string): string {
    return received(connectionId)
      .filter((e) => e.type === "terminal.output")
      .map((e) => e.data as string)
      .join("");
  }

  function createRegistry() {
    const db = new DatabaseSync(":memory:");
    runMigrations(db);
    delivered.clear();
    registry = new TerminalSessionRegistry({
      host,
      terminalProfiles: new TerminalProfileRepository(db),
      projects: new ProjectRepository(db),
      send: (connectionId, event) => {
        delivered.set(connectionId, [...received(connectionId), event]);
        return true;
      },
      reconnectGraceMs: GRACE_MS,
    });
    return registry;
  }

  afterEach(() => registry?.shutdown());

  it("runs real commands, and a reattach within the grace period resumes the same shell (SC-008)", async () => {
    createRegistry();
    registry.open("s1", "conn-1", { cols: 100, rows: 30 });
    const pid = registry.pidOf("s1");
    expect(pid).toBeDefined();

    registry.input("s1", "conn-1", COMPUTE_MARKER);
    await waitFor(() => outputFor("conn-1").includes("ptymarker"), 20_000, "computed marker");

    registry.connectionDropped("conn-1");
    registry.open("s1", "conn-2", { cols: 120, rows: 40 });

    expect(registry.pidOf("s1")).toBe(pid);
    // The buffered tail is replayed, so the new viewer sees what happened before it attached —
    // marked as a replay so the client does not answer old terminal queries into the live shell.
    expect(outputFor("conn-2")).toContain("ptymarker");
    expect(received("conn-2")[0]).toMatchObject({ type: "terminal.output", replay: true });
  }, 30_000);

  it("a resize reaches the PTY itself, so the shell sees the new size", async () => {
    createRegistry();
    registry.open("s1", "conn-1", { cols: 80, rows: 24 });
    registry.input("s1", "conn-1", COMPUTE_MARKER);
    await waitFor(() => outputFor("conn-1").includes("ptymarker"), 20_000, "shell ready");

    registry.resize("s1", "conn-1", 137, 41);
    // As with the marker, the expected text only appears in the shell's answer, never in the typed command.
    const [query, answer] =
      process.platform === "win32"
        ? ["Write-Output ('size=' + $Host.UI.RawUI.WindowSize.Width + 'x' + $Host.UI.RawUI.WindowSize.Height)\r", "size=137x41"]
        : ['echo "size=$(stty size)"\r', "size=41 137"];
    registry.input("s1", "conn-1", query);
    await waitFor(() => outputFor("conn-1").includes(answer), 20_000, "shell reports the new size");
  }, 30_000);

  it("kills the shell when nobody reattaches within the grace period", async () => {
    createRegistry();
    registry.open("s1", "conn-1", { cols: 80, rows: 24 });
    const pid = registry.pidOf("s1")!;

    registry.connectionDropped("conn-1");

    await waitFor(() => registry.pidOf("s1") === undefined, GRACE_MS * 10, "session removed");
    await waitFor(() => !host.process.isAlive(pid), 10_000, "shell process gone");
  }, 20_000);

  it("an explicit close kills the shell immediately, and only the owner can drive it", async () => {
    createRegistry();
    registry.open("s1", "conn-1", { cols: 80, rows: 24 });
    const pid = registry.pidOf("s1")!;

    registry.close("s1", "someone-else");
    expect(registry.pidOf("s1")).toBe(pid);

    registry.close("s1", "conn-1");
    expect(registry.pidOf("s1")).toBeUndefined();
    await waitFor(() => !host.process.isAlive(pid), 10_000, "shell process gone");
  }, 20_000);

  it("closing a session also stops a process running inside the shell — no orphans", async () => {
    createRegistry();
    registry.open("s1", "conn-1", { cols: 120, rows: 30 });
    const script = "console.log('INNER_PID=' + process.pid); setInterval(() => {}, 1000)";
    const launch =
      process.platform === "win32" ? `& '${process.execPath}' -e "${script}"\r` : `'${process.execPath}' -e "${script}"\r`;
    registry.input("s1", "conn-1", launch);

    // Digits right after "=" only appear in the program's output, never in the typed command.
    await waitFor(() => /INNER_PID=\d+/.test(outputFor("conn-1")), 20_000, "inner process started");
    const innerPid = Number(/INNER_PID=(\d+)/.exec(outputFor("conn-1"))![1]);
    expect(host.process.isAlive(innerPid)).toBe(true);

    registry.close("s1", "conn-1");

    await waitFor(() => !host.process.isAlive(innerPid), 10_000, "inner process gone");
  }, 30_000);

  it("reports a terminal profile that does not exist as a terminal.error, without spawning", () => {
    createRegistry();
    registry.open("s1", "conn-1", { terminalProfileId: 12345, cols: 80, rows: 24 });
    expect(registry.pidOf("s1")).toBeUndefined();
    expect(received("conn-1")[0]).toMatchObject({ type: "terminal.error", sessionId: "s1" });
  });
});
