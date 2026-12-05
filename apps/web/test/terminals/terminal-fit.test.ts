import { describe, expect, it } from 'vitest';
import { isFittable, MIN_FIT_HEIGHT, MIN_FIT_WIDTH } from '../../src/design-system/terminal-fit';

describe('isFittable', () => {
  it('refuses a hidden host: 0x0 would shrink xterm to 2 columns and tell the PTY', () => {
    expect(isFittable(0, 0)).toBe(false);
    expect(isFittable(800, 0)).toBe(false);
    expect(isFittable(0, 600)).toBe(false);
  });

  it('refuses a sliver (a collapsing panel on its way to zero) and bad measurements', () => {
    expect(isFittable(MIN_FIT_WIDTH - 1, 600)).toBe(false);
    expect(isFittable(800, MIN_FIT_HEIGHT - 1)).toBe(false);
    expect(isFittable(Number.NaN, 600)).toBe(false);
    expect(isFittable(800, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('accepts a real size', () => {
    expect(isFittable(MIN_FIT_WIDTH, MIN_FIT_HEIGHT)).toBe(true);
    expect(isFittable(1022, 560)).toBe(true);
  });
});
