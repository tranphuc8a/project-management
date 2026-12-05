import { getLocale } from './store';
import { translateIn } from './translate';
import type { Locale } from './types';

/** BCP 47 tag `Intl` gets for each UI locale (Vietnamese keeps the `vi-VN` look used so far). */
export function intlLocale(locale: Locale = getLocale()): string {
  return locale === 'vi' ? 'vi-VN' : 'en-US';
}

const EMPTY = '—';

type DateInput = Date | number | string;

function toDate(value: DateInput): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Date and time. Without `options` this is the locale's default numeric date + time. */
export function formatDateTime(
  value: DateInput | null | undefined,
  options?: Intl.DateTimeFormatOptions,
  locale: Locale = getLocale(),
): string {
  if (value === null || value === undefined) return EMPTY;
  const date = toDate(value);
  return Number.isNaN(date.getTime()) ? EMPTY : date.toLocaleString(intlLocale(locale), options);
}

export function formatDate(
  value: DateInput | null | undefined,
  options?: Intl.DateTimeFormatOptions,
  locale: Locale = getLocale(),
): string {
  if (value === null || value === undefined) return EMPTY;
  const date = toDate(value);
  return Number.isNaN(date.getTime())
    ? EMPTY
    : date.toLocaleDateString(intlLocale(locale), options);
}

export function formatTime(
  value: DateInput | null | undefined,
  options?: Intl.DateTimeFormatOptions,
  locale: Locale = getLocale(),
): string {
  if (value === null || value === undefined) return EMPTY;
  const date = toDate(value);
  return Number.isNaN(date.getTime())
    ? EMPTY
    : date.toLocaleTimeString(intlLocale(locale), options);
}

/** "5 minutes ago" / "5 phút trước", picked by the largest fitting unit. */
export function formatRelativeTime(
  value: DateInput,
  now: number = Date.now(),
  locale: Locale = getLocale(),
): string {
  const seconds = Math.round((toDate(value).getTime() - now) / 1000);
  const format = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: 'auto' });
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(seconds, 'second');
}

export function formatNumber(
  value: number | null | undefined,
  options?: Intl.NumberFormatOptions,
  locale: Locale = getLocale(),
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY;
  return value.toLocaleString(intlLocale(locale), options);
}

/** `value` is already a percentage (42.5 → "42.5%"), rounded to one decimal. */
export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY;
  return `${Math.round(value * 10) / 10}%`;
}

/** Process memory style: B, then KB/MB/GB/TB with one decimal under 10. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return EMPTY;
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/** File size style: B, KiB, MiB (one decimal). */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return EMPTY;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round((bytes / 1024) * 10) / 10} KiB`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MiB`;
}

/** Elapsed time: "850 ms", "3.2 s", "2 min 5 s". */
export function formatDuration(
  ms: number | null | undefined,
  locale: Locale = getLocale(),
): string {
  if (ms === null || ms === undefined) return EMPTY;
  if (ms < 1000) return `${ms} ms`;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60)
    return translateIn(locale, 'format.duration.minSec', { m: minutes, s: seconds });
  return translateIn(locale, 'format.duration.hourMin', {
    h: Math.floor(minutes / 60),
    m: minutes % 60,
  });
}

/** Machine uptime: "3 ngày 4 giờ" / "3 d 4 h". */
export function formatUptime(
  seconds: number | null | undefined,
  locale: Locale = getLocale(),
): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return EMPTY;
  }
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return translateIn(locale, 'format.uptime.dayHour', { d: days, h: hours });
  if (hours > 0) return translateIn(locale, 'format.uptime.hourMin', { h: hours, m: minutes });
  return translateIn(locale, 'format.uptime.min', { m: minutes });
}

const collators = new Map<Locale, Intl.Collator>();

/** Locale-aware text order (accents and case aware), for sorting names. */
export function compareText(left: string, right: string, locale: Locale = getLocale()): number {
  let collator = collators.get(locale);
  if (!collator) {
    collator = new Intl.Collator(intlLocale(locale));
    collators.set(locale, collator);
  }
  return collator.compare(left, right);
}

/** `Intl`-based formatters bound to a locale (what `useFormat()` returns). */
export function formatterFor(locale: Locale) {
  return {
    locale,
    dateTime: (value: DateInput | null | undefined, options?: Intl.DateTimeFormatOptions) =>
      formatDateTime(value, options, locale),
    date: (value: DateInput | null | undefined, options?: Intl.DateTimeFormatOptions) =>
      formatDate(value, options, locale),
    time: (value: DateInput | null | undefined, options?: Intl.DateTimeFormatOptions) =>
      formatTime(value, options, locale),
    relativeTime: (value: DateInput, now?: number) => formatRelativeTime(value, now, locale),
    number: (value: number | null | undefined, options?: Intl.NumberFormatOptions) =>
      formatNumber(value, options, locale),
    percent: formatPercent,
    bytes: formatBytes,
    fileSize: formatFileSize,
    duration: (ms: number | null | undefined) => formatDuration(ms, locale),
    uptime: (seconds: number | null | undefined) => formatUptime(seconds, locale),
    compare: (left: string, right: string) => compareText(left, right, locale),
  };
}

export type Formatter = ReturnType<typeof formatterFor>;
