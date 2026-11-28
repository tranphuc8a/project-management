import { useCallback, useEffect, useState } from 'react';
import { readPanelPrefs, writePanelPrefs, type PanelPrefs, type PanelTabKey } from './panel-model';

export type PanelPrefsControls = PanelPrefs & {
  setOpen: (open: boolean | ((current: boolean) => boolean)) => void;
  setTab: (tab: PanelTabKey) => void;
  setHeight: (height: number) => void;
  setAutoFollow: (value: boolean) => void;
};

/** Open/closed, active tab, height and auto-follow of the bottom panel, remembered per browser. */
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
  const setHeight = useCallback((height: number) => setPrefs((c) => ({ ...c, height })), []);
  const setAutoFollow = useCallback(
    (autoFollow: boolean) => setPrefs((c) => ({ ...c, autoFollow })),
    [],
  );

  return { ...prefs, setOpen, setTab, setHeight, setAutoFollow };
}
