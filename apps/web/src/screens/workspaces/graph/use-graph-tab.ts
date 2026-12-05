import { useCallback, useState } from 'react';
import { noteLocationReplaced } from '../../../shell/navigation';

// Which view of the dependency graph the Workspace screen shows: the classic list or the canvas.
// Remembered in the URL (`?tab=canvas`, shareable) and in this browser; the list stays the default
// until the canvas has had its release (FB-D6 flips `DEFAULT_GRAPH_TAB`).

export const GRAPH_TABS = ['list', 'canvas'] as const;
export type GraphTab = (typeof GRAPH_TABS)[number];
export const DEFAULT_GRAPH_TAB: GraphTab = 'list';
export const GRAPH_TAB_STORAGE_KEY = 'dwp.workspace.graphTab';

export function isGraphTab(value: unknown): value is GraphTab {
  return typeof value === 'string' && (GRAPH_TABS as readonly string[]).includes(value);
}

/** URL first, then the remembered choice, then the default. Anything unreadable is ignored. */
export function initialGraphTab(search: string, stored: string | null): GraphTab {
  const fromUrl = new URLSearchParams(search).get('tab');
  if (isGraphTab(fromUrl)) return fromUrl;
  if (isGraphTab(stored)) return stored;
  return DEFAULT_GRAPH_TAB;
}

function readStored(): string | null {
  try {
    return window.localStorage.getItem(GRAPH_TAB_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function useGraphTab(): [GraphTab, (tab: GraphTab) => void] {
  const [tab, setTab] = useState<GraphTab>(() =>
    initialGraphTab(window.location.search, readStored()),
  );
  const change = useCallback((next: GraphTab) => {
    setTab(next);
    try {
      window.localStorage.setItem(GRAPH_TAB_STORAGE_KEY, next);
    } catch {
      // A blocked storage only costs the memory of the choice.
    }
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    noteLocationReplaced();
  }, []);
  return [tab, change];
}
