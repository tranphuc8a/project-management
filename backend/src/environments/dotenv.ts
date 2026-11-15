export interface DotenvEntry {
  key: string;
  value: string;
}

/**
 * Hand-written parse/serialize for the small subset of `.env` syntax this
 * product needs (research.md "`.env` parsing and serializing") — the
 * `dotenv` package only parses, it does not serialize back to `.env` text,
 * so taking it as a dependency would still leave half of FR-014 unmet.
 */
export function parseDotenv(text: string): DotenvEntry[] {
  const entries: DotenvEntry[] = [];
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eq = line.indexOf("=");
    if (eq === -1) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) entries.push({ key, value });
  }

  return entries;
}

export function serializeDotenv(entries: DotenvEntry[]): string {
  return entries
    .map(({ key, value }) => {
      const needsQuotes = /[\s#]/.test(value);
      return needsQuotes ? `${key}="${value}"` : `${key}=${value}`;
    })
    .join("\n");
}
