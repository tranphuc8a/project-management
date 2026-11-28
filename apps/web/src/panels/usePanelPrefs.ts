import { useCallback, useEffect, useState } from 'react';
import {
  heightToRatio,
  readPanelPrefs,
  writePanelPrefs,
  type PanelPrefs,
  type PanelTabKey,
} from './panel-model';

export type PanelPrefsControls = PanelPrefs & {
  setOpen: (open: boolean | ((current: boolean) => boolean)) => void;
  setTab: (tab: PanelTabKey) => void;
  /** Stores the share of the column a drag/key/reset resulted in. */
  setRatio: (ratio: number) => void;
  /** Convenience for a pixel height measured against `columnHeight`. */
  setHeight: (height: number, columnHeight: number) => void;
  setMaximized: (maximized: boolean | ((current: boolean) => boolean)) => void;
  setAutoFollow: (value: boolean) => void;
};

/**
 * Open/closed, active tab, size (ratio of the content column), maximized and auto-follow of the
 * bottom panel, remembered per browser (`dwp.bottomPanel.v2`; v1 in px is migrated on first read).
 */
export function usePanelPrefs(): PanelPrefsControls {
  const [prefs, setPrefs] = useState<PanelPrefs>(() => readPanelPrefs());

  useEffect(() => {
    writePanelPrefs(prefs);
  }, [prefs]);

  const setOpen = useCallback((open: boolean | ((current: boolean) => boolean)) => {
    setPrefs((current) => ({
      ...current,
      open: typeof open === 'function' ? open(current.open) : open,
    }));
  }, []);
  const setTab = useCallback((tab: PanelTabKey) => setPrefs((c) => ({ ...c, tab })), []);
  const setRatio = useCallback((ratio: number) => setPrefs((c) => ({ ...c, ratio })), []);
  const setHeight = useCallback(
    (height: number, columnHeight: number) =>
      setPrefs((c) => ({ ...c, ratio: heightToRatio(height, columnHeight) })),
    [],
  );
  const setMaximized = useCallback((maximized: boolean | ((current: boolean) => boolean)) => {
    setPrefs((current) => ({
      ...current,
      maximized: typeof maximized === 'function' ? maximized(current.maximized) : maximized,
    }));
  }, []);
  const setAutoFollow = useCallback(
    (autoFollow: boolean) => setPrefs((c) => ({ ...c, autoFollow })),
    [],
  );

  return { ...prefs, setOpen, setTab, setRatio, setHeight, setMaximized, setAutoFollow };
}
