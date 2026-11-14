import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { BottomPanel } from "./BottomPanel";
import { StatusBar } from "./StatusBar";

export function AppShell() {
  return (
    <div className="flex h-screen w-screen overflow-hidden">
      {/* Below the sm breakpoint the sidebar overlays content instead of squeezing it
          into an unusable width (spec.md Edge Cases: narrow viewport). */}
      <div className="max-sm:absolute max-sm:z-20 max-sm:h-full">
        <Sidebar />
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <Header />
        <main className="min-h-0 flex-1 overflow-auto p-4">
          <Outlet />
        </main>
        <BottomPanel />
        <StatusBar />
      </div>
    </div>
  );
}
