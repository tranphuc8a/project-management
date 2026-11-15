import { TerminalTabs } from "./TerminalTabs";

/** Full-page view of the same sessions the bottom panel shows (which steps aside while this is open). */
export function TerminalWorkspace() {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-canvas-border">
      <TerminalTabs />
    </div>
  );
}
