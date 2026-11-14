import { useEffect, useState } from "react";
import { RouterProvider, createBrowserRouter } from "react-router-dom";
import { AppShell } from "./shell/AppShell";
import { PlaceholderScreen } from "./modules/PlaceholderScreen";
import { MODULE_MANIFEST } from "./modules/manifest";
import { useShellPreferences } from "./state/shellPreferences";
import { useConnectionState } from "./state/connectionState";
import { getConfig } from "./api/client";

const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: MODULE_MANIFEST.map((module) => ({
      path: module.route,
      element: <PlaceholderScreen module={module} />,
    })),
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
