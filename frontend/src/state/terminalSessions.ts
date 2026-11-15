import { create } from "zustand";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { terminalOptions } from "../design-system/terminal-theme";
import { realtimeClient } from "./connectionState";

export interface TerminalTab {
  sessionId: string;
  title: string;
  terminalProfileId: number | null;
  exited: boolean;
}

/** The live xterm for a session. Created once and re-parented into whichever view shows it. */
export interface SessionView {
  terminal: Terminal;
  fit: FitAddon;
  element: HTMLDivElement;
  /** True while replayed output is being written; xterm's automatic replies are not forwarded then. */
  replaying: boolean;
}

const STORAGE_KEY = "dwp.terminalSessions";
const SCROLLBACK_LINES = 5_000;
const DIM = "\x1b[2m";
const RED = "\x1b[31m";
const RESET = "\x1b[0m";

const views = new Map<string, SessionView>();

interface Messenger {
  send: (message: { type: string; [key: string]: unknown }) => boolean;
}

/** Swappable for tests; defaults to the app's one realtime client. */
let messenger: Messenger = realtimeClient;
export function setTerminalMessenger(next: Messenger): void {
  messenger = next;
}

function readStoredTabs(): TerminalTab[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as TerminalTab[]) : [];
    return Array.isArray(parsed) ? parsed.map((tab) => ({ ...tab, exited: false })) : [];
  } catch {
    return [];
  }
}

function storeTabs(tabs: TerminalTab[]): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(tabs.filter((tab) => !tab.exited)));
  } catch {
    // Storage unavailable (private mode, quota) — sessions just won't survive a refresh.
  }
}

export function getView(sessionId: string): SessionView {
  let view = views.get(sessionId);
  if (view) return view;

  const terminal = new Terminal({ ...terminalOptions, scrollback: SCROLLBACK_LINES });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  const element = document.createElement("div");
  element.className = "h-full w-full";
  terminal.open(element);

  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type !== "keydown" || !event.ctrlKey) return true;
    const key = event.key.toLowerCase();
    // Ctrl+C copies when text is selected; otherwise it reaches the shell as \x03 (interrupt).
    if (key === "c" && terminal.hasSelection()) {
      void navigator.clipboard?.writeText(terminal.getSelection());
      return false;
    }
    // Let the browser's own paste event deliver the text instead of sending ^V.
    if (key === "v") return false;
    return true;
  });

  const created: SessionView = { terminal, fit, element, replaying: false };
  terminal.onData((data) => {
    // Replayed output can contain queries (e.g. "report device attributes") the
    // shell sent long ago; xterm answers them automatically, and forwarding
    // those answers would inject them into the live command line.
    if (created.replaying) return;
    messenger.send({ type: "terminal.input", sessionId, data });
  });

  views.set(sessionId, created);
  return created;
}

function sendOpen(tab: TerminalTab): void {
  const { terminal } = getView(tab.sessionId);
  messenger.send({
    type: "terminal.open",
    sessionId: tab.sessionId,
    terminalProfileId: tab.terminalProfileId,
    cols: terminal.cols,
    rows: terminal.rows,
  });
}

export function sendResize(sessionId: string): void {
  const view = views.get(sessionId);
  if (!view) return;
  messenger.send({ type: "terminal.resize", sessionId, cols: view.terminal.cols, rows: view.terminal.rows });
}

interface TerminalSessionsState {
  tabs: TerminalTab[];
  activeSessionId: string | null;
  openTab: (terminalProfileId: number | null, title: string) => string;
  closeTab: (sessionId: string) => void;
  setActive: (sessionId: string) => void;
  rename: (sessionId: string, title: string) => void;
  /** Re-opens every live tab — the server reattaches each within its grace period (FR-025). */
  reopenAll: () => void;
}

const restored = readStoredTabs();

export const useTerminalSessions = create<TerminalSessionsState>((set, get) => ({
  tabs: restored,
  activeSessionId: restored[0]?.sessionId ?? null,
  openTab: (terminalProfileId, title) => {
    const tab: TerminalTab = { sessionId: crypto.randomUUID(), title, terminalProfileId, exited: false };
    set((state) => ({ tabs: [...state.tabs, tab], activeSessionId: tab.sessionId }));
    sendOpen(tab);
    return tab.sessionId;
  },
  closeTab: (sessionId) => {
    messenger.send({ type: "terminal.close", sessionId });
    views.get(sessionId)?.terminal.dispose();
    views.delete(sessionId);
    set((state) => {
      const tabs = state.tabs.filter((tab) => tab.sessionId !== sessionId);
      const activeSessionId =
        state.activeSessionId === sessionId ? (tabs[tabs.length - 1]?.sessionId ?? null) : state.activeSessionId;
      return { tabs, activeSessionId };
    });
  },
  setActive: (sessionId) => set({ activeSessionId: sessionId }),
  rename: (sessionId, title) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => (tab.sessionId === sessionId ? { ...tab, title } : tab)),
    })),
  reopenAll: () => {
    for (const tab of get().tabs) {
      if (tab.exited) continue;
      // The server replays the session's recent output on reattach; clearing first
      // means a reconnect without a page refresh does not show it twice.
      getView(tab.sessionId).terminal.reset();
      sendOpen(tab);
    }
  },
}));

useTerminalSessions.subscribe((state) => storeTabs(state.tabs));

type OutputEvent = { type: "terminal.output"; sessionId: string; data: string; replay?: boolean };
type ExitEvent = { type: "terminal.exit"; sessionId: string; exitCode: number };
type ErrorEvent = { type: "terminal.error"; sessionId: string; message: string };

function markExited(sessionId: string): void {
  useTerminalSessions.setState((state) => ({
    tabs: state.tabs.map((tab) => (tab.sessionId === sessionId ? { ...tab, exited: true } : tab)),
  }));
}

export function handleTerminalOutput({ sessionId, data, replay }: OutputEvent): void {
  if (!useTerminalSessions.getState().tabs.some((tab) => tab.sessionId === sessionId)) return;
  const view = getView(sessionId);
  if (!replay) {
    view.terminal.write(data);
    return;
  }
  view.replaying = true;
  // The callback runs once xterm has parsed the data, i.e. after any replies it generated.
  view.terminal.write(data, () => {
    view.replaying = false;
  });
}

realtimeClient.subscribe<OutputEvent>("terminal.output", handleTerminalOutput);

realtimeClient.subscribe<ExitEvent>("terminal.exit", ({ sessionId, exitCode }) => {
  views.get(sessionId)?.terminal.write(`\r\n${DIM}[process exited with code ${exitCode}]${RESET}\r\n`);
  markExited(sessionId);
});

realtimeClient.subscribe<ErrorEvent>("terminal.error", ({ sessionId, message }) => {
  views.get(sessionId)?.terminal.write(`\r\n${RED}${message}${RESET}\r\n`);
  markExited(sessionId);
});

// The first connection and every reconnect (page refresh, backend restart, network blip).
realtimeClient.onConnected(() => useTerminalSessions.getState().reopenAll());
