import type { vi } from './locales/vi';

/** Languages the interface is translated into. `vi` is the source of truth for every key. */
export type Locale = 'vi' | 'en';
export const LOCALES: readonly Locale[] = ['vi', 'en'] as const;

/** What the user picks: a fixed language, or "follow the system language". */
export type LanguagePreference = Locale | 'system';
export const LANGUAGE_PREFERENCES: readonly LanguagePreference[] = ['vi', 'en', 'system'] as const;

export type ViDictionary = typeof vi;

/**
 * A dictionary of one locale: exactly the keys of `vi` (a missing or extra key is a type error
 * when a locale file is declared as `Dictionary<typeof viFile>`).
 */
export type Dictionary<Source extends Record<string, string>> = { [K in keyof Source]: string };

const PLURAL_SUFFIXES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
export type PluralCategory = (typeof PLURAL_SUFFIXES)[number];
type PluralVariant<K extends string> = K extends `${infer Base}_${PluralCategory}` ? Base : K;

/** Every dictionary key; plural variants (`files.count_one`, `files.count_other`) share one key. */
export type MessageKey = PluralVariant<keyof ViDictionary & string>;

type Placeholders<Text extends string> = Text extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Placeholders<Rest>
  : never;

// Direct indexing (not `Extract<keyof ViDictionary, …>`): that scan made `PlainKey` quadratic in the
// number of keys and hit "Type instantiation is excessively deep" past ~1,500 keys. Plural
// variants share their placeholders (dictionary test), so `_other` stands for the whole family.
type TextsOf<K extends string> = K extends keyof ViDictionary
  ? ViDictionary[K]
  : `${K}_other` extends keyof ViDictionary
    ? ViDictionary[`${K}_other`]
    : never;

/** The `{name}` placeholders of a key's Vietnamese text. */
export type PlaceholdersOf<K extends MessageKey> = Placeholders<TextsOf<K> & string>;

/** Keys without placeholders: safe to store in tables and to pass around as plain data. */
export type PlainKey = {
  [K in MessageKey]: [PlaceholdersOf<K>] extends [never] ? K : never;
}[MessageKey];

export type MessageParams = Record<string, string | number>;

/** `t('key')` or `t('key', { n, name })`; a key with placeholders requires them (`n` picks plurals). */
export type TFunction = <K extends MessageKey>(
  key: K,
  ...args: [PlaceholdersOf<K>] extends [never]
    ? [params?: MessageParams]
    : [params: Record<PlaceholdersOf<K>, string | number> & MessageParams]
) => string;

export { PLURAL_SUFFIXES };
