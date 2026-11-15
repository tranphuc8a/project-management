import { useRef, useState } from "react";
import { Link, useMatch } from "react-router-dom";
import { useShellPreferences } from "../state/shellPreferences";
import { Button } from "../design-system/button";
import { TerminalTabs } from "../modules/terminals/TerminalTabs";

const MIN_SIZE = 32;
const COLLAPSED_SIZE = 32;
const EXPANDED_DEFAULT = 240;

export function BottomPanel() {
  const size = useShellPreferences((s) => s.bottomPanelSize);
  const setBottomPanelSize = useShellPreferences((s) => s.setBottomPanelSize);
  // Derived from the route during render — not set by the page in an effect —
  // so the two views never both mount the same terminal element.
  const workspaceOpen = useMatch("/terminals") !== null;
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef<{ y: number; size: number } | null>(null);

  const collapsed = size <= COLLAPSED_SIZE;

  function onDragStart(event: React.PointerEvent) {
    dragStart.current = { y: event.clientY, size };
    setDragging(true);
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onDragMove(event: React.PointerEvent) {
    if (!dragStart.current) return;
    const delta = dragStart.current.y - event.clientY;
    setBottomPanelSize(Math.max(MIN_SIZE, dragStart.current.size + delta));
  }

  function onDragEnd() {
    dragStart.current = null;
    setDragging(false);
  }

  if (workspaceOpen) {
    // The full page shows the terminals now (a terminal can be shown in one place
    // at a time), so the panel steps down to one line instead of taking space
    // from the page. The saved panel size is left as it was.
    return (
      <div
        className="flex items-center border-t border-canvas-border bg-canvas-subtle px-3 text-xs text-text-faint"
        style={{ height: COLLAPSED_SIZE }}
      >
        <span className="font-medium uppercase tracking-wide">Terminal</span>
        <span className="ml-2 normal-case">· shown in the <Link to="/terminals" className="text-accent hover:underline">Terminal Workspace</Link> above</span>
      </div>
    );
  }

  return (
    <div
      className="flex flex-col border-t border-canvas-border bg-canvas-subtle"
      style={{ height: size }}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize bottom panel"
        onPointerDown={onDragStart}
        onPointerMove={dragging ? onDragMove : undefined}
        onPointerUp={onDragEnd}
        className="h-1 w-full cursor-row-resize bg-transparent hover:bg-accent/40"
      />
      <div className="flex items-center justify-between px-3 py-1">
        <span className="text-xs font-medium uppercase tracking-wide text-text-faint">Terminal</span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setBottomPanelSize(collapsed ? EXPANDED_DEFAULT : COLLAPSED_SIZE)}
        >
          {collapsed ? "Expand" : "Collapse"}
        </Button>
      </div>
      {!collapsed && (
        <div className="min-h-0 flex-1">
          <TerminalTabs />
        </div>
      )}
    </div>
  );
}
