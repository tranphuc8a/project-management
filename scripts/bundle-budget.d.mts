export interface Budgets {
  initialGzipBytes: number;
  initialRawBytes: number;
  largestInitialChunkRawBytes: number;
  lazyChunkRawBytes: number;
  canvasChunkRawBytes: number;
}
export const BUDGETS: Budgets;
export const SCREEN_CHUNK: RegExp;
export const CANVAS_CHUNK: RegExp;
export const CANVAS_CHUNK: RegExp;
export function evaluateBundle(
  bundle: {
    initial: { name: string; raw: number; gzip: number }[];
    lazy: { name: string; raw: number }[];
  },
  budgets?: Budgets,
): string[];
export function initialScripts(indexHtml: string): string[];
