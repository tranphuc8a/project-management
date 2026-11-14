import type { Config } from "tailwindcss";

/**
 * Design tokens for the Developer Workspace Portal shell (Constitution VII:
 * a single consistent system, applied everywhere, no per-module divergence).
 */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        canvas: {
          DEFAULT: "#0b0e14",
          subtle: "#11151d",
          raised: "#161b26",
          border: "#232a38",
        },
        accent: {
          DEFAULT: "#4f8cff",
          hover: "#6ba1ff",
          muted: "#1d3a66",
        },
        text: {
          DEFAULT: "#e6e9ef",
          muted: "#9aa4b2",
          faint: "#5b6472",
        },
        status: {
          success: "#3fb950",
          warning: "#d29922",
          danger: "#f85149",
          info: "#4f8cff",
        },
      },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "Consolas", "ui-monospace", "monospace"],
      },
      fontSize: {
        xs: ["0.75rem", { lineHeight: "1rem" }],
        sm: ["0.8125rem", { lineHeight: "1.25rem" }],
        base: ["0.9375rem", { lineHeight: "1.5rem" }],
        lg: ["1.0625rem", { lineHeight: "1.5rem" }],
      },
      spacing: {
        px: "1px",
        0.5: "0.125rem",
        1: "0.25rem",
        1.5: "0.375rem",
        2: "0.5rem",
        3: "0.75rem",
        4: "1rem",
        6: "1.5rem",
        8: "2rem",
      },
      borderRadius: {
        sm: "4px",
        md: "6px",
        lg: "10px",
      },
      boxShadow: {
        panel: "0 1px 0 rgba(255,255,255,0.03) inset, 0 1px 2px rgba(0,0,0,0.3)",
        overlay: "0 8px 24px rgba(0,0,0,0.45)",
      },
    },
  },
  plugins: [],
} satisfies Config;
