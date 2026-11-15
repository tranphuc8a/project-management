import type { ITerminalOptions } from "@xterm/xterm";

/** One xterm look for both execution output and interactive terminals, built from the design tokens. */
export const terminalOptions: ITerminalOptions = {
  fontFamily: '"JetBrains Mono", Consolas, ui-monospace, monospace',
  fontSize: 13,
  lineHeight: 1.2,
  cursorStyle: "bar",
  allowProposedApi: true, // needed by the search addon's match highlighting
  theme: {
    background: "#0b0e14",
    foreground: "#e6e9ef",
    cursor: "#4f8cff",
    selectionBackground: "#1d3a66",
    black: "#11151d",
    red: "#f85149",
    green: "#3fb950",
    yellow: "#d29922",
    blue: "#4f8cff",
    magenta: "#bc8cff",
    cyan: "#39c5cf",
    white: "#e6e9ef",
    brightBlack: "#5b6472",
    brightRed: "#ff7b72",
    brightGreen: "#56d364",
    brightYellow: "#e3b341",
    brightBlue: "#6ba1ff",
    brightMagenta: "#d2a8ff",
    brightCyan: "#56d4dd",
    brightWhite: "#ffffff",
  },
};

export const searchDecorations = {
  matchBackground: "#5c4a1a",
  matchOverviewRuler: "#d29922",
  activeMatchBackground: "#d29922",
  activeMatchColorOverviewRuler: "#e3b341",
};
