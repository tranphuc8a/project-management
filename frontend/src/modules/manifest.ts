export interface ModulePlaceholder {
  id: string;
  label: string;
  /** Lucide-style icon glyph placeholder; swapped for a real icon set in a later phase. */
  icon: string;
  route: string;
}

/**
 * The 11 product modules (prompt.md section 4.2 Global Sidebar), driven from a
 * single manifest (Constitution IV) instead of 11 hardcoded routes/components.
 * Adding a 12th destination later is one entry here.
 */
export const MODULE_MANIFEST: ModulePlaceholder[] = [
  { id: "overview", label: "Overview", icon: "layout-dashboard", route: "/" },
  { id: "projects", label: "Projects", icon: "folder-kanban", route: "/projects" },
  { id: "workspaces", label: "Workspaces", icon: "layers", route: "/workspaces" },
  { id: "executions", label: "Executions", icon: "play-circle", route: "/executions" },
  { id: "terminals", label: "Terminals", icon: "terminal-square", route: "/terminals" },
  { id: "processes", label: "Processes", icon: "cpu", route: "/processes" },
  { id: "ports", label: "Ports", icon: "plug", route: "/ports" },
  { id: "repositories", label: "Repositories", icon: "git-branch", route: "/repositories" },
  { id: "environments", label: "Environments", icon: "sliders-horizontal", route: "/environments" },
  { id: "workflows", label: "Workflows", icon: "workflow", route: "/workflows" },
  { id: "settings", label: "Settings", icon: "settings", route: "/settings" },
];
