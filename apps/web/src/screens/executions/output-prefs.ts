import { useCallback, useSyncExternalStore } from 'react';

// How the output is shown, remembered per browser. Filters, searches and "clear" are NOT stored
// here: they belong to one view of one execution.

export type OutputMode = 'text' | 'terminal';

export type OutputPrefs = {
  /** Text is the default (and the accessible option); Terminal renders the same log in xterm. */
  mode: OutputMode;
  /** Wrap long lines in the Text view. */
  wrap: boolean;
  /** Tint stderr chunks in the Terminal view. */
  tintStderr: boolean;
};

export const OUTPUT_PREFS_KEY = 'dwp.exec.output.v1';
export const DEFAULT_OUTPUT_PREFS: OutputPrefs = { mode: 'text', wrap: true, tintStderr: true };

export function parseOutputPrefs(raw: string | null): OutputPrefs {
  if (!raw) return DEFAULT_OUTPUT_PREFS;
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof OutputPrefs, unknown>> | null;
    if (typeof value !== 'object' || value === null) return DEFAULT_OUTPUT_PREFS;
    return {
      mode: value.mode === 'terminal' ? 'terminal' : 'text',
      wrap: value.wrap === false ? false : true,
      tintStderr: value.tintStderr === false ? false : true,
    };
  } catch {
    return DEFAULT_OUTPUT_PREFS;
  }
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

let cached: { raw: string | null; prefs: OutputPrefs } | null = null;
const listeners = new Set<() => void>();

function readPrefs(): OutputPrefs {
  const raw = storage()?.getItem(OUTPUT_PREFS_KEY) ?? null;
  if (cached && cached.raw === raw) return cached.prefs;
  cached = { raw, prefs: parseOutputPrefs(raw) };
  return cached.prefs;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === OUTPUT_PREFS_KEY || event.key === null) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** The saved display options, shared by every viewer (and every tab). */
export function useOutputPrefs(): [OutputPrefs, (patch: Partial<OutputPrefs>) => void] {
  const prefs = useSyncExternalStore(subscribe, readPrefs, () => DEFAULT_OUTPUT_PREFS);
  const update = useCallback((patch: Partial<OutputPrefs>) => {
    const next = { ...readPrefs(), ...patch };
    try {
      storage()?.setItem(OUTPUT_PREFS_KEY, JSON.stringify(next));
    } catch {
      // Storage may be full or blocked: the choice then lasts until reload only.
    }
    cached = { raw: storage()?.getItem(OUTPUT_PREFS_KEY) ?? null, prefs: next };
    for (const listener of listeners) listener();
  }, []);
  return [prefs, update];
}

// --- "clear screen" cut-off, per execution, per tab session -------------------------------------

const CLEARED_PREFIX = 'dwp.exec.cleared.v1:';

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** Lines up to this seq were cleared from the screen of `executionId` (0 = nothing cleared). */
export function readClearedAt(executionId: string | undefined): number {
  if (!executionId) return 0;
  const value = Number(sessionStore()?.getItem(CLEARED_PREFIX + executionId) ?? 0);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function writeClearedAt(executionId: string | undefined, seq: number): void {
  if (!executionId) return;
  try {
    if (seq > 0) sessionStore()?.setItem(CLEARED_PREFIX + executionId, String(seq));
    else sessionStore()?.removeItem(CLEARED_PREFIX + executionId);
  } catch {
    // The cut-off then lasts until the viewer unmounts.
  }
}
