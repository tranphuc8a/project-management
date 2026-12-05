// Finding the web app / API / Swagger of a running execution, and the one rule for turning text
// that a program printed into a link: `parseSafeUrl`. Everything here is pure; nothing opens a
// URL or sends a request.

/** Longest URL accepted (anything longer is not a link a person would follow). */
export const MAX_URL_LENGTH = 2048;
/** Endpoints kept for one execution (newest first when the cap is hit). */
export const MAX_ENDPOINTS = 20;

export type SafeUrl = {
  /** Normalised by the URL parser; the only string ever put in an `href`. */
  href: string;
  origin: string;
  /** Host as the parser spells it (IPv6 in brackets); `0.0.0.0` / `[::]` already turned into `localhost`. */
  host: string;
  port: number | null;
  pathname: string;
  /** localhost, 127.0.0.0/8, ::1 and *.localhost: always the machine the portal runs on. */
  loopback: boolean;
};

/* eslint-disable no-control-regex */
const CONTROL_OR_SPACE = /[\s\u0000-\u001f\u007f]/;
/* eslint-enable no-control-regex */
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isLoopbackHost(host: string): boolean {
  const name = host.toLowerCase();
  if (name === 'localhost' || name.endsWith('.localhost')) return true;
  if (name === '[::1]') return true;
  const match = IPV4.exec(name);
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  return octets.every((octet) => octet >= 0 && octet <= 255) && octets[0] === 127;
}

/**
 * The single gate for links built from program output: http(s) only, no credentials, no control
 * characters, a real port, bounded length, and a re-serialised href (never the raw text). A bind
 * address (`0.0.0.0`, `[::]`) is read as `localhost` because that is what a browser can open.
 */
export function parseSafeUrl(raw: string): SafeUrl | null {
  if (raw.length === 0 || raw.length > MAX_URL_LENGTH || CONTROL_OR_SPACE.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname === '') return null;
  if (url.port !== '' && Number(url.port) < 1) return null;
  if (url.hostname === '0.0.0.0' || url.hostname === '[::]') url.hostname = 'localhost';
  const href = url.href;
  if (href.length > MAX_URL_LENGTH) return null;
  return {
    href,
    origin: url.origin,
    host: url.hostname,
    port: url.port === '' ? null : Number(url.port),
    pathname: url.pathname,
    loopback: isLoopbackHost(url.hostname),
  };
}

export type LinkSpan = { start: number; end: number; url: SafeUrl };

const URL_RE = /\bhttps?:\/\/[^\s"'<>`\\^{|}]+/gi;
const TRAILING_PUNCTUATION = '.,;:!?\'")]}';

function count(text: string, char: string): number {
  let total = 0;
  for (const current of text) if (current === char) total += 1;
  return total;
}

/** Drops the punctuation that closes a sentence; keeps a bracket that belongs to the URL. */
function trimUrl(text: string): string {
  let end = text.length;
  while (end > 0) {
    const char = text[end - 1]!;
    if (!TRAILING_PUNCTUATION.includes(char)) break;
    if (char === ')' || char === ']') {
      const head = text.slice(0, end);
      if (count(head, char === ')' ? '(' : '[') >= count(head, char)) break;
    }
    end -= 1;
  }
  return text.slice(0, end);
}

/** Links inside one (plain) line, each one validated by `parseSafeUrl`. */
export function findLinks(plain: string): LinkSpan[] {
  if (!plain.includes('://')) return [];
  const spans: LinkSpan[] = [];
  URL_RE.lastIndex = 0;
  let match = URL_RE.exec(plain);
  while (match) {
    const text = trimUrl(match[0]);
    const url = parseSafeUrl(text);
    if (url) spans.push({ start: match.index, end: match.index + text.length, url });
    match = URL_RE.exec(plain);
  }
  return spans;
}

// --- what a line says about a running server -------------------------------------------------------

export type Candidate = { kind: 'url'; url: SafeUrl } | { kind: 'port'; port: number };

const DOC_PATH = /swagger|openapi|api-docs|redoc|(?:^|\/)docs?(?:\/|$)/i;
// "listening on port 3000", "started on port(s): 8080", "ready on :3000", "listening on 0.0.0.0:8000"
const LISTEN_PORT =
  /\b(?:listening|started|running|serving|ready|available|bound)\b[^\n]{0,60}?\b(?:on|at)\b[^\n]{0,30}?(?:port(?:\(s\))?\s*:?\s*|:)(\d{2,5})\b/i;

export function isDocsPath(pathname: string): boolean {
  return DOC_PATH.test(pathname);
}

/** URLs, and ports mentioned together with "listening/started/..." on the same (plain) line. */
export function detectCandidates(plain: string): Candidate[] {
  const found: Candidate[] = [];
  const urls = findLinks(plain);
  for (const span of urls) found.push({ kind: 'url', url: span.url });
  const listen = LISTEN_PORT.exec(plain);
  if (listen) {
    const port = Number(listen[1]);
    const covered = urls.some((span) => span.url.port === port);
    if (port >= 1 && port <= 65_535 && !covered) found.push({ kind: 'port', port });
  }
  return found;
}

/** Documentation paths a framework usually serves (offered as unverified suggestions). */
export function docsHints(framework: string | null | undefined): string[] {
  const name = (framework ?? '').toLowerCase();
  if (name === '') return [];
  if (name.includes('spring')) return ['/swagger-ui/index.html', '/v3/api-docs'];
  if (name.includes('fastapi')) return ['/docs', '/redoc', '/openapi.json'];
  if (name.includes('nest')) return ['/api', '/api-docs'];
  if (name.includes('asp') || name.includes('.net') || name.includes('dotnet')) return ['/swagger'];
  if (name.includes('django')) return ['/swagger/', '/redoc/'];
  if (name.includes('express')) return ['/api-docs'];
  return [];
}

// --- endpoints of one execution -------------------------------------------------------------------

export type EndpointKind = 'app' | 'docs' | 'port' | 'hint';
export type EndpointStatus = 'listening' | 'detected' | 'ended';

export type Endpoint = {
  /** Stable across polls: origin + path. */
  key: string;
  url: SafeUrl;
  kind: EndpointKind;
  status: EndpointStatus;
  /** Not the machine the portal runs on: opening it needs a confirmation. */
  external: boolean;
  /** The action has this port configured. */
  configured: boolean;
  /** Listening, but nothing says it speaks HTTP (only the ports module saw it). */
  protocolUnknown: boolean;
  pid: number | null;
};

export type Listener = {
  port: number;
  pid: number | null;
  /** Address the socket is bound to (`127.0.0.1`, `::`, `0.0.0.0`, a LAN address ...). */
  address: string;
};

/** Reachable as localhost from this machine: loopback or the wildcard address. */
export function isLocalBinding(address: string): boolean {
  const name = address.toLowerCase();
  return name === '0.0.0.0' || name === '::' || name === '::1' || isLoopbackHost(name);
}

export type EndpointInput = {
  candidates: readonly Candidate[];
  /** Listeners of this execution's process tree (ports module). */
  listeners: readonly Listener[];
  /** The execution can still serve; once false nothing is `listening` any more. */
  active: boolean;
  configuredPort?: number | null;
  framework?: string | null;
};

function local(port: number, path = '/'): SafeUrl {
  return parseSafeUrl(`http://localhost:${port}${path}`)!;
}

/** The URL a listener of another address is reached at (needs a confirmation to open). */
function bound(listener: Listener): SafeUrl | null {
  if (isLocalBinding(listener.address)) return local(listener.port);
  const host = listener.address.includes(':') ? `[${listener.address}]` : listener.address;
  return parseSafeUrl(`http://${host}:${listener.port}/`);
}

/**
 * Merges what the output said with what the ports module saw. A URL printed by the program is
 * `detected`; a listener of this execution's process tree makes the matching origin `listening`;
 * when the execution is over every endpoint is `ended` (kept as text, not as a button).
 */
export function buildEndpoints(input: EndpointInput): Endpoint[] {
  const { active, configuredPort = null } = input;
  const listening = new Map<number, Listener>();
  if (active) {
    for (const listener of input.listeners) {
      // A port bound to one LAN address is not reachable as localhost: keep the local one if any.
      const known = listening.get(listener.port);
      if (!known || (!isLocalBinding(known.address) && isLocalBinding(listener.address))) {
        listening.set(listener.port, listener);
      }
    }
  }
  const map = new Map<string, Endpoint>();
  const add = (url: SafeUrl, kind: EndpointKind, protocolUnknown = false) => {
    const key = `${url.origin}${url.pathname}`;
    const port = url.port ?? (url.href.startsWith('https:') ? 443 : 80);
    const confirmed =
      url.loopback && listening.has(port) && isLocalBinding(listening.get(port)!.address);
    const existing = map.get(key);
    const status: EndpointStatus = !active ? 'ended' : confirmed ? 'listening' : 'detected';
    if (existing) {
      if (existing.kind === 'port' && kind !== 'port') {
        existing.kind = kind;
        existing.protocolUnknown = false;
      }
      return;
    }
    map.set(key, {
      key,
      url,
      kind,
      status,
      external: !url.loopback,
      configured: configuredPort !== null && url.port === configuredPort,
      protocolUnknown,
      pid: confirmed ? (listening.get(port)?.pid ?? null) : null,
    });
  };

  for (const candidate of input.candidates) {
    if (candidate.kind === 'url') {
      add(candidate.url, isDocsPath(candidate.url.pathname) ? 'docs' : 'app');
    } else {
      add(local(candidate.port), 'app');
    }
  }
  // Confirmed listeners the output never mentioned: the port is certain, the protocol is not.
  if (active) {
    for (const listener of listening.values()) {
      const url = bound(listener);
      if (url) add(url, 'port', true);
    }
  }
  // Framework documentation paths, only on an origin that is certainly up.
  if (active) {
    for (const endpoint of [...map.values()]) {
      if (endpoint.status !== 'listening' || endpoint.kind === 'docs' || endpoint.kind === 'hint')
        continue;
      if (endpoint.url.pathname !== '/' || endpoint.protocolUnknown) continue;
      for (const path of docsHints(input.framework)) {
        const url = parseSafeUrl(`${endpoint.url.origin}${path}`);
        if (url) add(url, 'hint');
      }
    }
  }

  const rank = (endpoint: Endpoint) =>
    (endpoint.status === 'listening' ? 0 : endpoint.status === 'detected' ? 10 : 20) +
    (endpoint.kind === 'app'
      ? 0
      : endpoint.kind === 'docs'
        ? 1
        : endpoint.kind === 'port'
          ? 2
          : 3) -
    (endpoint.configured ? 5 : 0);
  return [...map.values()].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_ENDPOINTS);
}

// --- incremental scan of the lines ----------------------------------------------------------------

/** Most distinct URLs/ports remembered for one execution. */
export const MAX_CANDIDATES = 50;

/**
 * Looks at each line once (lines only ever grow at the end; a shorter/replaced list restarts the
 * scan), so a 50,000-line log costs a pass per new batch, not per render.
 */
export class CandidateScanner {
  private lastId = 0;
  private readonly found = new Map<string, Candidate>();
  private snapshot: readonly Candidate[] = [];

  scan(lines: readonly { id: number; plain: string }[]): readonly Candidate[] {
    const last = lines.length === 0 ? 0 : lines[lines.length - 1]!.id;
    if (last < this.lastId) this.reset();
    let from = lines.length;
    while (from > 0 && lines[from - 1]!.id > this.lastId) from -= 1;
    let changed = false;
    for (let index = from; index < lines.length; index += 1) {
      const line = lines[index]!;
      // Cheap gate: most lines mention neither a URL nor a listening port.
      if (
        !line.plain.includes('://') &&
        !/listen|started|running|serving|ready|bound|available/i.test(line.plain)
      ) {
        continue;
      }
      for (const candidate of detectCandidates(line.plain)) {
        const key = candidate.kind === 'url' ? candidate.url.href : `port:${candidate.port}`;
        if (this.found.has(key)) continue;
        this.found.set(key, candidate);
        changed = true;
        if (this.found.size > MAX_CANDIDATES) {
          this.found.delete(this.found.keys().next().value as string);
        }
      }
    }
    this.lastId = Math.max(this.lastId, last);
    if (changed) this.snapshot = [...this.found.values()];
    return this.snapshot;
  }

  reset(): void {
    this.lastId = 0;
    this.found.clear();
    this.snapshot = [];
  }
}
