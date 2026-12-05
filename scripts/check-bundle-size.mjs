// Fails when the production web bundle outgrows its budget. Run after `npm run build -w @dwp/web`:
//   npm run check:bundle            (checks apps/web/dist)
//   node scripts/check-bundle-size.mjs <dist-dir>
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { evaluateBundle, initialScripts } from './bundle-budget.mjs';

const dist = resolve(process.argv[2] ?? 'apps/web/dist');
let indexHtml;
try {
  indexHtml = readFileSync(join(dist, 'index.html'), 'utf8');
} catch {
  console.error(`No build found in ${dist}; run \`npm run build -w @dwp/web\` first.`);
  process.exit(2);
}

const measure = (name) => {
  const content = readFileSync(join(dist, name));
  return {
    name: name.replace(/^assets\//, ''),
    raw: content.length,
    gzip: gzipSync(content).length,
  };
};
const initialNames = new Set(initialScripts(indexHtml));
const allJs = readdirSync(join(dist, 'assets'))
  .filter((file) => file.endsWith('.js'))
  .map((file) => `assets/${file}`);
const initial = [...initialNames].map(measure);
const lazy = allJs.filter((name) => !initialNames.has(name)).map(measure);

const kb = (bytes) => (bytes / 1024).toFixed(1).padStart(8);
console.log('initial chunks (raw KB / gzip KB):');
for (const chunk of initial) console.log(`  ${kb(chunk.raw)} ${kb(chunk.gzip)}  ${chunk.name}`);
console.log(
  `  ${kb(initial.reduce((sum, c) => sum + c.raw, 0))} ${kb(initial.reduce((sum, c) => sum + c.gzip, 0))}  TOTAL initial`,
);
const biggestLazy = [...lazy].sort((a, b) => b.raw - a.raw).slice(0, 3);
console.log(
  `lazy chunks: ${lazy.length}; largest: ${biggestLazy.map((c) => `${c.name} ${kb(c.raw).trim()} KB`).join(', ')}`,
);

const problems = evaluateBundle({ initial, lazy });
if (problems.length > 0) {
  console.error(`\nBundle budget exceeded:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('\nBundle within budget.');
