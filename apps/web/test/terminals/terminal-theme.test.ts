import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  terminalSearchColors,
  terminalTheme,
} from '../../src/design-system/terminal-theme';

describe('terminal theme', () => {
  for (const mode of ['dark', 'light'] as const) {
    it(`keeps ${mode} text, cursor and search highlights readable (WCAG AA)`, () => {
      const palette = terminalTheme(mode);
      expect(contrastRatio(palette.foreground, palette.background)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(palette.cursor, palette.background)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(palette.foreground, palette.selectionBackground)).toBeGreaterThanOrEqual(
        4.5,
      );
      const search = terminalSearchColors(mode);
      expect(contrastRatio(palette.foreground, search.matchBackground)).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(palette.foreground, search.activeMatchBackground),
      ).toBeGreaterThanOrEqual(4.5);
      // Bright white / black can be low-contrast by design; xterm's minimumContrastRatio lifts them.
      for (const key of ['red', 'green', 'blue', 'magenta', 'cyan'] as const) {
        expect(
          contrastRatio(palette[key], palette.background),
          `${mode} ${key}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
