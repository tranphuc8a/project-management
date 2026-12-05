import { useCallback, useSyncExternalStore } from 'react';

// How a diff is laid out: one column (unified) or two (side by side). One choice for every diff of
// the Repository screen, remembered in localStorage; blocked storage keeps it for the session only.

export type DiffMode = 'unified' | 'split';

export const DIFF_MODE_KEY = 'dwp.repo.diffmode.v1';

export function parseDiffMode(raw: string | null | undefined): DiffMode {
  return raw === 'split' ? 'split' : 'unified';
}

let current: DiffMode | null = null;
const listeners = new Set<() => void>();

function read(): DiffMode {
  if (current === null) {
    try {
      current = parseDiffMode(window.localStorage.getItem(DIFF_MODE_KEY));
    } catch {
      current = 'unified';
    }
  }
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The diff layout and its setter; every viewer on the page follows the same value. */
export function useDiffMode(): [DiffMode, (mode: DiffMode) => void] {
  const mode = useSyncExternalStore(subscribe, read, () => 'unified' as DiffMode);
  const set = useCallback((next: DiffMode) => {
    current = next;
    try {
      window.localStorage.setItem(DIFF_MODE_KEY, next);
    } catch {
      /* storage is blocked: the choice lives for this session */
    }
    listeners.forEach((listener) => listener());
  }, []);
  return [mode, set];
}
