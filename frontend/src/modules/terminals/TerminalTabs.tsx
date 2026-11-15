import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import "@xterm/xterm/css/xterm.css";
import { getView, sendResize, useTerminalSessions } from "../../state/terminalSessions";
import { listTerminalProfiles, type TerminalProfile } from "../../api/terminalProfiles";
import { getConfig } from "../../api/client";
import { Button } from "../../design-system/button";
import { Badge } from "../../design-system/badge";
import { Input } from "../../design-system/input";

const DEFAULT_SHELL = "";

/** Tab strip plus the active session's terminal. Mounted in both the bottom panel and the Terminal Workspace. */
export function TerminalTabs() {
  const { tabs, activeSessionId, openTab, closeTab, setActive, rename } = useTerminalSessions();
  const hostRef = useRef<HTMLDivElement>(null);
  const [profiles, setProfiles] = useState<TerminalProfile[]>([]);
  const [profileChoice, setProfileChoice] = useState<string>(DEFAULT_SHELL);
  const [renaming, setRenaming] = useState<string | null>(null);

  useEffect(() => {
    listTerminalProfiles()
      .then(setProfiles)
      .catch(() => setProfiles([]));
    getConfig()
      .then((c) => setProfileChoice(c.defaultTerminalProfileId ? String(c.defaultTerminalProfileId) : DEFAULT_SHELL))
      .catch(() => {});
  }, []);

  // Show the active session's persistent xterm element here, and keep its size in step with the pane.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !activeSessionId) return;
    const view = getView(activeSessionId);
    host.replaceChildren(view.element);

    let size = "";
    const fit = () => {
      if (host.clientWidth === 0 || host.clientHeight === 0) return;
      view.fit.fit();
      const next = `${view.terminal.cols}x${view.terminal.rows}`;
      if (next !== size) {
        size = next;
        sendResize(activeSessionId); // resizes the PTY itself, not just the viewport (FR-019)
      }
    };
    fit();
    // Output written while the element was detached (e.g. the replayed tail after a
    // refresh) leaves the viewport scrolled to the top; show the latest output.
    view.terminal.scrollToBottom();
    view.terminal.focus();
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    return () => {
      observer.disconnect();
      if (host.contains(view.element)) host.removeChild(view.element);
    };
  }, [activeSessionId]);

  function newTab() {
    const profile = profiles.find((p) => String(p.id) === profileChoice);
    openTab(profile ? profile.id : null, profile ? profile.name : "Shell");
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b border-canvas-border px-2 py-1" role="tablist" aria-label="Terminals">
        {tabs.map((tab) => (
          <div
            key={tab.sessionId}
            role="tab"
            aria-selected={tab.sessionId === activeSessionId}
            className={clsx(
              "group flex h-7 items-center gap-1.5 rounded-md px-2 text-xs",
              tab.sessionId === activeSessionId ? "bg-canvas-raised text-text" : "text-text-muted hover:bg-canvas-raised",
            )}
          >
            {renaming === tab.sessionId ? (
              <Input
                autoFocus
                defaultValue={tab.title}
                className="h-6 w-28 text-xs"
                onBlur={(e) => {
                  rename(tab.sessionId, e.target.value.trim() || tab.title);
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => setActive(tab.sessionId)}
                onDoubleClick={() => setRenaming(tab.sessionId)}
                title="Double-click to rename"
              >
                {tab.title}
              </button>
            )}
            {tab.exited && <Badge tone="neutral">exited</Badge>}
            <button
              type="button"
              onClick={() => closeTab(tab.sessionId)}
              aria-label={`Close ${tab.title}`}
              className="text-text-faint hover:text-text"
            >
              ×
            </button>
          </div>
        ))}
        <div className="ml-auto flex items-center gap-1">
          <select
            value={profileChoice}
            onChange={(e) => setProfileChoice(e.target.value)}
            aria-label="Terminal profile for new tabs"
            className="h-7 rounded-md border border-canvas-border bg-canvas-subtle px-1.5 text-xs text-text"
          >
            <option value={DEFAULT_SHELL}>Default shell</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.shellAvailable ? "" : " (not found)"}
              </option>
            ))}
          </select>
          <Button size="sm" variant="ghost" onClick={newTab} aria-label="New terminal">
            + New
          </Button>
        </div>
      </div>

      {tabs.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-text-muted">
          <p>No terminals open.</p>
          <Button size="sm" variant="secondary" onClick={newTab}>
            Open a terminal
          </Button>
        </div>
      ) : (
        <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden bg-canvas px-2 py-1" aria-label="Terminal" />
      )}
    </div>
  );
}
