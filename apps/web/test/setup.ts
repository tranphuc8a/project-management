import { loadLocale } from '../src/i18n';

// `en` is a lazy chunk in the app; unit tests read both languages synchronously.
await loadLocale('en');
