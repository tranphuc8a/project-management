import { useRef, useState } from "react";
import { useShellPreferences } from "../state/shellPreferences";
import { Button } from "../design-system/button";

const MIN_SIZE = 32;
const COLLAPSED_SIZE = 32;
const EXPANDED_DEFAULT = 240;

export function BottomPanel() {
  const size = useShellPreferences((s) => s.bottomPanelSize);
  const setBottomPanelSize = useShellPreferences((s) => s.setBottomPanelSize);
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
        <span className="text-xs font-medium uppercase tracking-wide text-text-faint">
          Terminal / Output
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setBottomPanelSize(collapsed ? EXPANDED_DEFAULT : COLLAPSED_SIZE)}
        >
          {collapsed ? "Expand" : "Collapse"}
        </Button>
      </div>
      {!collapsed && (
        <div className="flex-1 overflow-auto px-3 pb-2 text-sm text-text-muted">
          No terminal sessions yet — the Terminal module ships in a later phase.
        </div>
      )}
    </div>
  );
}
