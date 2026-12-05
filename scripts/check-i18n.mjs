#!/usr/bin/env node
// i18n ratchet: counts the lines of apps/web/src that still hold hard-coded Vietnamese text
// (letters with Vietnamese diacritics outside comments) and compares them with
// scripts/i18n-baseline.json. The count may only go DOWN: a file that gains such lines, or a new
// file that has any, fails the check. Text belongs in apps/web/src/i18n/locales (see
// docs/design/12-glossary.md).
//
//   node scripts/check-i18n.mjs            check against the baseline (exit 1 on regression)
//   node scripts/check-i18n.mjs --update   lower the baseline to the current counts (never raises)
//   node scripts/check-i18n.mjs --list     print the offending lines of every file
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = join(root, 'apps', 'web', 'src');
const baselinePath = join(root, 'scripts', 'i18n-baseline.json');

/** Not user-facing product UI: the dictionaries themselves and the internal /_ds gallery. */
const EXCLUDED = [
  `src${sep}i18n${sep}`,
  `${sep}DesignSystemGallery.tsx`,
  `${sep}LayoutDemo.tsx`,
  `${sep}ListViewDemo.tsx`,
  `${sep}component-specs.ts`,
];

const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

function collect(directory, files = []) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) collect(path, files);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name)) files.push(path);
  }
  return files;
}

/** Replaces comments with spaces, keeping strings and line structure. */
function blankComments(source) {
  let out = '';
  let index = 0;
  let quote = null;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (quote) {
      out += char;
      if (char === '\\') {
        out += next ?? '';
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      index += 1;
      continue;
    }
    if (char === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') {
        out += ' ';
        index += 1;
      }
      continue;
    }
    if (char === '/' && next === '*') {
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        out += source[index] === '\n' ? '\n' : ' ';
        index += 1;
      }
      out += '  ';
      index += 2;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') quote = char;
    out += char;
    index += 1;
  }
  return out;
}

export function offendingLines(source) {
  return blankComments(source)
    .split('\n')
    .map((text, i) => ({ line: i + 1, text }))
    .filter(({ text }) => VIETNAMESE.test(text));
}

function scan() {
  const counts = {};
  const lines = {};
  for (const file of collect(sourceRoot)) {
    const key = relative(root, file).split(sep).join('/');
    if (EXCLUDED.some((part) => file.includes(part))) continue;
    const found = offendingLines(readFileSync(file, 'utf8'));
    if (found.length > 0) {
      counts[key] = found.length;
      lines[key] = found;
    }
  }
  return { counts, lines };
}

function readBaseline() {
  try {
    return JSON.parse(readFileSync(baselinePath, 'utf8'));
  } catch {
    return { total: Infinity, files: {} };
  }
}

function writeBaseline(counts) {
  const files = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  const total = Object.values(files).reduce((sum, value) => sum + value, 0);
  writeFileSync(
    baselinePath,
    `${JSON.stringify({ note: 'Lines with hard-coded Vietnamese text per file; may only decrease (npm run check:i18n -- --update).', total, files }, null, 2)}\n`,
  );
  return total;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = new Set(process.argv.slice(2));
  const { counts, lines } = scan();
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);

  if (args.has('--list')) {
    for (const [file, found] of Object.entries(lines)) {
      for (const { line, text } of found) console.log(`${file}:${line}: ${text.trim()}`);
    }
    console.log(
      `\n${total} line(s) with hard-coded Vietnamese in ${Object.keys(counts).length} file(s).`,
    );
    process.exit(0);
  }

  const baseline = readBaseline();

  if (args.has('--update')) {
    const regressions = Object.entries(counts).filter(
      ([file, count]) => count > (baseline.files?.[file] ?? 0),
    );
    if (regressions.length > 0 && Number.isFinite(baseline.total)) {
      console.error('Refusing to raise the baseline:');
      for (const [file, count] of regressions) {
        console.error(`  ${file}: ${baseline.files?.[file] ?? 0} -> ${count}`);
      }
      process.exit(1);
    }
    console.log(`Baseline written: ${writeBaseline(counts)} line(s) (was ${baseline.total}).`);
    process.exit(0);
  }

  const regressions = Object.entries(counts).filter(
    ([file, count]) => count > (baseline.files?.[file] ?? 0),
  );
  if (regressions.length > 0) {
    console.error(
      'check-i18n: hard-coded Vietnamese text grew. Put the text in the dictionary instead.',
    );
    for (const [file, count] of regressions) {
      const allowed = baseline.files?.[file] ?? 0;
      console.error(`  ${file}: ${count} line(s), baseline ${allowed}`);
      for (const { line, text } of (lines[file] ?? []).slice(0, 5)) {
        console.error(`    ${line}: ${text.trim().slice(0, 110)}`);
      }
    }
    console.error('See docs/design/12-glossary.md and apps/web/src/i18n/locales.');
    process.exit(1);
  }
  const below = Number.isFinite(baseline.total) ? baseline.total - total : 0;
  console.log(
    `check-i18n: ${total} line(s) with hard-coded Vietnamese (baseline ${baseline.total})` +
      (below > 0
        ? ` - ${below} below the baseline, run "npm run check:i18n -- --update" to lock it in.`
        : '.'),
  );
}
