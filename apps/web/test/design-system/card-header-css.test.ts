import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// FB-E: jsdom has no layout, so the guard against overlapping text in a card header is the CSS
// contract itself (the real boxes are measured in e2e/card-geometry.spec.ts): short fields keep
// their size, a field with shortened text is the only one that shrinks, and the header never
// lets a long value squeeze its neighbour.
const css = readFileSync(
  join(import.meta.dirname, '../../src/design-system/ListView/list-view.css'),
  'utf8',
);

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\>:]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  expect(match, `rule ${selector}`).not.toBeNull();
  return match?.[1] ?? '';
}

describe('card header (dwp-fl-primary)', () => {
  it('does not let a short field shrink or wrap', () => {
    const body = rule('.dwp-fl-primary > .dwp-field');
    expect(body).toMatch(/flex:\s*none/);
    expect(body).toMatch(/white-space:\s*nowrap/);
    expect(body).toMatch(/max-width:\s*100%/);
  });

  it('gives the rest of the line to the field with shortened text, which may shrink to zero', () => {
    const body = rule('.dwp-fl-primary > .dwp-field:has(.dwp-trunc)');
    expect(body).toMatch(/flex:\s*1 1 0/);
    expect(body).toMatch(/min-width:\s*0/);
  });

  it('no longer grows the first field by its content size (the cause of the overlap)', () => {
    expect(css).not.toMatch(/\.dwp-fl-primary > \.dwp-field:first-child\s*\{[^}]*flex:\s*1 1 auto/);
  });

  it('shortened text stays one line with an ellipsis', () => {
    const trunc = readFileSync(
      join(import.meta.dirname, '../../src/design-system/truncated-text.css'),
      'utf8',
    );
    expect(trunc).toMatch(/\.dwp-trunc\s*\{[^}]*white-space:\s*nowrap/);
    expect(trunc).toMatch(/\.dwp-trunc\s*\{[^}]*text-overflow:\s*ellipsis/);
  });
});
