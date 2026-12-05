import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clampSplitRatio,
  defaultTrayOpen,
  readLayoutPrefs,
  writeLayoutPrefs,
  type LayoutPrefs,
} from './page-model';

// Read-modify-write on every change keeps several screens (and tabs) from overwriting each
// other's keys: the stored object is the source of truth, React state only mirrors one key.
function update(change: (prefs: LayoutPrefs) => LayoutPrefs) {
  writeLayoutPrefs(change(readLayoutPrefs()));
}

/** Open/closed state of a screen's Tray, remembered per `key`. */
export function useTrayState(
  key: string,
): [boolean, (open: boolean | ((current: boolean) => boolean)) => void] {
  const [open, setOpenState] = useState<boolean>(() => {
    const stored = readLayoutPrefs().tray[key];
    if (typeof stored === 'boolean') return stored;
    return defaultTrayOpen(typeof window === 'undefined' ? 0 : window.innerWidth);
  });
  const openRef = useRef(open);
  openRef.current = open;

  const setOpen = useCallback(
    (value: boolean | ((current: boolean) => boolean)) => {
      const next = typeof value === 'function' ? value(openRef.current) : value;
      openRef.current = next;
      setOpenState(next);
      update((prefs) => ({ ...prefs, tray: { ...prefs.tray, [key]: next } }));
    },
    [key],
  );

  // A different screen reuses the hook with another key.
  useEffect(() => {
    const stored = readLayoutPrefs().tray[key];
    const next =
      typeof stored === 'boolean'
        ? stored
        : defaultTrayOpen(typeof window === 'undefined' ? 0 : window.innerWidth);
    openRef.current = next;
    setOpenState(next);
  }, [key]);

  return [open, setOpen];
}

/** Share of the first pane of a split, remembered per `key`; `null` until the user resizes. */
export function useSplitRatio(key: string): [number | null, (ratio: number) => void] {
  const [ratio, setRatioState] = useState<number | null>(
    () => readLayoutPrefs().split[key] ?? null,
  );
  const setRatio = useCallback(
    (value: number) => {
      const next = clampSplitRatio(value);
      setRatioState(next);
      update((prefs) => ({ ...prefs, split: { ...prefs.split, [key]: next } }));
    },
    [key],
  );
  return [ratio, setRatio];
}
