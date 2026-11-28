import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  GitConflictFile,
  GitConflictKind,
  GitConflictMerged,
  GitConflictSide,
  GitConflicts,
  GitRepoState,
  GitRepoStateKind,
} from '@dwp/contracts';
import type { GitCli } from './cli';

export const MAX_CONFLICT_CONTENT_BYTES = 256 * 1024;
/** Conflicted files whose content is read; `count` still reports the real total. */
export const MAX_CONFLICT_FILES = 200;

async function readSmall(path: string): Promise<string | null> {
  try {
    return (await readFile(path, 'utf8')).trim();
  } catch {
    return null;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

export async function gitDirectory(cli: GitCli): Promise<string> {
  return (await cli.runChecked(['rev-parse', '--absolute-git-dir'])).stdout.trim();
}

interface UnmergedEntry {
  path: string;
  stages: Map<1 | 2 | 3, { mode: string; sha: string }>;
}

/** `git ls-files -u -z` grouped by path. */
export async function unmergedEntries(cli: GitCli): Promise<UnmergedEntry[]> {
  const result = await cli.runChecked(['ls-files', '-u', '-z']);
  const byPath = new Map<string, UnmergedEntry>();
  for (const record of result.stdout.split('\0')) {
    const match = /^(\d+) ([0-9a-f]+) ([123])\t([\s\S]*)$/.exec(record);
    if (!match) continue;
    const path = match[4] ?? '';
    const entry = byPath.get(path) ?? { path, stages: new Map() };
    entry.stages.set(Number(match[3]) as 1 | 2 | 3, { mode: match[1] ?? '', sha: match[2] ?? '' });
    byPath.set(path, entry);
  }
  return [...byPath.values()].sort((left, right) => left.path.localeCompare(right.path));
}

const KIND_BY_STAGES: ReadonlyArray<[string, GitConflictKind, string]> = [
  ['123', 'both-modified', 'UU'],
  ['23', 'both-added', 'AA'],
  ['12', 'deleted-by-them', 'UD'],
  ['13', 'deleted-by-us', 'DU'],
  ['2', 'added-by-us', 'AU'],
  ['3', 'added-by-them', 'UA'],
  ['1', 'both-deleted', 'DD'],
];

export function conflictKind(entry: Pick<UnmergedEntry, 'stages'>): {
  kind: GitConflictKind;
  code: string;
} {
  const key = [...entry.stages.keys()].sort().join('');
  const found = KIND_BY_STAGES.find(([stages]) => stages === key);
  return found ? { kind: found[1], code: found[2] } : { kind: 'both-modified', code: 'UU' };
}

/** Whether `text` still holds `<<<<<<<` / `>>>>>>>` lines, and how many marker lines there are. */
export function countConflictMarkerLines(text: string): number {
  let count = 0;
  for (const line of text.split('\n')) {
    if (/^(<{7}|>{7})( |\r?$)/.test(line)) count += 1;
  }
  return count;
}

const OPERATION_LABELS: Record<GitRepoStateKind, { ours: string; theirs: string }> = {
  idle: { ours: 'Current version', theirs: 'Incoming version' },
  merging: { ours: 'Current branch', theirs: 'Branch being merged' },
  rebasing: { ours: 'Branch being rebased onto', theirs: 'Commit being replayed' },
  'cherry-picking': { ours: 'Current branch', theirs: 'Cherry-picked commit' },
  reverting: { ours: 'Current branch', theirs: 'Reverted change' },
  bisecting: { ours: 'Current version', theirs: 'Incoming version' },
};

function shortRef(value: string | null): string | null {
  if (value === null) return null;
  return value.replace(/^refs\/heads\//, '');
}

/**
 * What the repository is in the middle of, from the markers git leaves in its directory
 * (`rebase-merge`, `MERGE_HEAD`, `CHERRY_PICK_HEAD`, ...). Read only.
 */
export async function readRepoState(cli: GitCli): Promise<GitRepoState> {
  const gitDir = await gitDirectory(cli);
  const at = (name: string) => join(gitDir, name);
  const unresolved = (await unmergedEntries(cli)).length > 0;
  const symbolic = await cli.run(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const currentBranch = symbolic.exitCode === 0 ? symbolic.stdout.trim() : null;

  let state: GitRepoStateKind = 'idle';
  let interactive = false;
  let step: number | null = null;
  let total: number | null = null;
  let head: string | null = null;
  let branch: string | null = currentBranch;
  let onto: string | null = null;

  const rebaseDirectory = (await exists(at('rebase-merge')))
    ? 'rebase-merge'
    : (await exists(at('rebase-apply')))
      ? 'rebase-apply'
      : null;
  if (rebaseDirectory !== null) {
    state = 'rebasing';
    const dir = (name: string) => join(rebaseDirectory, name);
    interactive = await exists(at(dir('interactive')));
    const current = await readSmall(
      at(dir(rebaseDirectory === 'rebase-merge' ? 'msgnum' : 'next')),
    );
    const last = await readSmall(at(dir(rebaseDirectory === 'rebase-merge' ? 'end' : 'last')));
    step = current === null ? null : Number.parseInt(current, 10) || null;
    total = last === null ? null : Number.parseInt(last, 10) || null;
    branch = shortRef(await readSmall(at(dir('head-name'))));
    if (branch === 'detached HEAD') branch = null;
    onto = await readSmall(at(dir('onto')));
    head = (await readSmall(at('REBASE_HEAD'))) ?? (await readSmall(at(dir('stopped-sha'))));
  } else if (await exists(at('CHERRY_PICK_HEAD'))) {
    state = 'cherry-picking';
    head = await readSmall(at('CHERRY_PICK_HEAD'));
  } else if (await exists(at('REVERT_HEAD'))) {
    state = 'reverting';
    head = await readSmall(at('REVERT_HEAD'));
  } else if (await exists(at('MERGE_HEAD'))) {
    state = 'merging';
    head = (await readSmall(at('MERGE_HEAD')))?.split('\n')[0] ?? null;
  } else {
    const todo = await readSmall(at('sequencer/todo'));
    const verb = todo?.split(/\s/, 1)[0];
    if (verb === 'pick') state = 'cherry-picking';
    else if (verb === 'revert') state = 'reverting';
    else if ((await exists(at('BISECT_LOG'))) || (await exists(at('BISECT_START')))) {
      state = 'bisecting';
    }
  }
  if ((state === 'cherry-picking' || state === 'reverting') && (await exists(at('sequencer')))) {
    const todo = await readSmall(at('sequencer/todo'));
    const remaining =
      todo === null
        ? 0
        : todo.split('\n').filter((line) => line.trim() && !line.startsWith('#')).length;
    if (remaining > 0 && head === null) {
      head = todo?.split('\n')[0]?.split(/\s+/)[1] ?? null;
    }
    total = remaining > 0 ? remaining : null;
  }

  const active = state !== 'idle';
  const labels = OPERATION_LABELS[state];
  const conflicted = active && unresolved;
  return {
    state,
    conflicted,
    canContinue: active && state !== 'bisecting' && !unresolved,
    canSkip: state === 'rebasing' || state === 'cherry-picking' || state === 'reverting',
    canAbort: active,
    interactive,
    step,
    total,
    head,
    branch,
    onto,
    oursLabel: labels.ours,
    theirsLabel: labels.theirs,
  };
}

async function readSide(
  cli: GitCli,
  stage: { mode: string; sha: string } | undefined,
): Promise<GitConflictSide> {
  if (!stage) {
    return { exists: false, sha: null, mode: null, binary: false, truncated: false, content: null };
  }
  const result = await cli.run(['cat-file', 'blob', stage.sha], {
    maxOutputBytes: MAX_CONFLICT_CONTENT_BYTES,
  });
  const binary = result.stdout.slice(0, 8000).includes('\0');
  return {
    exists: true,
    sha: stage.sha,
    mode: stage.mode,
    binary,
    truncated: result.truncated,
    content: binary || result.truncated ? null : result.stdout,
  };
}

async function readMerged(root: string, path: string): Promise<GitConflictMerged> {
  const absolute = join(root, path);
  try {
    const info = await lstat(absolute);
    if (!info.isFile()) {
      return { exists: true, binary: false, truncated: false, content: null, hasMarkers: false };
    }
    if (info.size > MAX_CONFLICT_CONTENT_BYTES) {
      return { exists: true, binary: false, truncated: true, content: null, hasMarkers: true };
    }
    const buffer = await readFile(absolute);
    const binary = buffer.subarray(0, 8000).includes(0);
    const content = binary ? null : buffer.toString('utf8');
    return {
      exists: true,
      binary,
      truncated: false,
      content,
      hasMarkers: content !== null && countConflictMarkerLines(content) > 0,
    };
  } catch {
    return { exists: false, binary: false, truncated: false, content: null, hasMarkers: false };
  }
}

/** The unresolved paths with their three sides and the working-tree file. */
export async function readConflicts(cli: GitCli, repoState: GitRepoState): Promise<GitConflicts> {
  const entries = await unmergedEntries(cli);
  const files: GitConflictFile[] = [];
  for (const entry of entries.slice(0, MAX_CONFLICT_FILES)) {
    const { kind, code } = conflictKind(entry);
    files.push({
      path: entry.path,
      code,
      kind,
      base: await readSide(cli, entry.stages.get(1)),
      ours: await readSide(cli, entry.stages.get(2)),
      theirs: await readSide(cli, entry.stages.get(3)),
      merged: await readMerged(cli.root, entry.path),
    });
  }
  return { repoState, count: entries.length, files };
}
