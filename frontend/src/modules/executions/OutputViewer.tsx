import { useEffect, useRef, useState, type ReactNode } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import { OUTPUT_LINE_CAP, useExecutions } from "../../state/executions";
import { isActive, type OutputLine } from "../../api/executions";
import { searchDecorations, terminalOptions } from "../../design-system/terminal-theme";
import { Input } from "../../design-system/input";
import { Button } from "../../design-system/button";
import { ExecutionStateBadge, formatDuration } from "./ExecutionStateBadge";

type StreamFilter = "all" | "stdout" | "stderr";

const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

/** stderr gets a red gutter marker, engine messages are shown in yellow; the line's own colors are kept. */
function formatLine(line: OutputLine): string {
  if (line.text.startsWith("[portal] ")) return `${YELLOW}▌ ${line.text}${RESET}\r\n`;
  if (line.stream === "stderr") return `${RED}▌${RESET} ${line.text}${RESET}\r\n`;
  return `${DIM} ${RESET} ${line.text}${RESET}\r\n`;
}

/**
 * Execution output in a read-only xterm: ANSI colors, bounded scrollback, and a
 * virtualized renderer come for free, so huge output never grows the DOM
 * (research.md "One rendering engine for both execution output and terminals").
 */
export function OutputViewer({ executionId, actions }: { executionId: number; actions?: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const written = useRef<{ first: number; last: number; filter: StreamFilter }>({ first: 0, last: 0, filter: "all" });
  const [filter, setFilter] = useState<StreamFilter>("all");
  const [query, setQuery] = useState("");
  const [regex, setRegex] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const execution = useExecutions((s) => s.executions[executionId]);
  const lines = useExecutions((s) => s.lines[executionId]);
  const truncated = useExecutions((s) => s.truncated[executionId]);

  useEffect(() => {
    setLoadError(null);
    useExecutions
      .getState()
      .loadExecution(executionId)
      .catch((error: Error) => setLoadError(error.message));
  }, [executionId]);

  useEffect(() => {
    const terminal = new Terminal({ ...terminalOptions, disableStdin: true, scrollback: OUTPUT_LINE_CAP });
    const fit = new FitAddon();
    const search = new SearchAddon();
    terminal.loadAddon(fit);
    terminal.loadAddon(search);
    terminal.open(containerRef.current!);
    fit.fit();
    terminalRef.current = terminal;
    searchRef.current = search;
    written.current = { first: 0, last: 0, filter: "all" };

    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(containerRef.current!);
    return () => {
      observer.disconnect();
      terminal.dispose();
      terminalRef.current = null;
    };
  }, [executionId]);

  // Writes only what is new; rewrites everything when the filter changes or
  // older lines were merged in ahead of what is already on screen.
  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal || !lines || lines.length === 0) return;
    const shown = (line: OutputLine) => filter === "all" || line.stream === filter;
    const previous = written.current;

    if (previous.first === 0 || previous.filter !== filter || lines[0].seq < previous.first) {
      terminal.reset();
      terminal.write(lines.filter(shown).map(formatLine).join(""));
    } else {
      const fresh = lines.filter((line) => line.seq > previous.last && shown(line));
      if (fresh.length > 0) terminal.write(fresh.map(formatLine).join(""));
    }
    written.current = { first: lines[0].seq, last: lines[lines.length - 1].seq, filter };
  }, [lines, filter]);

  // Re-render once a second while running so the duration ticks.
  useEffect(() => {
    if (!execution?.startedAt || execution.endedAt) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [execution?.startedAt, execution?.endedAt]);

  function find(direction: "next" | "previous") {
    if (!query) return;
    const options = { regex, caseSensitive: false, decorations: searchDecorations };
    try {
      if (direction === "next") searchRef.current?.findNext(query, options);
      else searchRef.current?.findPrevious(query, options);
    } catch {
      // An invalid regex while the developer is still typing it.
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {execution && <ExecutionStateBadge state={execution.state} />}
        {execution && (
          <span className="text-xs text-text-muted">
            #{execution.id}
            {execution.attemptNumber > 1 ? ` · attempt ${execution.attemptNumber}` : ""}
            {" · "}
            {formatDuration(execution.startedAt, execution.endedAt)}
            {execution.exitCode !== null ? ` · exit ${execution.exitCode}` : ""}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <Input
            placeholder={regex ? "Regex…" : "Search output…"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && find(e.shiftKey ? "previous" : "next")}
            aria-label="Search output"
            className="h-7 w-48"
          />
          <Button
            size="sm"
            variant={regex ? "primary" : "ghost"}
            onClick={() => setRegex((r) => !r)}
            aria-pressed={regex}
            title="Regular expression"
          >
            .*
          </Button>
          <Button size="sm" variant="ghost" onClick={() => find("previous")} aria-label="Previous match">
            ↑
          </Button>
          <Button size="sm" variant="ghost" onClick={() => find("next")} aria-label="Next match">
            ↓
          </Button>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as StreamFilter)}
            aria-label="Output stream filter"
            className="h-7 rounded-md border border-canvas-border bg-canvas-subtle px-1.5 text-xs text-text"
          >
            <option value="all">stdout + stderr</option>
            <option value="stdout">stdout</option>
            <option value="stderr">stderr</option>
          </select>
          {actions}
        </div>
      </div>
      {truncated && (
        <p className="text-xs text-text-faint">
          Showing the most recent {OUTPUT_LINE_CAP.toLocaleString()} lines — older output was trimmed.
        </p>
      )}
      {loadError && <p className="text-sm text-status-danger">Could not load output: {loadError}</p>}
      <div
        ref={containerRef}
        className="min-h-[200px] flex-1 overflow-hidden rounded-md border border-canvas-border bg-canvas p-1"
        aria-label="Execution output"
      />
      {lines === undefined && !loadError && <p className="text-xs text-text-faint">Loading output…</p>}
      {lines?.length === 0 && execution && (
        <p className="text-xs text-text-faint">
          {isActive(execution.state) ? "No output yet." : "This run produced no output."}
        </p>
      )}
    </div>
  );
}
