import { beforeEach, describe, expect, it, vi } from "vitest";

// xterm needs a real canvas/layout engine; jsdom has neither. The real thing is
// exercised in the browser and by the Playwright terminal scenario.
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    written: string[] = [];
    loadAddon() {}
    open() {}
    write(data: string, callback?: () => void) {
      this.written.push(data);
      callback?.();
    }
    reset() {
      this.written = [];
    }
    dispose() {}
    focus() {}
    onData() {}
    attachCustomKeyEventHandler() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));

type Sent = { type: string; [key: string]: unknown };

async function loadStore() {
  vi.resetModules();
  const module = await import("../../src/state/terminalSessions");
  const sent: Sent[] = [];
  module.setTerminalMessenger({ send: (message) => (sent.push(message), true) });
  return { ...module, sent };
}

describe("terminal sessions store", () => {
  beforeEach(() => sessionStorage.clear());

  it("opening a tab asks the server for a session and remembers it for a page refresh", async () => {
    const { useTerminalSessions, sent } = await loadStore();

    const sessionId = useTerminalSessions.getState().openTab(3, "PowerShell");

    expect(sent).toEqual([{ type: "terminal.open", sessionId, terminalProfileId: 3, cols: 80, rows: 24 }]);
    expect(JSON.parse(sessionStorage.getItem("dwp.terminalSessions")!)).toEqual([
      { sessionId, title: "PowerShell", terminalProfileId: 3, exited: false },
    ]);
  });

  it("restores saved sessions after a refresh and re-opens them with the same ids", async () => {
    sessionStorage.setItem(
      "dwp.terminalSessions",
      JSON.stringify([{ sessionId: "kept-1", title: "Shell", terminalProfileId: null, exited: false }]),
    );
    const { useTerminalSessions, sent } = await loadStore();

    expect(useTerminalSessions.getState().tabs.map((t) => t.sessionId)).toEqual(["kept-1"]);
    useTerminalSessions.getState().reopenAll();

    expect(sent).toEqual([{ type: "terminal.open", sessionId: "kept-1", terminalProfileId: null, cols: 80, rows: 24 }]);
  });

  it("closing a tab tells the server and forgets it", async () => {
    const { useTerminalSessions, sent } = await loadStore();
    const sessionId = useTerminalSessions.getState().openTab(null, "Shell");

    useTerminalSessions.getState().closeTab(sessionId);

    expect(sent.at(-1)).toEqual({ type: "terminal.close", sessionId });
    expect(useTerminalSessions.getState().tabs).toEqual([]);
    expect(JSON.parse(sessionStorage.getItem("dwp.terminalSessions")!)).toEqual([]);
  });

  it("does not re-open sessions that have exited", async () => {
    const { useTerminalSessions, sent } = await loadStore();
    const sessionId = useTerminalSessions.getState().openTab(null, "Shell");
    useTerminalSessions.setState((s) => ({ tabs: s.tabs.map((t) => ({ ...t, exited: true })) }));
    sent.length = 0;

    useTerminalSessions.getState().reopenAll();

    expect(sent).toEqual([]);
    expect(sessionId).toBeTruthy();
  });
});
