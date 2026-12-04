import { dictionaryOf } from './dictionaries';
import { vi } from './locales/vi';
import { getLocale } from './store';
import type { Locale, MessageKey, MessageParams, PlaceholdersOf, TFunction } from './types';

const pluralRules = new Map<Locale, Intl.PluralRules>();

function pluralCategory(locale: Locale, count: number): string {
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale === 'vi' ? 'vi-VN' : 'en-US');
    pluralRules.set(locale, rules);
  }
  return rules.select(count);
}

function interpolate(text: string, params: MessageParams | undefined): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

function lookup(locale: Locale, key: string, count: number | null): string | undefined {
  const dictionary = dictionaryOf(locale);
  if (dictionary === undefined) return undefined;
  if (count !== null) {
    const exact = dictionary[`${key}_${pluralCategory(locale, count)}`];
    if (exact !== undefined) return exact;
    const other = dictionary[`${key}_other`];
    if (other !== undefined) return other;
  }
  return dictionary[key];
}

/**
 * Looks `key` up in `locale` (default: the current one), falls back to Vietnamese, then to the key
 * itself. `{name}` placeholders are filled from `params`; a numeric `n` also selects the plural
 * variant (`key_one`, `key_other`) through `Intl.PluralRules`.
 */
export function translateIn(locale: Locale, key: string, params?: MessageParams): string {
  const count = typeof params?.n === 'number' ? params.n : null;
  const text = lookup(locale, key, count) ?? lookup('vi', key, count) ?? key;
  return interpolate(text, params);
}

/** `t` for use outside React (callbacks, models): follows the current language at call time. */
export function translate<K extends MessageKey>(
  key: K,
  ...args: [PlaceholdersOf<K>] extends [never]
    ? [params?: MessageParams]
    : [params: Record<PlaceholdersOf<K>, string | number> & MessageParams]
): string {
  return translateIn(getLocale(), key, args[0] as MessageParams | undefined);
}

const bound = new Map<Locale, TFunction>();

/** A `t` bound to one locale (stable identity per locale, so it is safe in hook dependencies). */
export function translatorFor(locale: Locale): TFunction {
  let fn = bound.get(locale);
  if (!fn) {
    fn = ((key: string, params?: MessageParams) => translateIn(locale, key, params)) as TFunction;
    bound.set(locale, fn);
  }
  return fn;
}

/** For keys built at run time (`status.${state}`); the caller vouches that the key exists. */
export function translateDynamic(key: string, params?: MessageParams): string {
  return translateIn(getLocale(), key, params);
}

/** True when the Vietnamese source dictionary defines `key` (or a plural variant of it). */
export function hasMessageKey(key: string): boolean {
  return (
    key in vi ||
    Object.keys(vi).some(
      (name) => name.startsWith(`${key}_`) && /_(zero|one|two|few|many|other)$/.test(name),
    )
  );
}
