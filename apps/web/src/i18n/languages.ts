import type { Locale } from './types';

/**
 * Each language is written in itself, in every UI language, so a person who cannot read the
 * current language can still find theirs. These are the only intentional Vietnamese literals in
 * the English UI.
 */
export const LANGUAGE_NATIVE_NAMES: Record<Locale, string> = {
  vi: 'Tiếng Việt',
  en: 'English',
};
