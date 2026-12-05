import { createContext, useContext } from 'react';
import type { ViewModeApi } from './useViewMode';

/**
 * Provided by the AppShell so a screen can react to Focus/fullscreen (hide its own header, show a
 * pill, ask to leave) without owning the state. Prefer CSS where it is enough: the shell sets
 * `data-view` on `.dwp-app-layout`, and anything marked `data-focus-hide` is hidden in Focus.
 */
export const ViewModeContext = createContext<ViewModeApi | null>(null);

/** `null` outside the AppShell (tests, harnesses): treat as normal mode. */
export function useViewModeContext(): ViewModeApi | null {
  return useContext(ViewModeContext);
}
