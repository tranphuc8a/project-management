import { describe, expect, it } from 'vitest';
import {
  CandidateScanner,
  MAX_URL_LENGTH,
  buildEndpoints,
  detectCandidates,
  docsHints,
  findLinks,
  isLocalBinding,
  parseSafeUrl,
  type Candidate,
} from '../../src/screens/executions/output-links';

describe('parseSafeUrl', () => {
  it('accepts http(s), normalises, and flags loopback hosts', () => {
    expect(parseSafeUrl('http://localhost:3000')).toMatchObject({
      href: 'http://localhost:3000/',
      port: 3000,
      loopback: true,
    });
    expect(parseSafeUrl('https://127.0.0.1:8443/docs')).toMatchObject({
      origin: 'https://127.0.0.1:8443',
      loopback: true,
    });
    expect(parseSafeUrl('http://[::1]:3000/')).toMatchObject({ loopback: true, port: 3000 });
    expect(parseSafeUrl('http://api.localhost:3000/')).toMatchObject({ loopback: true });
    expect(parseSafeUrl('https://example.com')).toMatchObject({ loopback: false, port: null });
  });

  it('turns a bind address into localhost', () => {
    expect(parseSafeUrl('http://0.0.0.0:8000')).toMatchObject({
      href: 'http://localhost:8000/',
      loopback: true,
    });
    expect(parseSafeUrl('http://[::]:8000/x')).toMatchObject({ href: 'http://localhost:8000/x' });
  });

  it.each([
    ['javascript:alert(1)'],
    ['JaVaScRiPt:alert(1)'],
    ['data:text/html,<script>1</script>'],
    ['file:///etc/passwd'],
    ['ftp://localhost/'],
    ['http://user:pass@localhost:3000/'],
    ['http://evil.com@127.0.0.1:3000/'],
    ['http://localhost:3000/\u0000x'],
    ['http://localhost:3000/ x'],
    ['http://localhost:3000/\nx'],
    ['http://localhost:0/'],
    ['http://localhost:70000/'],
    ['http://:3000/'],
    ['http://'],
    [''],
    [`http://localhost:3000/${'a'.repeat(MAX_URL_LENGTH)}`],
  ])('rejects %s', (raw) => {
    expect(parseSafeUrl(raw)).toBeNull();
  });

  it('does not treat look-alike hosts as loopback', () => {
    expect(parseSafeUrl('http://localhost.evil.com:3000/')).toMatchObject({ loopback: false });
    expect(parseSafeUrl('http://127.0.0.1.evil.com/')).toMatchObject({ loopback: false });
    expect(parseSafeUrl('http://evil-localhost:3000/')).toMatchObject({ loopback: false });
    expect(parseSafeUrl('http://128.0.0.1/')).toMatchObject({ loopback: false });
    expect(parseSafeUrl('http://localhost@evil.com/')).toBeNull();
  });
});

describe('findLinks', () => {
  it('finds URLs and drops the punctuation that closes a sentence', () => {
    const text = 'Open http://localhost:5173/, or (http://localhost:5173/app). Done.';
    const links = findLinks(text);
    expect(links.map((link) => text.slice(link.start, link.end))).toEqual([
      'http://localhost:5173/',
      'http://localhost:5173/app',
    ]);
  });

  it('keeps brackets that belong to the URL', () => {
    expect(findLinks('http://[::1]:3000')[0]?.url.href).toBe('http://[::1]:3000/');
    const wiki = 'see https://example.com/a_(b) now';
    expect(wiki.slice(findLinks(wiki)[0]!.start, findLinks(wiki)[0]!.end)).toBe(
      'https://example.com/a_(b)',
    );
  });

  it('ignores unsafe schemes, credentials and 5 KB URLs', () => {
    expect(findLinks('javascript:alert(1) data:text/html,x')).toEqual([]);
    expect(findLinks('http://user:pw@localhost:3000/')).toEqual([]);
    expect(findLinks(`http://localhost:3000/${'a'.repeat(5000)}`)).toEqual([]);
  });
});

// Real startup lines (colours already stripped) from common stacks.
const REAL_LINES: Array<[string, Candidate[]]> = [
  [
    '  ➜  Local:   http://localhost:5173/',
    [{ kind: 'url', url: parseSafeUrl('http://localhost:5173/')! }],
  ],
  [
    '  ➜  Network: http://192.168.1.20:5173/',
    [{ kind: 'url', url: parseSafeUrl('http://192.168.1.20:5173/')! }],
  ],
  [
    '   - Local:        http://localhost:3000',
    [{ kind: 'url', url: parseSafeUrl('http://localhost:3000/')! }],
  ],
  [
    ' * Running on http://127.0.0.1:5000',
    [{ kind: 'url', url: parseSafeUrl('http://127.0.0.1:5000/')! }],
  ],
  [
    'INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)',
    [{ kind: 'url', url: parseSafeUrl('http://127.0.0.1:8000/')! }],
  ],
  ["Tomcat started on port 8080 (http) with context path ''", [{ kind: 'port', port: 8080 }]],
  ['Tomcat started on port(s): 8080 (http)', [{ kind: 'port', port: 8080 }]],
  ['Server listening on port 3000', [{ kind: 'port', port: 3000 }]],
  ['Example app listening on port 4000!', [{ kind: 'port', port: 4000 }]],
  [
    'Now listening on: http://localhost:5000',
    [{ kind: 'url', url: parseSafeUrl('http://localhost:5000/')! }],
  ],
  [
    'Application is running on: http://[::1]:3000',
    [{ kind: 'url', url: parseSafeUrl('http://[::1]:3000/')! }],
  ],
  [
    'Listening on http://0.0.0.0:8080',
    [{ kind: 'url', url: parseSafeUrl('http://localhost:8080/')! }],
  ],
  ['webpack compiled successfully; ready on :3001', [{ kind: 'port', port: 3001 }]],
  [
    'Swagger UI at http://localhost:8080/swagger-ui/index.html',
    [{ kind: 'url', url: parseSafeUrl('http://localhost:8080/swagger-ui/index.html')! }],
  ],
  ['Compiling crate (1/2)', []],
  ['Request took 3000 ms on port', []],
  ['GET /health 200 in 12ms', []],
  ['Connected to postgres at tcp://db:5432', []],
  ['Server started in 1432 ms', []],
  ['listening on port 0', []],
  ['listening on port 70000', []],
  ['visit javascript:alert(1)', []],
  ['curl http://evil.com@127.0.0.1:3000/', []],
  ['started on port 12345678', []],
];

describe('detectCandidates on real log lines', () => {
  it.each(REAL_LINES)('%s', (line, expected) => {
    expect(detectCandidates(line)).toEqual(expected);
  });

  it('does not report the port twice when the URL already carries it', () => {
    expect(detectCandidates('Listening on port 3000 at http://localhost:3000/')).toHaveLength(1);
  });
});

describe('CandidateScanner', () => {
  const line = (id: number, plain: string) => ({ id, plain });

  it('scans each line once, deduplicates, and restarts when the list shrinks', () => {
    const scanner = new CandidateScanner();
    const first = scanner.scan([line(1, 'noise'), line(2, 'Local: http://localhost:3000/')]);
    expect(first).toHaveLength(1);
    expect(scanner.scan([line(1, 'noise'), line(2, 'Local: http://localhost:3000/')])).toBe(first);
    const second = scanner.scan([
      line(2, 'Local: http://localhost:3000/'),
      line(3, 'again http://localhost:3000/'),
      line(4, 'listening on port 9229'),
    ]);
    expect(second).toHaveLength(2);
    expect(scanner.scan([line(1, 'http://localhost:4000/')])).toHaveLength(1);
  });

  it('keeps a bounded number of candidates', () => {
    const scanner = new CandidateScanner();
    const lines = Array.from({ length: 200 }, (_, index) =>
      line(index + 1, `http://localhost:${3000 + index}/`),
    );
    expect(scanner.scan(lines).length).toBeLessThanOrEqual(50);
  });

  it('scans 50,000 lines quickly', () => {
    const lines = Array.from({ length: 50_000 }, (_, index) =>
      line(index + 1, `GET /item/${index} 200`),
    );
    const scanner = new CandidateScanner();
    const started = performance.now();
    scanner.scan(lines);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('buildEndpoints', () => {
  const url = (value: string): Candidate => ({ kind: 'url', url: parseSafeUrl(value)! });
  const base = { configuredPort: null, framework: null } as const;

  it('marks a printed URL as detected and a matching listener as listening', () => {
    const candidates = [url('http://localhost:3000/')];
    const detected = buildEndpoints({ ...base, candidates, listeners: [], active: true });
    expect(detected).toHaveLength(1);
    expect(detected[0]).toMatchObject({ status: 'detected', kind: 'app', external: false });
    const listening = buildEndpoints({
      ...base,
      candidates,
      listeners: [{ port: 3000, pid: 42, address: '::' }],
      active: true,
    });
    expect(listening[0]).toMatchObject({ status: 'listening', pid: 42 });
  });

  it('ignores a listener that is only bound to another address for "listening"', () => {
    const [endpoint] = buildEndpoints({
      ...base,
      candidates: [url('http://localhost:3000/')],
      listeners: [{ port: 3000, pid: 1, address: '10.0.0.5' }],
      active: true,
    });
    expect(endpoint?.status).toBe('detected');
    expect(isLocalBinding('10.0.0.5')).toBe(false);
    expect(isLocalBinding('0.0.0.0')).toBe(true);
  });

  it('lists a listener the output never mentioned, with an unknown protocol', () => {
    const endpoints = buildEndpoints({
      ...base,
      candidates: [],
      listeners: [{ port: 5432, pid: 7, address: '127.0.0.1' }],
      active: true,
    });
    expect(endpoints).toHaveLength(1);
    expect(endpoints[0]).toMatchObject({
      kind: 'port',
      protocolUnknown: true,
      status: 'listening',
    });
  });

  it('flags hosts that are not this machine as external', () => {
    const [endpoint] = buildEndpoints({
      ...base,
      candidates: [url('http://192.168.1.20:5173/')],
      listeners: [],
      active: true,
    });
    expect(endpoint).toMatchObject({ external: true, status: 'detected' });
  });

  it('turns everything into ended once the execution is over', () => {
    const endpoints = buildEndpoints({
      ...base,
      candidates: [url('http://localhost:3000/'), { kind: 'port', port: 8080 }],
      listeners: [{ port: 3000, pid: 1, address: '::' }],
      active: false,
    });
    expect(endpoints.map((endpoint) => endpoint.status)).toEqual(['ended', 'ended']);
  });

  it('classifies documentation URLs and orders listening app endpoints first', () => {
    const endpoints = buildEndpoints({
      ...base,
      candidates: [
        url('http://localhost:8080/swagger-ui/index.html'),
        url('http://localhost:8080/'),
      ],
      listeners: [{ port: 8080, pid: 1, address: '::' }],
      active: true,
    });
    expect(endpoints.map((endpoint) => endpoint.kind)).toEqual(['app', 'docs']);
  });

  it('suggests framework docs only on an origin known to be up, never as listening', () => {
    const input = {
      candidates: [url('http://localhost:8000/')],
      configuredPort: null,
      framework: 'FastAPI',
    };
    const up = buildEndpoints({
      ...input,
      listeners: [{ port: 8000, pid: 1, address: '::' }],
      active: true,
    });
    expect(
      up.filter((endpoint) => endpoint.kind === 'hint').map((endpoint) => endpoint.url.pathname),
    ).toEqual(expect.arrayContaining(['/docs', '/redoc', '/openapi.json']));
    const unverified = buildEndpoints({ ...input, listeners: [], active: true });
    expect(unverified.some((endpoint) => endpoint.kind === 'hint')).toBe(false);
  });

  it('prefers the configured port and caps the list at 20', () => {
    const [first] = buildEndpoints({
      candidates: [url('http://localhost:3000/'), url('http://localhost:4000/')],
      listeners: [],
      active: true,
      configuredPort: 4000,
      framework: null,
    });
    expect(first?.url.port).toBe(4000);
    const many = Array.from({ length: 40 }, (_, index) => url(`http://localhost:${3000 + index}/`));
    expect(buildEndpoints({ ...base, candidates: many, listeners: [], active: true })).toHaveLength(
      20,
    );
  });
});

describe('docsHints', () => {
  it('knows the usual frameworks and nothing else', () => {
    expect(docsHints('Spring Boot')).toContain('/swagger-ui/index.html');
    expect(docsHints('FastAPI')).toContain('/docs');
    expect(docsHints('NestJS')).toContain('/api');
    expect(docsHints('ASP.NET Core')).toContain('/swagger');
    expect(docsHints('Rust')).toEqual([]);
    expect(docsHints(null)).toEqual([]);
  });
});
