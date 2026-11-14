import { create } from "zustand";
import { updateConfig } from "../api/client";

interface ShellPreferencesState {
  sidebarCollapsed: boolean;
  bottomPanelSize: number;
  hydrated: boolean;
  hydrate: (values: { sidebarCollapsed: boolean; bottomPanelSize: number }) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setBottomPanelSize: (size: number) => void;
}

export const useShellPreferences = create<ShellPreferencesState>((set, get) => ({
  sidebarCollapsed: false,
  bottomPanelSize: 240,
  hydrated: false,
  hydrate: (values) => set({ ...values, hydrated: true }),
  setSidebarCollapsed: (collapsed) => {
    set({ sidebarCollapsed: collapsed });
    if (get().hydrated) void updateConfig({ sidebarCollapsed: collapsed });
  },
  setBottomPanelSize: (size) => {
    const safeSize = Math.max(0, Math.round(size));
    set({ bottomPanelSize: safeSize });
    if (get().hydrated) void updateConfig({ bottomPanelSize: safeSize });
  },
}));
