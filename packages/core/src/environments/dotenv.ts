import { EnvParseError } from './errors';
import type { EnvVariable } from './resolver';

const LINE = /^(?:export\s+)?([^\s=#][^=]*?)\s*=\s*(.*)$/;

function parseValue(raw: string, lineNumber: number): string {
  const text = raw.trim();
  const quote = text[0];
  if (quote === '"' || quote === "'") {
    const end = text.indexOf(quote, 1);
    if (end === -1) throw new EnvParseError(lineNumber, 'unterminated quote');
    const inner = text.slice(1, end);
    return quote === '"'
      ? inner.replace(/\\([nrt"\\])/g, (_m, c: string) =>
          c === 'n' ? '\n' : c === 'r' ? '\r' : c === 't' ? '\t' : c,
        )
      : inner;
  }
  const comment = text.search(/\s#/);
  return (comment === -1 ? text : text.slice(0, comment)).trim();
}

/**
 * Parses `.env` text (KEY=VALUE, `export`, quotes, comments). A key repeated in the file keeps
 * its last value. Errors carry the line number only, never the line content.
 */
export function parseDotenv(text: string): EnvVariable[] {
  const entries = new Map<string, string>();
  text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('#')) return;
      const match = LINE.exec(trimmed);
      if (!match) throw new EnvParseError(index + 1, 'expected KEY=VALUE');
      entries.set(match[1] as string, parseValue(match[2] as string, index + 1));
    });
  return [...entries].map(([key, value]) => ({ key, value }));
}
