import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dwpCssVars } from '../../src/design-system/theme';
import { navigationRoutes } from '../../src/shell/navigation';
import { isPageKind } from '../../src/design-system/layout/page-model';

const SRC = join(import.meta.dirname, '..', '..', 'src');

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? cssFiles(path) : path.endsWith('.css') ? [path] : [];
  });
}

const SPACING =
  /^\s*(margin|padding|gap|row-gap|column-gap|inset|(?:margin|padding)-[a-z-]+)\s*:[^;]*\d\s*px/;

function rawPixelSpacing(file: string): string[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => SPACING.test(line))
    .map(({ line, number }) => `${relative(SRC, file)}:${number}: ${line.trim()}`);
}

describe('role tokens (docs/design/10-layout-redesign.md §B7)', () => {
  it.each(['compact', 'comfortable'] as const)(
    'defines every role token in %s density',
    (density) => {
      const vars = dwpCssVars('dark', density);
      for (const name of [
        '--dwp-gutter',
        '--dwp-gap-block',
        '--dwp-gap-inline',
        '--dwp-gap-tight',
        '--dwp-pad-pane',
        '--dwp-pad-form',
        '--dwp-bar-height',
        '--dwp-row-height',
        '--dwp-scrollbar-size',
      ]) {
        expect(vars[name as `--${string}`], name).toBeTruthy();
      }
    },
  );

  it('builds the role tokens on the one spacing scale', () => {
    const vars = dwpCssVars('light', 'compact');
    expect(vars['--dwp-gutter']).toBe('var(--dwp-space-4)');
    expect(vars['--dwp-gap-block']).toBe('var(--dwp-space-3)');
    expect(vars['--dwp-gap-inline']).toBe('var(--dwp-space-2)');
    expect(vars['--dwp-gap-tight']).toBe('var(--dwp-space-1)');
    expect(vars['--dwp-pad-pane']).toBe('var(--dwp-space-2)');
    expect(vars['--dwp-pad-form']).toBe('var(--dwp-space-3)');
    expect(vars['--dwp-bar-height']).toBe('36px');
    expect(vars['--dwp-row-height']).toBe('28px');
    expect(dwpCssVars('light', 'comfortable')['--dwp-row-height']).toBe('32px');
  });
});

describe('spacing is written with tokens, not pixels', () => {
  // Ratchet: the screens written before the role tokens still have a few raw values (hairline
  // gaps, a visually-hidden offset). The number may only go down; new CSS uses tokens.
  const LEGACY_RAW_PIXEL_LINES = 7;

  it('keeps the new layout files free of raw pixel spacing', () => {
    const own = cssFiles(join(SRC, 'design-system', 'layout')).flatMap(rawPixelSpacing);
    expect(own).toEqual([]);
  });

  it('does not add raw pixel spacing anywhere else', () => {
    const all = cssFiles(SRC).flatMap(rawPixelSpacing);
    expect(all.length).toBeLessThanOrEqual(LEGACY_RAW_PIXEL_LINES);
  });
});

describe('route table', () => {
  it('declares a page kind for each of the 13 routes', () => {
    expect(navigationRoutes).toHaveLength(13);
    expect(new Set(navigationRoutes.map((route) => route.key)).size).toBe(13);
    for (const route of navigationRoutes) expect(isPageKind(route.kind), route.key).toBe(true);
  });
});
