import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LANGUAGE_STORAGE_KEY,
  antdLocales,
  compareText,
  formatBytes,
  formatDateTime,
  formatDuration,
  formatFileSize,
  formatPercent,
  formatUptime,
  getLanguagePreference,
  getLocale,
  initI18n,
  isLocaleLoaded,
  labelTable,
  setLanguagePreference,
  translate,
  translateDynamic,
  translateIn,
} from '../../src/i18n';

beforeEach(() => {
  window.localStorage.clear();
  initI18n();
  setLanguagePreference('vi');
});

afterEach(() => {
  setLanguagePreference('vi');
  window.localStorage.clear();
});

describe('translate', () => {
  it('defaults to Vietnamese and interpolates {name}', () => {
    expect(getLocale()).toBe('vi');
    expect(translate('palette.go', { name: 'Projects' })).toBe('Mở Projects');
    expect(translateIn('en', 'palette.go', { name: 'Projects' })).toBe('Open Projects');
  });

  it('picks the plural variant with Intl.PluralRules', () => {
    expect(translateIn('en', 'palette.count', { n: 1 })).toBe('1 result');
    expect(translateIn('en', 'palette.count', { n: 5 })).toBe('5 results');
    expect(translateIn('vi', 'palette.count', { n: 1 })).toBe('1 kết quả');
    expect(translateIn('vi', 'palette.count', { n: 0 })).toBe('0 kết quả');
  });

  it('keeps unknown placeholders and falls back to the key itself', () => {
    expect(translateIn('en', 'palette.go')).toBe('Open {name}');
    expect(translateDynamic('no.such.key')).toBe('no.such.key');
  });

  it('follows the language at call time', () => {
    setLanguagePreference('en');
    expect(translate('nav.settings')).toBe('Settings');
    setLanguagePreference('vi');
    expect(translate('nav.settings')).toBe('Cài đặt');
  });

  it('labelTable reads through the current language', () => {
    const labels = labelTable({ a: 'nav.files', b: 'nav.notifications' });
    expect(labels.b).toBe('Thông báo');
    setLanguagePreference('en');
    expect(labels.b).toBe('Notifications');
    expect(Object.values(labels)).toEqual(['Files', 'Notifications']);
  });
});

describe('language preference', () => {
  it('is stored, sets <html lang> and follows another tab through the storage event', () => {
    setLanguagePreference('en');
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('en');
    expect(document.documentElement.lang).toBe('en');

    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'vi');
    window.dispatchEvent(new StorageEvent('storage', { key: LANGUAGE_STORAGE_KEY }));
    expect(getLocale()).toBe('vi');
    expect(document.documentElement.lang).toBe('vi');
  });

  it('ignores unknown stored values and resolves "system" from the browser language', () => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'fr');
    initI18n();
    expect(getLanguagePreference()).toBe('vi');

    setLanguagePreference('system');
    expect(getLanguagePreference()).toBe('system');
    expect(['vi', 'en']).toContain(getLocale());
  });

  it('exposes an antd locale for each language', () => {
    expect(antdLocales.vi.locale).toBe('vi');
    expect(antdLocales.en.locale).toBe('en');
    expect(antdLocales.vi.Form?.optional).not.toBe(antdLocales.en.Form?.optional);
  });
});

describe('format', () => {
  it('keeps the vi-VN look and switches with the language', () => {
    const when = new Date(2026, 0, 5, 14, 30, 0);
    expect(formatDateTime(when, { hour12: false })).toBe(
      when.toLocaleString('vi-VN', { hour12: false }),
    );
    setLanguagePreference('en');
    expect(formatDateTime(when)).toBe(when.toLocaleString('en-US'));
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('not a date')).toBe('—');
  });

  it('formats sizes, percent, durations and uptime in both languages', () => {
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatFileSize(1536)).toBe('1.5 KiB');
    expect(formatPercent(12.34)).toBe('12.3%');
    expect(formatDuration(65_000, 'vi')).toBe('1 phút 5 giây');
    expect(formatDuration(65_000, 'en')).toBe('1 min 5 s');
    expect(formatUptime(90_000, 'vi')).toBe('1 ngày 1 giờ');
    expect(formatUptime(90_000, 'en')).toBe('1 d 1 h');
    expect(formatUptime(-1)).toBe('—');
  });

  it('compares text with the collator of the language', () => {
    expect(compareText('a', 'b')).toBeLessThan(0);
    expect(['b', 'á', 'a'].sort((l, r) => compareText(l, r, 'vi'))).toEqual(['a', 'á', 'b']);
  });
});

describe('lazy English dictionary', () => {
  it('applies the language once its dictionary is loaded and keeps the latest choice', async () => {
    expect(isLocaleLoaded('en')).toBe(true);
    await setLanguagePreference('en');
    expect(getLocale()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    await setLanguagePreference('vi');
    expect(getLocale()).toBe('vi');
  });
});
