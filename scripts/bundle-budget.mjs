// Size budget of the production web bundle (docs/design/13-performance.md). `evaluateBundle` is pure
// so it can be unit-tested; `scripts/check-bundle-size.mjs` feeds it the real `apps/web/dist`.

/** Budgets are about 10% above the measured size of the bundle they were set on (2026-12-05). */
export const BUDGETS = {
  /** Entry chunk + everything `index.html` loads up front (script + modulepreload), gzipped. */
  initialGzipBytes: 600 * 1024,
  /** Same set, not compressed. */
  initialRawBytes: 1_900_000,
  /** No single initial chunk may grow back into the old 1.87 MB monolith. */
  largestInitialChunkRawBytes: 1_150_000,
  /** Any chunk loaded on demand (a screen, a tab), not compressed. */
  lazyChunkRawBytes: 340_000,
  /** The Workspace DAG canvas (@xyflow/react + its graph code): lazy, but allowed to be larger. */
  canvasChunkRawBytes: 700_000,
};

/** Chunks of the Workspace DAG canvas: never in the initial load, own (larger) lazy budget. */
export const CANVAS_CHUNK = /(?:xyflow|dag-canvas|DagCanvas|WorkspaceGraph)/i;

/** Route screens must stay out of the initial load: they are fetched on demand / in idle time. */
export const SCREEN_CHUNK = /(?:Routes|OverviewScreen|NotificationsScreen|TerminalPane|StashTab)-/;

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

/**
 * @param {{ initial: { name: string, raw: number, gzip: number }[], lazy: { name: string, raw: number }[] }} bundle
 * @param {typeof BUDGETS} [budgets]
 * @returns {string[]} one message per exceeded budget (empty: within budget)
 */
export function evaluateBundle(bundle, budgets = BUDGETS) {
  const problems = [];
  const raw = bundle.initial.reduce((sum, chunk) => sum + chunk.raw, 0);
  const gzip = bundle.initial.reduce((sum, chunk) => sum + chunk.gzip, 0);
  if (gzip > budgets.initialGzipBytes) {
    problems.push(`initial JS is ${kb(gzip)} gzipped, budget ${kb(budgets.initialGzipBytes)}`);
  }
  if (raw > budgets.initialRawBytes) {
    problems.push(`initial JS is ${kb(raw)}, budget ${kb(budgets.initialRawBytes)}`);
  }
  for (const chunk of bundle.initial) {
    if (chunk.raw > budgets.largestInitialChunkRawBytes) {
      problems.push(
        `initial chunk ${chunk.name} is ${kb(chunk.raw)}, budget ${kb(budgets.largestInitialChunkRawBytes)}`,
      );
    }
    if (CANVAS_CHUNK.test(chunk.name)) {
      problems.push(`canvas chunk ${chunk.name} is loaded up front; it must be lazy`);
    }
    if (SCREEN_CHUNK.test(chunk.name)) {
      problems.push(`screen chunk ${chunk.name} is loaded up front; it must be lazy`);
    }
  }
  for (const chunk of bundle.lazy) {
    const limit = CANVAS_CHUNK.test(chunk.name)
      ? budgets.canvasChunkRawBytes
      : budgets.lazyChunkRawBytes;
    if (chunk.raw > limit) {
      problems.push(`lazy chunk ${chunk.name} is ${kb(chunk.raw)}, budget ${kb(limit)}`);
    }
  }
  return problems;
}

/** Names of the scripts `index.html` loads at start-up (entry script and modulepreload links). */
export function initialScripts(indexHtml) {
  const names = new Set();
  for (const match of indexHtml.matchAll(/<(?:script|link)\b[^>]*>/g)) {
    const tag = match[0];
    const isScript = tag.startsWith('<script') && /type="module"/.test(tag);
    const isPreload = /rel="modulepreload"/.test(tag);
    if (!isScript && !isPreload) continue;
    const url = /(?:src|href)="([^"]+)"/.exec(tag)?.[1];
    if (url?.endsWith('.js')) names.add(url.replace(/^\//, ''));
  }
  return [...names];
}
