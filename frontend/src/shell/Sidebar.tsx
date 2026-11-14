import { NavLink } from "react-router-dom";
import { clsx } from "clsx";
import { MODULE_MANIFEST } from "../modules/manifest";
import { useShellPreferences } from "../state/shellPreferences";
import { Button } from "../design-system/button";

export function Sidebar() {
  const collapsed = useShellPreferences((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useShellPreferences((s) => s.setSidebarCollapsed);

  return (
    <aside
      className={clsx(
        "flex h-full flex-col border-r border-canvas-border bg-canvas-subtle transition-[width] duration-150",
        collapsed ? "w-14" : "w-56",
      )}
    >
      <div className="flex items-center justify-between px-2 py-2">
        {!collapsed && <span className="px-1 text-sm font-semibold text-text">Workspace Portal</span>}
        <Button
          variant="ghost"
          size="icon"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={() => setSidebarCollapsed(!collapsed)}
        >
          {collapsed ? "»" : "«"}
        </Button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-1" aria-label="Primary">
        {MODULE_MANIFEST.map((module) => (
          <NavLink
            key={module.id}
            to={module.route}
            end={module.route === "/"}
            className={({ isActive }) =>
              clsx(
                "flex h-8 items-center gap-2 rounded-md px-2 text-sm transition-colors",
                isActive
                  ? "bg-accent-muted text-text"
                  : "text-text-muted hover:bg-canvas-raised hover:text-text",
              )
            }
          >
            <span aria-hidden className="w-4 shrink-0 text-center text-xs">
              ●
            </span>
            {!collapsed && <span className="truncate">{module.label}</span>}
          </NavLink>
        ))}
      </nav>
    </aside>
  );
}
