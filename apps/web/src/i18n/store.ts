import type { LanguagePreference, Locale } from './types';

/** `localStorage` key of the language choice (read before the first paint). */
export const LANGUAGE_STORAGE_KEY = 'dwp.ui.language';

/** Default: Vietnamese, fixed. Not derived from the browser so e2e and existing users stay put. */
export const DEFAULT_PREFERENCE: LanguagePreference = 'vi';

type Snapshot = { preference: LanguagePreference; locale: Locale };

let snapshot: Snapshot | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function systemLocale(): Locale {
  if (typeof navigator === 'undefined') return 'vi';
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
  const first = (languages[0] ?? '').toLowerCase();
  return first.startsWith('vi') ? 'vi' : 'en';
}

export function resolveLocale(preference: LanguagePreference): Locale {
  return preference === 'system' ? systemLocale() : preference;
}

export function parsePreference(value: unknown): LanguagePreference | null {
  return value === 'vi' || value === 'en' || value === 'system' ? value : null;
}

function readStored(): LanguagePreference {
  try {
    return parsePreference(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)) ?? DEFAULT_PREFERENCE;
  } catch {
    return DEFAULT_PREFERENCE;
  }
}

function current(): Snapshot {
  if (snapshot === null) {
    const preference = typeof window === 'undefined' ? DEFAULT_PREFERENCE : readStored();
    snapshot = { preference, locale: resolveLocale(preference) };
  }
  return snapshot;
}

function applyDocumentLanguage(locale: Locale): void {
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
}

function update(preference: LanguagePreference): void {
  const locale = resolveLocale(preference);
  const previous = current();
  if (previous.preference === preference && previous.locale === locale) return;
  snapshot = { preference, locale };
  applyDocumentLanguage(locale);
  for (const listener of listeners) listener();
}

export function getLocale(): Locale {
  return current().locale;
}

export function getLanguagePreference(): LanguagePreference {
  return current().preference;
}

/** Applies and remembers the choice; other tabs follow through the `storage` event. */
export function setLanguagePreference(preference: LanguagePreference): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, preference);
  } catch {
    // The choice still applies to this page when storage is unavailable.
  }
  update(preference);
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Reads the stored choice, sets `<html lang>` and starts following other tabs (`storage`) and the
 * system language (`languagechange`). Call once before the first paint; safe to call again.
 */
export function initI18n(): void {
  if (typeof window === 'undefined') return;
  snapshot = null;
  applyDocumentLanguage(current().locale);
  if (initialized) return;
  initialized = true;
  window.addEventListener('storage', (event) => {
    if (event.key !== LANGUAGE_STORAGE_KEY && event.key !== null) return;
    update(readStored());
  });
  window.addEventListener('languagechange', () => {
    const { preference, locale } = current();
    if (preference === 'system' && resolveLocale('system') !== locale) {
      snapshot = null;
      applyDocumentLanguage(current().locale);
      for (const listener of listeners) listener();
    }
  });
}
