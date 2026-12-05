import { useCallback, useState } from 'react';

// Which panes of a Repository tab are shown. One small JSON object in localStorage; a private
// window or blocked storage just means the defaults apply on every visit.

export const PANE_PREFS_KEY = 'dwp.repo.panes.v1';

export type PaneVisibility = Record<string, boolean>;

export function parsePaneVisibility(raw: string | null | undefined): PaneVisibility {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    const result: PaneVisibility = {};
    for (const [key, shown] of Object.entries(value)) {
      if (typeof shown === 'boolean') result[key] = shown;
    }
    return result;
  } catch {
    return {};
  }
}

function read(): PaneVisibility {
  try {
    return parsePaneVisibility(window.localStorage.getItem(PANE_PREFS_KEY));
  } catch {
    return {};
  }
}

function write(value: PaneVisibility): void {
  try {
    window.localStorage.setItem(PANE_PREFS_KEY, JSON.stringify(value));
  } catch {
    // Not remembered; the pane still toggles.
  }
}

/** Shown / hidden state of the panes of one tab, remembered per `scope.pane` key. */
export function usePaneVisibility(scope: string) {
  const [stored, setStored] = useState<PaneVisibility>(read);
  const isShown = useCallback(
    (pane: string, fallback = true) => stored[`${scope}.${pane}`] ?? fallback,
    [stored, scope],
  );
  const setShown = useCallback(
    (pane: string, shown: boolean) => {
      setStored((current) => {
        const next = { ...current, [`${scope}.${pane}`]: shown };
        write(next);
        return next;
      });
    },
    [scope],
  );
  return { isShown, setShown };
}
