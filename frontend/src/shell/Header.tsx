import { Button } from "../design-system/button";
import { Input } from "../design-system/input";

export function Header() {
  return (
    <header className="flex h-12 items-center gap-3 border-b border-canvas-border bg-canvas-subtle px-3">
      <span className="text-sm font-medium text-text-muted">Default Workspace</span>

      <div className="flex-1 px-4">
        <Input placeholder="Search…" aria-label="Global search" className="w-full max-w-sm" />
      </div>

      <Button variant="secondary" size="sm" aria-label="Open command palette (Ctrl+K)">
        ⌘K
      </Button>
      <Button variant="ghost" size="icon" aria-label="Notifications">
        🔔
      </Button>
      <Button variant="ghost" size="icon" aria-label="Settings">
        ⚙
      </Button>
    </header>
  );
}
