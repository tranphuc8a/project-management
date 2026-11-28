import { useMemo, useSyncExternalStore } from 'react';
import { formatterFor, type Formatter } from './format';
import { getLanguagePreference, getLocale, setLanguagePreference, subscribeLocale } from './store';
import { translatorFor } from './translate';
import type { LanguagePreference, Locale, TFunction } from './types';

/** The current locale; re-renders the component when the language changes. */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getLocale, () => 'vi' as const);
}

/** `const { t } = useT()`; `t` changes identity with the language so memo hooks refresh. */
export function useT(): { t: TFunction; locale: Locale } {
  const locale = useLocale();
  return useMemo(() => ({ t: translatorFor(locale), locale }), [locale]);
}

/** `Intl` formatters (date, number, size, duration, collation) for the current language. */
export function useFormat(): Formatter {
  const locale = useLocale();
  return useMemo(() => formatterFor(locale), [locale]);
}

/** The chosen language (`vi`, `en` or `system`), the language in effect and the setter. */
export function useLanguage(): {
  preference: LanguagePreference;
  locale: Locale;
  setPreference: (preference: LanguagePreference) => void;
} {
  const locale = useLocale();
  const preference = useSyncExternalStore(
    subscribeLocale,
    getLanguagePreference,
    () => 'vi' as const,
  );
  return useMemo(
    () => ({ preference, locale, setPreference: setLanguagePreference }),
    [preference, locale],
  );
}
