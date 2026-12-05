import { describe, expect, it } from 'vitest';
import { BUDGETS, evaluateBundle, initialScripts } from '../../../../scripts/bundle-budget.mjs';

const chunk = (name: string, raw: number, gzip = raw / 3) => ({ name, raw, gzip });

describe('bundle budget', () => {
  it('accepts the split bundle the budget was set on', () => {
    const problems = evaluateBundle({
      initial: [
        chunk('index-a.js', 402_000, 108_000),
        chunk('vendor-react-b.js', 217_000, 67_000),
        chunk('vendor-data-c.js', 130_000, 37_000),
        chunk('vendor-antd-d.js', 1_003_000, 317_000),
      ],
      lazy: [chunk('xterm-e.js', 321_000), chunk('ProjectsRoutes-f.js', 120_000)],
    });
    expect(problems).toEqual([]);
  });

  it('rejects a monolithic entry chunk', () => {
    const problems = evaluateBundle({
      initial: [chunk('index-a.js', 1_870_000, 562_000)],
      lazy: [],
    });
    expect(problems.join('\n')).toMatch(/initial chunk index-a\.js/);
  });

  it('rejects growth of the compressed initial load', () => {
    const problems = evaluateBundle({
      initial: [chunk('index-a.js', 900_000, BUDGETS.initialGzipBytes + 1)],
      lazy: [],
    });
    expect(problems.join('\n')).toMatch(/gzipped/);
  });

  it('rejects a screen chunk that is loaded up front', () => {
    const problems = evaluateBundle({
      initial: [chunk('index-a.js', 100_000), chunk('ProjectsRoutes-b.js', 100_000)],
      lazy: [],
    });
    expect(problems.join('\n')).toMatch(/ProjectsRoutes-b\.js .* must be lazy/);
  });

  it('rejects an oversized lazy chunk', () => {
    const problems = evaluateBundle({
      initial: [chunk('index-a.js', 100_000)],
      lazy: [chunk('Big-b.js', BUDGETS.lazyChunkRawBytes + 1)],
    });
    expect(problems.join('\n')).toMatch(/lazy chunk Big-b\.js/);
  });
});

describe('initialScripts', () => {
  it('lists the entry script and modulepreload links but not stylesheets or icons', () => {
    const html = `<html><head>
      <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
      <script type="module" crossorigin src="/assets/index-a.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/vendor-react-b.js">
      <link rel="stylesheet" crossorigin href="/assets/index-c.css">
    </head></html>`;
    expect(initialScripts(html)).toEqual(['assets/index-a.js', 'assets/vendor-react-b.js']);
  });

  it('gives the lazy Workspace DAG canvas chunk a larger budget but keeps it out of the initial load', () => {
    const canvas = { name: 'xyflow-AbC123.js', raw: 450_000 };
    expect(evaluateBundle({ initial: [], lazy: [canvas] })).toEqual([]);
    expect(evaluateBundle({ initial: [], lazy: [{ ...canvas, raw: 800_000 }] })).toHaveLength(1);
    expect(evaluateBundle({ initial: [{ ...canvas, gzip: 100_000 }], lazy: [] })).toEqual(
      expect.arrayContaining([expect.stringContaining('canvas chunk')]),
    );
    expect(
      evaluateBundle({ initial: [], lazy: [{ name: 'Other-1.js', raw: 450_000 }] }),
    ).toHaveLength(1);
  });
});

describe('Workspace DAG canvas chunk', () => {
  it('may be larger than an ordinary lazy chunk, within its own budget', () => {
    const lazy = [chunk('xyflow-AbC123.js', BUDGETS.lazyChunkRawBytes + 100_000)];
    expect(evaluateBundle({ initial: [], lazy })).toEqual([]);
    const tooBig = [chunk('xyflow-AbC123.js', BUDGETS.canvasChunkRawBytes + 1)];
    expect(evaluateBundle({ initial: [], lazy: tooBig })).toHaveLength(1);
  });

  it('must not be part of the initial load', () => {
    const problems = evaluateBundle({ initial: [chunk('xyflow-AbC123.js', 100_000)], lazy: [] });
    expect(problems.join()).toContain('must be lazy');
  });
});
