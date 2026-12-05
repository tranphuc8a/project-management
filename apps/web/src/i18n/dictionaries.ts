import { vi } from './locales/vi';
import type { Locale } from './types';

/**
 * The dictionaries that are in memory. Vietnamese (the source of every key and the fallback) ships
 * in the main bundle; `en` is its own chunk, fetched when the interface switches to English (the
 * language is applied only after the fetch, so there is no flash of the other language).
 */
const loaded: Partial<Record<Locale, Record<string, string>>> = { vi };

export function dictionaryOf(locale: Locale): Record<string, string> | undefined {
  return loaded[locale];
}

export function isLocaleLoaded(locale: Locale): boolean {
  return loaded[locale] !== undefined;
}

const pending = new Map<Locale, Promise<void>>();

export function loadLocale(locale: Locale): Promise<void> {
  if (isLocaleLoaded(locale)) return Promise.resolve();
  let promise = pending.get(locale);
  if (!promise) {
    promise = import('./locales/en')
      .then((module) => {
        loaded.en = module.en;
      })
      .finally(() => {
        pending.delete(locale);
      });
    pending.set(locale, promise);
  }
  return promise;
}
