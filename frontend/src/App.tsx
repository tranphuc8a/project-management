import { useEffect, useState, type ReactNode } from "react";
import { RouterProvider, createBrowserRouter } from "react-router-dom";
import { AppShell } from "./shell/AppShell";
import { PlaceholderScreen } from "./modules/PlaceholderScreen";
import { MODULE_MANIFEST } from "./modules/manifest";
import { ProjectListScreen } from "./modules/projects/ProjectListScreen";
import { ProjectDetailScreen } from "./modules/projects/ProjectDetailScreen";
import { EnvironmentEditor } from "./modules/environments/EnvironmentEditor";
import { SettingsScreen } from "./modules/settings/SettingsScreen";
import { ExecutionCenterScreen } from "./modules/executions/ExecutionCenterScreen";
import { TerminalWorkspace } from "./modules/terminals/TerminalWorkspace";
import { ProcessesScreen } from "./modules/processes/ProcessesScreen";
import { PortsScreen } from "./modules/ports/PortsScreen";
import { RepositoriesScreen } from "./modules/repositories/RepositoriesScreen";
import { RepositoryScreen } from "./modules/repositories/RepositoryScreen";
import { useShellPreferences } from "./state/shellPreferences";
import { useConnectionState } from "./state/connectionState";
import { getConfig } from "./api/client";
// Imported for their side effect: subscribing to realtime events from app start,
// so no execution output or terminal data is missed before a screen mounts.
import "./state/executions";
import "./state/terminalSessions";
import "./state/gitOperations";

// Real screens replace their manifest placeholders as each phase lands; every
// other destination stays a placeholder until its own phase.
const SCREEN_OVERRIDES: Record<string, ReactNode> = {
  projects: <ProjectListScreen />,
  environments: <EnvironmentEditor />,
  settings: <SettingsScreen />,
  executions: <ExecutionCenterScreen />,
  terminals: <TerminalWorkspace />,
  processes: <ProcessesScreen />,
  ports: <PortsScreen />,
  repositories: <RepositoriesScreen />,
};

const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      ...MODULE_MANIFEST.map((module) => ({
        path: module.route,
        element: SCREEN_OVERRIDES[module.id] ?? <PlaceholderScreen module={module} />,
      })),
      { path: "/projects/:id", element: <ProjectDetailScreen /> },
      { path: "/repositories/:projectId", element: <RepositoryScreen /> },
    ],
  },
]);

export function App() {
  const hydrate = useShellPreferences((s) => s.hydrate);
  const connect = useConnectionState((s) => s.connect);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    connect();
    getConfig()
      .then((config) => {
        hydrate({ sidebarCollapsed: config.sidebarCollapsed, bottomPanelSize: config.bottomPanelSize });
      })
      .catch(() => {
        // Backend not reachable yet (e.g. still starting) — keep shell defaults;
        // the connection-state store/status bar already reflects "connecting".
        hydrate({ sidebarCollapsed: false, bottomPanelSize: 240 });
      })
      .finally(() => setReady(true));
  }, [connect, hydrate]);

  if (!ready) {
    return <div className="flex h-screen w-screen items-center justify-center text-text-muted">Loading…</div>;
  }

  return <RouterProvider router={router} />;
}
