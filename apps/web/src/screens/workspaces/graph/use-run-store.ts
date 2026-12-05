import { createContext, useContext, useSyncExternalStore } from 'react';
import type { RunHeader, RunNodeStore } from './run-store';
import type { NodeView } from './node-state';

export const RunStoreContext = createContext<RunNodeStore | null>(null);

export function useRunStore(): RunNodeStore {
  const store = useContext(RunStoreContext);
  if (!store) throw new Error('RunStoreContext is missing');
  return store;
}

/** One node's view; re-renders only when that node's view changes. */
export function useNodeView(store: RunNodeStore, id: string): NodeView {
  return useSyncExternalStore(
    (callback) => store.subscribeNode(id, callback),
    () => store.getView(id),
    () => store.getView(id),
  );
}

export function useIsSelected(store: RunNodeStore, id: string): boolean {
  return useSyncExternalStore(
    (callback) => store.subscribeNode(id, callback),
    () => store.getSelected() === id,
    () => false,
  );
}

export function useIsFocused(store: RunNodeStore, id: string): boolean {
  return useSyncExternalStore(
    (callback) => store.subscribeNode(id, callback),
    () => store.getFocused() === id,
    () => false,
  );
}

/** Changes whenever anything in the store changes (run bar, detail panel). */
export function useStoreVersion(store: RunNodeStore): number {
  return useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
}

export function useRunHeader(store: RunNodeStore): RunHeader | null {
  return useSyncExternalStore(store.subscribe, store.getHeader, store.getHeader);
}

export function useSelectedId(store: RunNodeStore): string | null {
  return useSyncExternalStore(store.subscribe, store.getSelected, store.getSelected);
}

export function useFocusedId(store: RunNodeStore): string | null {
  return useSyncExternalStore(store.subscribe, store.getFocused, store.getFocused);
}
