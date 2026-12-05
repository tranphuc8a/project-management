import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { vi } from '../../src/i18n/locales/vi';

// A `wsdag.*` string that nothing reads is dead weight in both dictionaries and a trap for the next
// translator: this keeps the namespace honest (FB-D6). A key counts as used when its literal is in
// the source, when it is the base of a `_one/_other` plural, or when a template builds its prefix.

const root = join(__dirname, '../../src');

function sourceFiles(directory: string, found: string[] = []): string[] {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) {
      if (path.includes(join('src', 'i18n', 'locales'))) continue;
      sourceFiles(path, found);
    } else if (/\.(ts|tsx)$/.test(name)) {
      found.push(path);
    }
  }
  return found;
}

describe('wsdag.* dictionary keys', () => {
  const source = sourceFiles(root)
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
  const dynamicPrefixes = [...source.matchAll(/['"`](wsdag\.[\w.]*?)\$\{/g)].map(
    (m) => m[1] as string,
  );
  const keys = Object.keys(vi).filter((key) => key.startsWith('wsdag.'));

  it('has keys to check', () => {
    expect(keys.length).toBeGreaterThan(300);
  });

  it('every key is read by the source', () => {
    const unused = keys.filter((key) => {
      const base = key.replace(/_(zero|one|two|few|many|other)$/, '');
      const literal = [`'${base}'`, `"${base}"`, `\`${base}\``].some((quoted) =>
        source.includes(quoted),
      );
      return !literal && !dynamicPrefixes.some((prefix) => base.startsWith(prefix));
    });
    expect(unused).toEqual([]);
  });
});
