import type { Mode } from './theme';

/**
 * xterm colours for each portal mode. Background / foreground / cursor / selection come from the
 * same palette as the shell tokens (`--dwp-surface`, `--dwp-text`, `--dwp-primary`); the 16 ANSI
 * colours follow the GitHub dark / light sets so command output keeps its meaning in both modes.
 */
export type TerminalPalette = {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  selectionInactiveBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
};

const palettes: Record<Mode, TerminalPalette> = {
  dark: {
    background: '#0d1117',
    foreground: '#e6edf3',
    cursor: '#79b3ff',
    cursorAccent: '#0d1117',
    selectionBackground: '#264f78',
    selectionInactiveBackground: '#1f3a57',
    black: '#484f58',
    red: '#ff7b72',
    green: '#3fb950',
    yellow: '#d29922',
    blue: '#58a6ff',
    magenta: '#bc8cff',
    cyan: '#39c5cf',
    white: '#b1bac4',
    brightBlack: '#6e7681',
    brightRed: '#ffa198',
    brightGreen: '#56d364',
    brightYellow: '#e3b341',
    brightBlue: '#79c0ff',
    brightMagenta: '#d2a8ff',
    brightCyan: '#56d4dd',
    brightWhite: '#f0f6fc',
  },
  light: {
    background: '#ffffff',
    foreground: '#1f2328',
    cursor: '#0969da',
    cursorAccent: '#ffffff',
    selectionBackground: '#b6d6ff',
    selectionInactiveBackground: '#d6e6fa',
    black: '#24292f',
    red: '#cf222e',
    green: '#116329',
    yellow: '#4d2d00',
    blue: '#0969da',
    magenta: '#8250df',
    cyan: '#1b7c83',
    white: '#6e7781',
    brightBlack: '#57606a',
    brightRed: '#a40e26',
    brightGreen: '#1a7f37',
    brightYellow: '#633c01',
    brightBlue: '#218bff',
    brightMagenta: '#a475f9',
    brightCyan: '#3192aa',
    brightWhite: '#8c959f',
  },
};

export function terminalTheme(mode: Mode): TerminalPalette {
  return palettes[mode];
}

/** Search highlights (xterm needs `#RRGGBB`). */
export function terminalSearchColors(mode: Mode) {
  return mode === 'dark'
    ? {
        matchBackground: '#5a4a00',
        matchBorder: '#d29922',
        matchOverviewRuler: '#d29922',
        activeMatchBackground: '#8a5a00',
        activeMatchBorder: '#ffffff',
        activeMatchColorOverviewRuler: '#f0883e',
      }
    : {
        matchBackground: '#fff1b8',
        matchBorder: '#8f5f00',
        matchOverviewRuler: '#8f5f00',
        activeMatchBackground: '#ffd33d',
        activeMatchBorder: '#1f2328',
        activeMatchColorOverviewRuler: '#bc4c00',
      };
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast ratio of two `#RRGGBB` colours. */
export function contrastRatio(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [
    number,
    number,
  ];
  return (light + 0.05) / (dark + 0.05);
}
