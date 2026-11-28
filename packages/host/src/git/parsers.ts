import type {
  GitBranch,
  GitChangeKind,
  GitCommitSummary,
  GitConflict,
  GitDiffFile,
  GitFileChange,
  GitRemote,
  GitStatus,
  GitTag,
} from '@dwp/contracts';
import { redactRemoteUrl } from './redact';

const KIND_BY_STATUS_LETTER: Readonly<Record<string, GitChangeKind>> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'typechange',
  U: 'modified',
};

function kindOf(letter: string): GitChangeKind | null {
  return KIND_BY_STATUS_LETTER[letter] ?? null;
}

/** Splits the first `count` space-separated fields off `value`; the rest (a path) may hold spaces. */
function splitFields(value: string, count: number): { fields: string[]; rest: string } | null {
  const fields: string[] = [];
  let position = 0;
  for (let index = 0; index < count; index += 1) {
    const next = value.indexOf(' ', position);
    if (next === -1) return null;
    fields.push(value.slice(position, next));
    position = next + 1;
  }
  return { fields, rest: value.slice(position) };
}

function parseCount(value: string | undefined): number {
  const parsed = Number.parseInt((value ?? '').replace(/^[+-]/, ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Parses `git status --porcelain=v2 --branch -z --untracked-files=all`.
 * Ignored entries (`!`) are skipped; unmerged entries land in `conflicts` only.
 */
export function parseStatusPorcelainV2(raw: string): GitStatus {
  const branch: GitStatus['branch'] = {
    name: null,
    oid: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    detached: false,
  };
  const staged: GitFileChange[] = [];
  const unstaged: GitFileChange[] = [];
  const untracked: string[] = [];
  const conflicts: GitConflict[] = [];

  const tokens = raw.split('\0');
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    if (token.length === 0) continue;

    if (token.startsWith('# ')) {
      const [key, ...values] = token.slice(2).split(' ');
      const value = values.join(' ');
      if (key === 'branch.oid') {
        branch.oid = value === '(initial)' ? null : value;
      } else if (key === 'branch.head') {
        branch.detached = value === '(detached)';
        branch.name = branch.detached ? null : value;
      } else if (key === 'branch.upstream') {
        branch.upstream = value;
      } else if (key === 'branch.ab') {
        branch.ahead = parseCount(values[0]);
        branch.behind = parseCount(values[1]);
      }
      continue;
    }

    const type = token[0];
    if (type === '?') {
      untracked.push(token.slice(2));
    } else if (type === '1') {
      const parts = splitFields(token, 8);
      const xy = parts?.fields[1] ?? '..';
      addChange(staged, kindOf(xy[0] ?? '.'), parts?.rest ?? '');
      addChange(unstaged, kindOf(xy[1] ?? '.'), parts?.rest ?? '');
    } else if (type === '2') {
      const parts = splitFields(token, 9);
      const xy = parts?.fields[1] ?? '..';
      const original = tokens[index + 1] ?? '';
      index += 1;
      const path = parts?.rest ?? '';
      addChange(
        staged,
        kindOf(xy[0] ?? '.'),
        path,
        'RC'.includes(xy[0] ?? '') ? original : undefined,
      );
      addChange(
        unstaged,
        kindOf(xy[1] ?? '.'),
        path,
        'RC'.includes(xy[1] ?? '') ? original : undefined,
      );
    } else if (type === 'u') {
      const parts = splitFields(token, 10);
      if (parts) conflicts.push({ path: parts.rest, code: parts.fields[1] ?? 'UU' });
    }
  }

  return {
    branch,
    staged,
    unstaged,
    untracked,
    conflicts,
    clean:
      staged.length === 0 &&
      unstaged.length === 0 &&
      untracked.length === 0 &&
      conflicts.length === 0,
  };
}

function addChange(
  target: GitFileChange[],
  kind: GitChangeKind | null,
  path: string,
  originalPath?: string,
): void {
  if (!kind) return;
  target.push(originalPath ? { path, kind, originalPath } : { path, kind });
}

const FIELD = '\x1f';

/** Format string matching {@link parseLog} (`git log -z --format=...`). */
export const LOG_FORMAT = ['%H', '%h', '%an', '%ae', '%aI', '%P', '%D', '%s'].join('%x1f');

export function parseLog(raw: string): GitCommitSummary[] {
  const commits: GitCommitSummary[] = [];
  for (const record of raw.split('\0')) {
    // `-z` leaves a newline in front of every record but the first on some git versions.
    const fields = record.replace(/^\n/, '').split(FIELD);
    if (fields.length < 8 || !fields[0]) continue;
    const [sha, shortSha, authorName, authorEmail, authoredAt, parents, refs, ...subject] = fields;
    commits.push({
      sha: sha ?? '',
      shortSha: shortSha ?? '',
      authorName: authorName ?? '',
      authorEmail: authorEmail ?? '',
      authoredAt: authoredAt ?? '',
      parents: (parents ?? '').split(' ').filter(Boolean),
      refs: (refs ?? '')
        .split(', ')
        .map((ref) => ref.trim())
        .filter(Boolean),
      subject: subject.join(FIELD),
    });
  }
  return commits;
}

/** `for-each-ref` format string matching {@link parseBranches}. */
export const BRANCH_FORMAT = [
  '%(HEAD)',
  '%(refname)',
  '%(refname:short)',
  '%(objectname)',
  '%(upstream:short)',
  '%(upstream:track)',
  '%(contents:subject)',
].join('%1f');

export function parseBranches(raw: string): GitBranch[] {
  const branches: GitBranch[] = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    const [head, fullName, name, sha, upstream, track, ...subject] = line.split(FIELD);
    if (!fullName || !name || !sha) continue;
    const isRemote = fullName.startsWith('refs/remotes/');
    // `refs/remotes/<remote>/HEAD` is a symbolic pointer, not a branch.
    if (isRemote && fullName.endsWith('/HEAD')) continue;
    const trackText = track ?? '';
    branches.push({
      name,
      fullName,
      kind: isRemote ? 'remote' : 'local',
      current: head === '*',
      sha,
      upstream: upstream ? upstream : null,
      ahead: parseTrack(trackText, 'ahead'),
      behind: parseTrack(trackText, 'behind'),
      gone: trackText.includes('gone'),
      subject: subject.join(FIELD),
    });
  }
  return branches;
}

function parseTrack(track: string, which: 'ahead' | 'behind'): number {
  const match = new RegExp(`${which} (\\d+)`).exec(track);
  return match ? Number.parseInt(match[1] ?? '0', 10) : 0;
}

/** Parses `git config -z --get-regexp '^remote\..+\.(url|pushurl)$'`; URLs are credential-masked. */
export function parseRemoteConfig(raw: string): GitRemote[] {
  const remotes = new Map<string, { fetchUrl: string | null; pushUrl: string | null }>();
  for (const record of raw.split('\0')) {
    if (!record) continue;
    const newline = record.indexOf('\n');
    const key = newline === -1 ? record : record.slice(0, newline);
    const value = newline === -1 ? '' : record.slice(newline + 1);
    const match = /^remote\.(.+)\.(url|pushurl)$/i.exec(key);
    if (!match) continue;
    const name = match[1] ?? '';
    const entry = remotes.get(name) ?? { fetchUrl: null, pushUrl: null };
    // `url` and `pushurl` may repeat; the first one is what git uses for display.
    if (match[2]?.toLowerCase() === 'url') entry.fetchUrl ??= redactRemoteUrl(value);
    else entry.pushUrl ??= redactRemoteUrl(value);
    remotes.set(name, entry);
  }
  return [...remotes.entries()]
    .map(([name, { fetchUrl, pushUrl }]) => ({ name, fetchUrl, pushUrl: pushUrl ?? fetchUrl }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

interface NameStatusEntry {
  path: string;
  originalPath?: string;
  kind: GitChangeKind;
}

export function parseNameStatus(raw: string): NameStatusEntry[] {
  const tokens = raw.split('\0');
  const entries: NameStatusEntry[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const status = tokens[index] ?? '';
    if (!status) continue;
    const letter = status[0] ?? 'M';
    const kind = kindOf(letter) ?? 'modified';
    if (letter === 'R' || letter === 'C') {
      entries.push({ path: tokens[index + 2] ?? '', originalPath: tokens[index + 1] ?? '', kind });
      index += 2;
    } else {
      entries.push({ path: tokens[index + 1] ?? '', kind });
      index += 1;
    }
  }
  return entries;
}

interface NumstatEntry {
  path: string;
  additions: number | null;
  deletions: number | null;
}

export function parseNumstat(raw: string): NumstatEntry[] {
  const tokens = raw.split('\0');
  const entries: NumstatEntry[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(token);
    if (!match) continue;
    const binary = match[1] === '-';
    let path = match[3] ?? '';
    if (path === '') {
      // Rename or copy: the next two tokens are the old and the new path.
      path = tokens[index + 2] ?? '';
      index += 2;
    }
    entries.push({
      path,
      additions: binary ? null : Number.parseInt(match[1] ?? '0', 10),
      deletions: binary ? null : Number.parseInt(match[2] ?? '0', 10),
    });
  }
  return entries;
}

export function mergeDiffFiles(
  nameStatus: readonly NameStatusEntry[],
  numstat: readonly NumstatEntry[],
): GitDiffFile[] {
  const stats = new Map(numstat.map((entry) => [entry.path, entry]));
  return nameStatus.map((entry) => {
    const stat = stats.get(entry.path);
    return {
      path: entry.path,
      ...(entry.originalPath ? { originalPath: entry.originalPath } : {}),
      kind: entry.kind,
      additions: stat?.additions ?? null,
      deletions: stat?.deletions ?? null,
      binary: stat ? stat.additions === null : false,
    };
  });
}

/** Parses `for-each-ref` output produced with the tag format used by `GitCli.tags`. */
export function parseTags(raw: string): GitTag[] {
  const tags: GitTag[] = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    const [name, objectType, sha, peeled, date, ...subject] = line.split(FIELD);
    if (!name || !sha) continue;
    const annotated = objectType === 'tag';
    tags.push({
      name,
      annotated,
      sha,
      targetSha: annotated && peeled ? peeled : sha,
      subject: subject.join(FIELD),
      taggedAt: date ? date : null,
    });
  }
  return tags;
}
