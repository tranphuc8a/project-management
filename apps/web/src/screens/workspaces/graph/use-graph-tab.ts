import { useCallback, useState } from 'react';
import { noteLocationReplaced } from '../../../shell/navigation';

// Which view of the dependency graph the Workspace screen shows: the classic list, the canvas, the
// run timeline or the run comparison (the last two: FB-D7b-1).
// Remembered in the URL (`?tab=canvas`, shareable) and in this browser. The canvas is the default
// from 768 px up; below that the list is (the canvas there is for looking only, docs/design/15 §5.7).

export const GRAPH_TABS = ['list', 'canvas', 'timeline', 'compare'] as const;
export type GraphTab = (typeof GRAPH_TABS)[number];
/** Default on a screen wide enough for the canvas. */
export const DEFAULT_GRAPH_TAB: GraphTab = 'canvas';
/** Default on a narrow screen. */
export const NARROW_GRAPH_TAB: GraphTab = 'list';
/** Viewport width (px) from which the canvas is the default tab. */
export const CANVAS_DEFAULT_MIN_WIDTH = 768;
export const GRAPH_TAB_STORAGE_KEY = 'dwp.workspace.graphTab';

export function isGraphTab(value: unknown): value is GraphTab {
  return typeof value === 'string' && (GRAPH_TABS as readonly string[]).includes(value);
}

/** URL first, then the remembered choice, then the default for the width. Anything unreadable is ignored. */
export function initialGraphTab(
  search: string,
  stored: string | null,
  viewportWidth: number = CANVAS_DEFAULT_MIN_WIDTH,
): GraphTab {
  const fromUrl = new URLSearchParams(search).get('tab');
  if (isGraphTab(fromUrl)) return fromUrl;
  if (isGraphTab(stored)) return stored;
  return viewportWidth >= CANVAS_DEFAULT_MIN_WIDTH ? DEFAULT_GRAPH_TAB : NARROW_GRAPH_TAB;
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
    initialGraphTab(window.location.search, readStored(), window.innerWidth),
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

/**
 * The run and node a link points at (`?run=<runId>&node=<memberId>`, used by the notification
 * "Open run/node" button). Either is `null` when absent or empty.
 */
export function readRunNodeParams(search: string): { runId: string | null; nodeId: string | null } {
  const params = new URLSearchParams(search);
  return { runId: params.get('run') || null, nodeId: params.get('node') || null };
}
