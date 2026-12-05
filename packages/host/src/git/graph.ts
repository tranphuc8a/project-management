import { createHash } from 'node:crypto';
import type {
  GitBlame,
  GitBlameLine,
  GitCommitDetail,
  GitCommitSummary,
  GitCompare,
  GitDiffStats,
  GitGraph,
  GitGraphCommit,
  GitGraphRef,
  GitReflog,
  GitReflogEntry,
  GitStashDetail,
  GitStashEntry,
  GitDiffFile,
} from '@dwp/contracts';
import { GitCommandError, DEFAULT_DIFF_MAX_BYTES, type GitCli } from './cli';
import { LOG_FORMAT, mergeDiffFiles, parseLog, parseNameStatus, parseNumstat } from './parsers';

const FIELD = '\x1f';
const DIFF_BASE = ['--no-color', '--no-ext-diff', '--no-textconv', '-M'] as const;
export const MAX_COMPARE_COMMITS = 200;
export const MAX_BLAME_LINES = 5000;

export class GitInvalidCursorError extends Error {
  constructor() {
    super('The cursor is not valid.');
    this.name = 'GitInvalidCursorError';
  }
}

// ---------------------------------------------------------------------------------------------
// Decorations and lanes (pure)
// ---------------------------------------------------------------------------------------------

/** Parses `%D` produced with `--decorate=full`: `HEAD -> refs/heads/main, tag: refs/tags/v1, ...`. */
export function parseDecorations(raw: string): GitGraphRef[] {
  const head: GitGraphRef[] = [];
  const branches: GitGraphRef[] = [];
  const remotes: GitGraphRef[] = [];
  const tags: GitGraphRef[] = [];
  for (const part of raw.split(', ')) {
    let token = part.trim();
    if (!token) continue;
    let current = false;
    if (token === 'HEAD') {
      head.push({ name: 'HEAD', fullName: 'HEAD', kind: 'head', current: false });
      continue;
    }
    if (token.startsWith('HEAD -> ')) {
      head.push({ name: 'HEAD', fullName: 'HEAD', kind: 'head', current: false });
      token = token.slice('HEAD -> '.length);
      current = true;
    }
    if (token.startsWith('tag: ')) {
      const full = token.slice('tag: '.length);
      tags.push({ name: full.replace(/^refs\/tags\//, ''), fullName: full, kind: 'tag', current });
    } else if (token.startsWith('refs/heads/')) {
      branches.push({
        name: token.slice('refs/heads/'.length),
        fullName: token,
        kind: 'branch',
        current,
      });
    } else if (token.startsWith('refs/remotes/')) {
      if (token.endsWith('/HEAD')) continue;
      remotes.push({
        name: token.slice('refs/remotes/'.length),
        fullName: token,
        kind: 'remote',
        current,
      });
    }
    // `refs/stash` and anything else is not part of the graph.
  }
  return [...head, ...branches, ...remotes, ...tags];
}

export interface LaneRow {
  lane: number;
  parentLanes: number[];
  passLanes: number[];
  mergeLanes: number[];
}

/**
 * Assigns graph columns to commits listed in topological order (children before parents).
 * `initial` is the set of columns still open at the start of the list (a column holds the commit it
 * is waiting for); the state at the end is returned so a next page can continue seamlessly.
 */
export function assignLanes(
  commits: ReadonlyArray<{ sha: string; parents: readonly string[] }>,
  initial: ReadonlyArray<string | null> = [],
): { rows: LaneRow[]; active: Array<string | null>; laneCount: number } {
  const active: Array<string | null> = [...initial];
  const rows: LaneRow[] = [];
  let laneCount = active.length;
  const firstFree = (): number => {
    const free = active.indexOf(null);
    if (free !== -1) return free;
    active.push(null);
    return active.length - 1;
  };
  for (const commit of commits) {
    const waiting: number[] = [];
    active.forEach((sha, index) => {
      if (sha === commit.sha) waiting.push(index);
    });
    const lane = waiting[0] ?? firstFree();
    const mergeLanes = waiting.slice(1);
    const passLanes: number[] = [];
    active.forEach((sha, index) => {
      if (sha !== null && index !== lane && !mergeLanes.includes(index)) passLanes.push(index);
    });
    for (const merged of mergeLanes) active[merged] = null;
    const parentLanes: number[] = [];
    commit.parents.forEach((parent, position) => {
      if (position === 0) {
        active[lane] = parent;
        parentLanes.push(lane);
        return;
      }
      const existing = active.indexOf(parent);
      if (existing !== -1) {
        parentLanes.push(existing);
      } else {
        const slot = firstFree();
        active[slot] = parent;
        parentLanes.push(slot);
      }
    });
    if (commit.parents.length === 0) active[lane] = null;
    laneCount = Math.max(laneCount, active.length, lane + 1, ...parentLanes.map((l) => l + 1));
    rows.push({ lane, parentLanes, passLanes, mergeLanes });
    while (active.length > 0 && active[active.length - 1] === null) active.pop();
  }
  return { rows, active, laneCount };
}

interface CursorPayload {
  o: number;
  s: string;
  a: Array<string | null>;
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

function decodeCursor(cursor: string): CursorPayload {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (typeof value === 'object' && value !== null) {
      const { o, s, a } = value as Record<string, unknown>;
      if (
        typeof o === 'number' &&
        Number.isInteger(o) &&
        o >= 0 &&
        typeof s === 'string' &&
        Array.isArray(a) &&
        a.length <= 256 &&
        a.every((entry) => entry === null || (typeof entry === 'string' && entry.length <= 64))
      ) {
        return { o, s, a: a as Array<string | null> };
      }
    }
  } catch {
    // fall through
  }
  throw new GitInvalidCursorError();
}

// ---------------------------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------------------------

export interface GraphOptions {
  limit: number;
  offset: number;
  cursor?: string;
  /** Fully qualified refs (`refs/heads/x`) to start from; ignored when `all`. */
  revisions?: readonly string[];
  all?: boolean;
  since?: string;
  /** Adds `stats` (files, additions, deletions against the first parent) to every commit. */
  stats?: boolean;
}

const GRAPH_FORMAT = ['%H', '%h', '%an', '%ae', '%aI', '%cI', '%P', '%D', '%s'].join('%x1f');

const SHORTSTAT = /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/;

/**
 * "N files changed, A insertions(+), D deletions(-)" of `shas` against their first parent, in one
 * `git log --no-walk --shortstat -m --first-parent` pass. A commit git prints no line for (an empty
 * commit, the root of an empty tree) gets `null`. Never throws: stats are a convenience, so a
 * failure leaves them out instead of failing the graph.
 */
export async function readCommitStats(
  cli: GitCli,
  shas: readonly string[],
): Promise<Map<string, GitGraphCommit['stats']>> {
  const stats = new Map<string, GitGraphCommit['stats']>();
  if (shas.length === 0) return stats;
  const result = await cli.run([
    'log',
    '--no-walk=unsorted',
    '-m',
    '--first-parent',
    '--shortstat',
    '--format=%H',
    '--end-of-options',
    ...shas,
  ]);
  if (result.exitCode !== 0) return stats;
  let current: string | null = null;
  for (const line of result.stdout.split('\n')) {
    if (/^[0-9a-f]{40}$/.test(line)) {
      current = line;
      stats.set(line, null);
      continue;
    }
    const match = current === null ? null : SHORTSTAT.exec(line);
    if (match && current !== null) {
      stats.set(current, {
        files: Number(match[1]),
        additions: Number(match[2] ?? 0),
        deletions: Number(match[3] ?? 0),
      });
    }
  }
  return stats;
}

export async function readGraph(cli: GitCli, options: GraphOptions): Promise<GitGraph> {
  const limit = Math.min(Math.max(Math.trunc(options.limit), 1), 500);
  const hasCommits = await cli.hasCommits();
  const head = await cli.headOid();
  const status = await cli.run(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const branch = status.exitCode === 0 ? status.stdout.trim() : null;
  const snapshot = createHash('sha1')
    .update(await cli.refsSnapshot())
    .update(head ?? '')
    .digest('hex')
    .slice(0, 12);

  let offset = Math.max(Math.trunc(options.offset), 0);
  let initialLanes: Array<string | null> = [];
  let stale = false;
  if (options.cursor !== undefined) {
    const cursor = decodeCursor(options.cursor);
    offset = cursor.o;
    initialLanes = cursor.a;
    stale = cursor.s !== snapshot;
  }

  const empty: GitGraph = {
    commits: [],
    hasMore: false,
    nextCursor: null,
    limit,
    offset,
    laneCount: 0,
    head,
    branch,
    stale,
  };
  const startPoints = options.all
    ? hasCommits
      ? ['HEAD']
      : []
    : options.revisions && options.revisions.length > 0
      ? [...options.revisions]
      : hasCommits
        ? ['HEAD']
        : [];
  if (startPoints.length === 0 && !options.all) return empty;

  const result = await cli.runChecked([
    'log',
    '-z',
    '--topo-order',
    '--decorate=full',
    `--format=${GRAPH_FORMAT}`,
    `--max-count=${limit + 1}`,
    `--skip=${offset}`,
    ...(options.since === undefined ? [] : [`--since=${options.since}`]),
    ...(options.all ? ['--branches', '--remotes', '--tags'] : []),
    '--end-of-options',
    ...startPoints,
  ]);

  const records: Array<Omit<GitGraphCommit, 'lane' | 'parentLanes' | 'passLanes' | 'mergeLanes'>> =
    [];
  for (const record of result.stdout.split('\0')) {
    const fields = record.replace(/^\n/, '').split(FIELD);
    if (fields.length < 9 || !fields[0]) continue;
    const [
      sha,
      shortSha,
      authorName,
      authorEmail,
      authoredAt,
      committedAt,
      parents,
      refs,
      ...subject
    ] = fields;
    records.push({
      sha: sha ?? '',
      shortSha: shortSha ?? '',
      parents: (parents ?? '').split(' ').filter(Boolean),
      authorName: authorName ?? '',
      authorEmail: authorEmail ?? '',
      authoredAt: authoredAt ?? '',
      committedAt: committedAt ?? '',
      subject: subject.join(FIELD),
      refs: parseDecorations(refs ?? ''),
    });
  }
  const hasMore = records.length > limit;
  const page = records.slice(0, limit);
  const lanes = assignLanes(page, initialLanes);
  const stats = options.stats
    ? await readCommitStats(
        cli,
        page.map((commit) => commit.sha),
      )
    : null;
  const commits: GitGraphCommit[] = page.map((commit, index) => ({
    ...commit,
    ...(lanes.rows[index] as LaneRow),
    ...(stats ? { stats: stats.get(commit.sha) ?? null } : {}),
  }));
  return {
    commits,
    hasMore,
    nextCursor: hasMore ? encodeCursor({ o: offset + limit, s: snapshot, a: lanes.active }) : null,
    limit,
    offset,
    laneCount: lanes.laneCount,
    head,
    branch,
    stale,
  };
}

// ---------------------------------------------------------------------------------------------
// Commit detail and comparison
// ---------------------------------------------------------------------------------------------

function statsOf(files: readonly GitDiffFile[]): GitDiffStats {
  return {
    files: files.length,
    additions: files.reduce((total, file) => total + (file.additions ?? 0), 0),
    deletions: files.reduce((total, file) => total + (file.deletions ?? 0), 0),
  };
}

interface DiffParts {
  files: GitDiffFile[];
  stats: GitDiffStats;
  patch: string;
  truncated: boolean;
}

/** Name-status + numstat of `args`, and the patch (limited to `path` and to `maxBytes`). */
async function diffParts(
  cli: GitCli,
  command: readonly string[],
  revisions: readonly string[],
  options: { path?: string; maxBytes?: number },
): Promise<DiffParts> {
  const maxBytes = options.maxBytes ?? DEFAULT_DIFF_MAX_BYTES;
  const [nameStatus, numstat] = await Promise.all([
    cli.runChecked([...command, '--name-status', '-z', ...revisions]),
    cli.runChecked([...command, '--numstat', '-z', ...revisions]),
  ]);
  const patch = await cli.runChecked(
    [...command, ...revisions, ...(options.path === undefined ? [] : ['--', options.path])],
    { maxOutputBytes: maxBytes, allowTruncated: true },
  );
  const files = mergeDiffFiles(parseNameStatus(nameStatus.stdout), parseNumstat(numstat.stdout));
  return { files, stats: statsOf(files), patch: patch.stdout, truncated: patch.truncated };
}

const DETAIL_FORMAT = [
  '%H',
  '%h',
  '%P',
  '%an',
  '%ae',
  '%aI',
  '%cn',
  '%ce',
  '%cI',
  '%s',
  '%D',
  '%b',
].join('%x1f');

export async function readCommitDetail(
  cli: GitCli,
  sha: string,
  options: { path?: string; maxBytes?: number } = {},
): Promise<GitCommitDetail> {
  const meta = await cli.runChecked([
    'show',
    '-s',
    '--decorate=full',
    `--format=${DETAIL_FORMAT}`,
    '--end-of-options',
    sha,
  ]);
  const [
    full,
    shortSha,
    parents,
    authorName,
    authorEmail,
    authoredAt,
    committerName,
    committerEmail,
    committedAt,
    subject,
    refs,
    ...body
  ] = meta.stdout.replace(/\n$/, '').split(FIELD);
  const diff = await diffParts(
    cli,
    ['show', ...DIFF_BASE, '-m', '--first-parent', '--format='],
    ['--end-of-options', full ?? sha],
    options,
  );
  return {
    sha: full ?? sha,
    shortSha: shortSha ?? '',
    parents: (parents ?? '').split(' ').filter(Boolean),
    authorName: authorName ?? '',
    authorEmail: authorEmail ?? '',
    authoredAt: authoredAt ?? '',
    committerName: committerName ?? '',
    committerEmail: committerEmail ?? '',
    committedAt: committedAt ?? '',
    subject: subject ?? '',
    body: body.join(FIELD).trim(),
    refs: parseDecorations(refs ?? ''),
    files: diff.files,
    stats: diff.stats,
    patch: diff.patch,
    truncated: diff.truncated,
    path: options.path ?? null,
  };
}

export async function readCompare(
  cli: GitCli,
  input: {
    base: string;
    head: string;
    baseSha: string;
    headSha: string;
    threeDot: boolean;
    path?: string;
    maxBytes?: number;
  },
): Promise<GitCompare> {
  const range = input.threeDot
    ? [`${input.baseSha}...${input.headSha}`]
    : [input.baseSha, input.headSha];
  const [counts, mergeBase, commits, diff] = await Promise.all([
    cli.runChecked(['rev-list', '--left-right', '--count', `${input.baseSha}...${input.headSha}`]),
    cli.run(['merge-base', input.baseSha, input.headSha]),
    cli.runChecked([
      'log',
      '-z',
      `--format=${LOG_FORMAT}`,
      `--max-count=${MAX_COMPARE_COMMITS}`,
      `${input.baseSha}..${input.headSha}`,
    ]),
    diffParts(cli, ['diff', ...DIFF_BASE], range, {
      ...(input.path === undefined ? {} : { path: input.path }),
      ...(input.maxBytes === undefined ? {} : { maxBytes: input.maxBytes }),
    }),
  ]);
  const [behind, ahead] = counts.stdout
    .trim()
    .split(/\s+/)
    .map((value) => Number.parseInt(value, 10) || 0);
  const summaries: GitCommitSummary[] = parseLog(commits.stdout);
  return {
    base: input.base,
    head: input.head,
    baseSha: input.baseSha,
    headSha: input.headSha,
    mergeBase: mergeBase.exitCode === 0 ? mergeBase.stdout.trim() : null,
    ahead: ahead ?? 0,
    behind: behind ?? 0,
    commits: summaries,
    files: diff.files,
    stats: diff.stats,
    patch: diff.patch,
    truncated: diff.truncated,
    path: input.path ?? null,
    threeDot: input.threeDot,
  };
}

// ---------------------------------------------------------------------------------------------
// Reflog, stash, blame
// ---------------------------------------------------------------------------------------------

export function splitReflogSubject(subject: string): { action: string; message: string } {
  const colon = subject.indexOf(': ');
  if (colon === -1) return { action: subject, message: '' };
  return { action: subject.slice(0, colon), message: subject.slice(colon + 2) };
}

export async function readReflog(cli: GitCli, ref: string, limit: number): Promise<GitReflog> {
  const result = await cli.run([
    'log',
    '-g',
    '--date=iso-strict',
    `--max-count=${limit + 1}`,
    `--format=%H${FIELD}%h${FIELD}%gd${FIELD}%gs`,
    '--end-of-options',
    ref,
  ]);
  const entries: GitReflogEntry[] = [];
  if (result.exitCode === 0) {
    for (const line of result.stdout.split('\n')) {
      const [sha, shortSha, selector, ...subject] = line.split(FIELD);
      if (!sha || !selector) continue;
      const when = /@\{(.*)\}$/.exec(selector)?.[1] ?? '';
      const { action, message } = splitReflogSubject(subject.join(FIELD));
      const index = entries.length;
      entries.push({
        index,
        selector: `${ref}@{${index}}`,
        sha,
        shortSha: shortSha ?? sha.slice(0, 7),
        action,
        message,
        at: when,
      });
    }
  }
  return { ref, entries: entries.slice(0, limit), hasMore: entries.length > limit };
}

export async function readStashList(cli: GitCli): Promise<GitStashEntry[]> {
  const result = await cli.run(['stash', 'list', `--format=%H${FIELD}%gd${FIELD}%gs${FIELD}%cI`]);
  if (result.exitCode !== 0) return [];
  const entries: GitStashEntry[] = [];
  for (const line of result.stdout.split('\n')) {
    const [sha, selector, subject, createdAt] = line.split(FIELD);
    if (!sha || !selector) continue;
    const index = Number.parseInt(/\{(\d+)\}/.exec(selector)?.[1] ?? '', 10);
    const message = subject ?? '';
    entries.push({
      index: Number.isFinite(index) ? index : entries.length,
      selector,
      sha,
      message,
      branch: /^(?:WIP on|On) ([^:]+):/.exec(message)?.[1] ?? null,
      createdAt: createdAt ?? '',
    });
  }
  return entries;
}

export async function readStashDetail(
  cli: GitCli,
  entry: GitStashEntry,
  options: { path?: string; maxBytes?: number } = {},
): Promise<GitStashDetail> {
  const diff = await diffParts(cli, ['diff', ...DIFF_BASE], [`${entry.sha}^1`, entry.sha], options);
  const hasUntracked =
    (await cli.run(['rev-parse', '--verify', '--quiet', `${entry.sha}^3`])).exitCode === 0;
  const untracked = hasUntracked
    ? (await cli.runChecked(['ls-tree', '-r', '--name-only', '-z', `${entry.sha}^3`])).stdout
        .split('\0')
        .filter(Boolean)
    : [];
  return {
    entry,
    files: diff.files,
    stats: diff.stats,
    patch: diff.patch,
    truncated: diff.truncated,
    untracked,
  };
}

/** Parses `git blame --line-porcelain`. */
export function parseBlame(raw: string): GitBlameLine[] {
  const lines: GitBlameLine[] = [];
  let current: Partial<GitBlameLine> & { line?: number } = {};
  for (const text of raw.split('\n')) {
    const header = /^([0-9a-f]{40,64}) \d+ (\d+)(?: \d+)?$/.exec(text);
    if (header && current.sha === undefined) {
      current = {
        sha: header[1] ?? '',
        shortSha: (header[1] ?? '').slice(0, 7),
        line: Number(header[2]),
      };
      continue;
    }
    if (text.startsWith('\t')) {
      lines.push({
        line: current.line ?? lines.length + 1,
        sha: current.sha ?? '',
        shortSha: current.shortSha ?? '',
        author: current.author ?? '',
        authoredAt: current.authoredAt ?? '',
        summary: current.summary ?? '',
        content: text.slice(1),
      });
      current = {};
    } else if (text.startsWith('author ')) {
      current.author = text.slice('author '.length);
    } else if (text.startsWith('author-time ')) {
      const seconds = Number(text.slice('author-time '.length));
      current.authoredAt = Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : '';
    } else if (text.startsWith('summary ')) {
      current.summary = text.slice('summary '.length);
    }
  }
  return lines;
}

export async function readBlame(
  cli: GitCli,
  input: { sha: string; rev: string; path: string },
): Promise<GitBlame> {
  const result = await cli.run(['blame', '--line-porcelain', '-w', input.sha, '--', input.path]);
  if (result.exitCode !== 0 && !result.truncated) {
    throw new GitCommandError(['blame'], result);
  }
  const all = parseBlame(result.stdout);
  return {
    path: input.path,
    rev: input.rev,
    lines: all.slice(0, MAX_BLAME_LINES),
    truncated: result.truncated || all.length > MAX_BLAME_LINES,
  };
}
