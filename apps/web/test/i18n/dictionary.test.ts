import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '../../src/i18n/locales/en';
import { common as enCommon } from '../../src/i18n/locales/en/common';
import { ds as enDs } from '../../src/i18n/locales/en/ds';
import { shell as enShell } from '../../src/i18n/locales/en/shell';
import { vi } from '../../src/i18n/locales/vi';
import { common as viCommon } from '../../src/i18n/locales/vi/common';
import { ds as viDs } from '../../src/i18n/locales/vi/ds';
import { shell as viShell } from '../../src/i18n/locales/vi/shell';

const viEntries = Object.entries(vi) as [string, string][];
const enRecord = en as Record<string, string>;
const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string).sort();
}

describe('dictionaries', () => {
  it('vi and en have exactly the same keys', () => {
    expect(Object.keys(enRecord).sort()).toEqual(Object.keys(vi).sort());
  });

  it('area files do not redefine each other’s keys', () => {
    const areas = [viCommon, viShell, viDs].map((area) => Object.keys(area));
    expect(areas.flat().length).toBe(new Set(areas.flat()).size);
    const enAreas = [enCommon, enShell, enDs].map((area) => Object.keys(area));
    expect(enAreas.flat().length).toBe(new Set(enAreas.flat()).size);
  });

  it('every key keeps the same {placeholders} in both languages', () => {
    const mismatched = viEntries
      .filter(
        ([key, text]) => placeholders(text).join() !== placeholders(enRecord[key] ?? '').join(),
      )
      .map(([key]) => key);
    expect(mismatched).toEqual([]);
  });

  it('plural keys come in _one/_other pairs in both languages', () => {
    for (const dictionary of [vi as Record<string, string>, enRecord]) {
      const keys = Object.keys(dictionary);
      for (const key of keys) {
        if (key.endsWith('_one')) expect(keys).toContain(`${key.slice(0, -4)}_other`);
        if (key.endsWith('_other')) expect(keys).toContain(`${key.slice(0, -6)}_one`);
      }
    }
  });

  it('the English dictionary contains no Vietnamese letters', () => {
    const offenders = Object.entries(enRecord)
      .filter(([, text]) => VIETNAMESE.test(text))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it('no value is empty or a TODO marker', () => {
    for (const dictionary of [vi as Record<string, string>, enRecord]) {
      for (const [key, text] of Object.entries(dictionary)) {
        expect(text.trim(), key).not.toBe('');
        expect(text, key).not.toMatch(/\b(TODO|FIXME|XXX)\b/);
      }
    }
  });

  it('every literal t()/translate() key in the source exists in the dictionary', () => {
    const root = join(__dirname, '../../src');
    const files: string[] = [];
    const walk = (directory: string) => {
      for (const name of readdirSync(directory)) {
        const path = join(directory, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && !path.includes(`${join('src', 'i18n')}`))
          files.push(path);
      }
    };
    walk(root);
    const known = new Set(
      Object.keys(vi).map((key) => key.replace(/_(zero|one|two|few|many|other)$/, '')),
    );
    const missing: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/\b(?:t|translate)\(\s*'([a-z][\w]*(?:\.[\w]+)+)'/g)) {
        if (!known.has(match[1] as string)) missing.push(`${file}: ${match[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
