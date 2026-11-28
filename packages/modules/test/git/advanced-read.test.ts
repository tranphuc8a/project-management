import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GitBlameSchema,
  GitCommitDetailSchema,
  GitCompareSchema,
  GitConflictsSchema,
  GitGraphSchema,
  GitReflogSchema,
  GitRepoStateSchema,
  GitStashDetailSchema,
} from '@dwp/contracts';
import { assignLanes, parseDecorations } from '@dwp/host';
import { GitServiceError } from '../../src/git/errors';
import { PROJECT, caught, createRepository, git, head, serviceFor } from './advanced-fixture';
import { commitFiles, removeTempDirectories, write } from './fixture';

afterEach(removeTempDirectories);

/** main: A - B - M(merge of feature) - E ; feature: B - C - D */
async function branchyRepository() {
  const directory = await createRepository();
  const a = await commitFiles(directory, { 'a.txt': 'a\n' }, 'A');
  const b = await commitFiles(directory, { 'b.txt': 'b\n' }, 'B');
  git(directory, 'switch', '-q', '-c', 'feature');
  const c = await commitFiles(directory, { 'c.txt': 'c\n' }, 'C');
  const d = await commitFiles(directory, { 'd.txt': 'd\n' }, 'D');
  git(directory, 'switch', '-q', 'main');
  await commitFiles(directory, { 'e.txt': 'e\n' }, 'E-main');
  git(directory, 'merge', '-q', '--no-ff', '-m', 'M merge feature', 'feature');
  const m = head(directory);
  const e = await commitFiles(directory, { 'f.txt': 'f\n' }, 'F');
  git(directory, 'tag', 'v1', b);
  return { directory, a, b, c, d, m, e, service: serviceFor(directory) };
}

describe('parseDecorations / assignLanes', () => {
  it('parses full decorations into structured refs', () => {
    expect(
      parseDecorations(
        'HEAD -> refs/heads/main, tag: refs/tags/v1, refs/remotes/origin/main, refs/remotes/origin/HEAD, refs/heads/feat/x, refs/stash',
      ),
    ).toEqual([
      { name: 'HEAD', fullName: 'HEAD', kind: 'head', current: false },
      { name: 'main', fullName: 'refs/heads/main', kind: 'branch', current: true },
      { name: 'feat/x', fullName: 'refs/heads/feat/x', kind: 'branch', current: false },
      { name: 'origin/main', fullName: 'refs/remotes/origin/main', kind: 'remote', current: false },
      { name: 'v1', fullName: 'refs/tags/v1', kind: 'tag', current: false },
    ]);
  });

  it('assigns columns for a fork and a merge, and can continue from a saved state', () => {
    const commits = [
      { sha: 'm', parents: ['x', 'c'] },
      { sha: 'x', parents: ['b'] },
      { sha: 'c', parents: ['b'] },
      { sha: 'b', parents: [] },
    ];
    const all = assignLanes(commits);
    expect(all.rows.map((row) => row.lane)).toEqual([0, 0, 1, 0]);
    expect(all.rows[0]?.parentLanes).toEqual([0, 1]);
    expect(all.rows[3]?.mergeLanes).toEqual([1]);
    expect(all.laneCount).toBe(2);
    const first = assignLanes(commits.slice(0, 2));
    const rest = assignLanes(commits.slice(2), first.active);
    expect([...first.rows, ...rest.rows].map((row) => row.lane)).toEqual(
      all.rows.map((row) => row.lane),
    );
  });
});

describe('graph', () => {
  it('lists commits children-before-parents with parents, refs and lane data', async () => {
    const { service, m, e, b, d } = await branchyRepository();
    const graph = GitGraphSchema.parse(await service.graph(PROJECT, { all: true }));
    const order = graph.commits.map((commit) => commit.sha);
    // Topological: every commit appears before all of its parents.
    for (const commit of graph.commits) {
      for (const parent of commit.parents) {
        expect(order.indexOf(commit.sha)).toBeLessThan(order.indexOf(parent));
      }
    }
    expect(graph.commits.map((commit) => commit.subject).sort()).toEqual(
      ['A', 'B', 'C', 'D', 'E-main', 'F', 'M merge feature'].sort(),
    );
    const tip = graph.commits[0];
    expect(tip?.sha).toBe(e);
    expect(tip?.refs).toEqual([
      expect.objectContaining({ kind: 'head' }),
      expect.objectContaining({ name: 'main', kind: 'branch', current: true }),
    ]);
    const merge = graph.commits.find((commit) => commit.sha === m);
    expect(merge?.parents).toHaveLength(2);
    expect(merge?.parentLanes).toHaveLength(2);
    expect(new Set(merge?.parentLanes).size).toBe(2);
    expect(graph.commits.find((commit) => commit.sha === d)?.refs[0]).toMatchObject({
      name: 'feature',
      kind: 'branch',
      current: false,
    });
    expect(graph.commits.find((commit) => commit.sha === b)?.refs).toContainEqual(
      expect.objectContaining({ name: 'v1', kind: 'tag' }),
    );
    expect(graph.laneCount).toBeGreaterThanOrEqual(2);
    expect(graph.head).toBe(e);
    expect(graph.branch).toBe('main');
    expect(graph.hasMore).toBe(false);
    expect(graph.nextCursor).toBeNull();
  });

  it('restricts to given branches and to HEAD by default', async () => {
    const { service, directory } = await branchyRepository();
    git(directory, 'switch', '-q', 'feature');
    const onlyHead = await service.graph(PROJECT);
    expect(onlyHead.commits.map((commit) => commit.subject)).toEqual(['D', 'C', 'B', 'A']);
    const picked = await service.graph(PROJECT, { branches: ['main'] });
    expect(picked.commits.map((commit) => commit.subject)).toContain('M merge feature');
    await expect(service.graph(PROJECT, { branches: ['nope'] })).rejects.toMatchObject({
      code: 'REF_NOT_FOUND',
    });
  });

  it('pages stably with a cursor and keeps lanes continuous across pages', async () => {
    const { service } = await branchyRepository();
    const full = await service.graph(PROJECT, { all: true, limit: 100 });
    const collected: typeof full.commits = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const result = await service.graph(PROJECT, {
        all: true,
        limit: 2,
        ...(cursor === undefined ? {} : { cursor }),
      });
      collected.push(...result.commits);
      expect(result.stale).toBe(false);
      if (!result.nextCursor) break;
      expect(result.hasMore).toBe(true);
      cursor = result.nextCursor;
    }
    expect(collected.map((commit) => [commit.sha, commit.lane])).toEqual(
      full.commits.map((commit) => [commit.sha, commit.lane]),
    );
  });

  it('flags a cursor from before a ref moved as stale, and rejects garbage cursors', async () => {
    const { service, directory } = await branchyRepository();
    const first = await service.graph(PROJECT, { all: true, limit: 2 });
    await commitFiles(directory, { 'z.txt': 'z\n' }, 'later');
    const next = await service.graph(PROJECT, {
      all: true,
      limit: 2,
      cursor: first.nextCursor as string,
    });
    expect(next.stale).toBe(true);
    await expect(service.graph(PROJECT, { cursor: 'not-a-cursor' })).rejects.toBeInstanceOf(
      GitServiceError,
    );
  });

  it('handles an empty repository and the since filter', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    expect((await service.graph(PROJECT, { all: true })).commits).toEqual([]);
    process.env.GIT_COMMITTER_DATE = '2001-02-03T04:05:06Z';
    try {
      await commitFiles(directory, { 'a.txt': 'a\n' }, 'old');
    } finally {
      delete process.env.GIT_COMMITTER_DATE;
    }
    await commitFiles(directory, { 'b.txt': 'b\n' }, 'recent');
    expect(
      (await service.graph(PROJECT, { since: '2020-01-01' })).commits.map((c) => c.subject),
    ).toEqual(['recent']);
    expect((await service.graph(PROJECT, { since: '2000-01-01' })).commits).toHaveLength(2);
  });
});

describe('commit detail and compare', () => {
  it('returns metadata, files, stats and a patch; a merge is shown against its first parent', async () => {
    const { service, c, m, a } = await branchyRepository();
    const detail = GitCommitDetailSchema.parse(await service.commitDetail(PROJECT, c));
    expect(detail).toMatchObject({
      sha: c,
      subject: 'C',
      authorName: 'Test User',
      parents: [expect.any(String)],
      stats: { files: 1, additions: 1, deletions: 0 },
    });
    expect(detail.files[0]).toMatchObject({ path: 'c.txt', kind: 'added' });
    expect(detail.patch).toContain('+c');

    const root = await service.commitDetail(PROJECT, a);
    expect(root.parents).toEqual([]);
    expect(root.files.map((file) => file.path)).toEqual(['a.txt']);

    const merge = await service.commitDetail(PROJECT, m);
    expect(merge.files.map((file) => file.path).sort()).toEqual(['c.txt', 'd.txt']);

    const filtered = await service.commitDetail(PROJECT, m, { path: 'c.txt' });
    expect(filtered.patch).toContain('c.txt');
    expect(filtered.patch).not.toContain('d.txt');
    expect(filtered.files).toHaveLength(2);
    await expect(service.commitDetail(PROJECT, 'deadbeef00')).rejects.toMatchObject({
      code: 'REF_NOT_FOUND',
    });
    await expect(service.commitDetail(PROJECT, '--output=x')).rejects.toBeInstanceOf(
      GitServiceError,
    );
  });

  it('cuts big patches and reports it', async () => {
    const directory = await createRepository();
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'A');
    const big = await commitFiles(directory, { 'big.txt': 'x\n'.repeat(5000) }, 'big');
    const small = new (await import('../../src/git/service')).GitService({
      projects: { getProject: () => null },
      repos: { getRepo: () => ({ path: directory }) },
      git: { env: { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } },
      maxDiffBytes: 512,
    });
    const detail = await small.commitDetail({ repoId: 'x' }, big);
    expect(detail.truncated).toBe(true);
    expect(detail.patch.length).toBeLessThanOrEqual(1024);
    expect(detail.stats.additions).toBe(5000);
  });

  it('compares two refs with ahead/behind, merge base and commits', async () => {
    const { service, b, directory } = await branchyRepository();
    const result = GitCompareSchema.parse(
      await service.compare(PROJECT, { base: 'feature', head: 'main' }),
    );
    expect(result.mergeBase).toBe(git(directory, 'merge-base', 'feature', 'main').trim());
    expect(result.ahead).toBe(3); // E-main, M, F
    expect(result.behind).toBe(0);
    expect(result.commits.map((commit) => commit.subject)).toEqual([
      'F',
      'M merge feature',
      'E-main',
    ]);
    expect(result.files.map((file) => file.path).sort()).toEqual(['e.txt', 'f.txt']);

    const threeDot = await service.compare(PROJECT, {
      base: 'v1',
      head: 'feature',
      threeDot: true,
    });
    expect(threeDot.files.map((file) => file.path).sort()).toEqual(['c.txt', 'd.txt']);
    expect(threeDot.baseSha).toBe(b);
    await expect(service.compare(PROJECT, { base: 'main', head: 'nope' })).rejects.toMatchObject({
      code: 'REF_NOT_FOUND',
    });
  });
});

describe('reflog, stash and blame', () => {
  it('reads the reflog after commits, amend and reset', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    const first = await commitFiles(directory, { 'a.txt': 'a\n' }, 'first');
    await commitFiles(directory, { 'b.txt': 'b\n' }, 'second');
    git(directory, 'commit', '-q', '--amend', '-m', 'second amended');
    git(directory, 'reset', '-q', '--hard', first);
    const reflog = GitReflogSchema.parse(await service.reflog(PROJECT, { limit: 10 }));
    expect(reflog.entries.map((entry) => entry.action)).toEqual([
      'reset',
      'commit (amend)',
      'commit',
      'commit (initial)',
    ]);
    expect(reflog.entries[0]).toMatchObject({ index: 0, selector: 'HEAD@{0}', sha: first });
    expect(reflog.entries[0]?.message).toContain('moving to');
    expect(reflog.entries[1]?.message).toBe('second amended');
    expect(Number.isNaN(Date.parse(reflog.entries[0]?.at ?? ''))).toBe(false);
    const limited = await service.reflog(PROJECT, { limit: 2 });
    expect(limited.entries).toHaveLength(2);
    expect(limited.hasMore).toBe(true);
    expect((await service.reflog(PROJECT, { ref: 'main' })).entries.length).toBeGreaterThan(0);
    await expect(service.reflog(PROJECT, { ref: 'nope' })).rejects.toMatchObject({
      code: 'REF_NOT_FOUND',
    });
  });

  it('lists and shows stash entries including untracked files', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'a.txt': 'a\n' }, 'first');
    expect(await service.stashList(PROJECT)).toEqual([]);
    await write(directory, 'a.txt', 'a changed\n');
    await write(directory, 'u.txt', 'untracked\n');
    await service.stash(PROJECT, { message: 'work in progress', includeUntracked: true });
    const [entry] = await service.stashList(PROJECT);
    expect(entry).toMatchObject({
      index: 0,
      selector: 'stash@{0}',
      branch: 'main',
      message: expect.stringContaining('work in progress'),
    });
    const detail = GitStashDetailSchema.parse(await service.stashShow(PROJECT, 0));
    expect(detail.files.map((file) => file.path)).toEqual(['a.txt']);
    expect(detail.untracked).toEqual(['u.txt']);
    expect(detail.patch).toContain('+a changed');
    await expect(service.stashShow(PROJECT, 5)).rejects.toMatchObject({ code: 'STASH_NOT_FOUND' });
  });

  it('blames a file line by line', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    const one = await commitFiles(directory, { 'a.txt': 'one\ntwo\n' }, 'first');
    const two = await commitFiles(directory, { 'a.txt': 'one\ntwo\nthree\n' }, 'second');
    const blame = GitBlameSchema.parse(await service.blame(PROJECT, { path: 'a.txt' }));
    expect(blame.lines.map((line) => [line.line, line.sha, line.content])).toEqual([
      [1, one, 'one'],
      [2, one, 'two'],
      [3, two, 'three'],
    ]);
    expect(blame.lines[2]).toMatchObject({ author: 'Test User', summary: 'second' });
    await expect(service.blame(PROJECT, { path: 'missing.txt' })).rejects.toMatchObject({
      code: 'REF_NOT_FOUND',
    });
  });
});

describe('repo state and conflicts', () => {
  it('is idle for a normal repository and reports a conflicted merge with three sides', async () => {
    const directory = await createRepository();
    const service = serviceFor(directory);
    await commitFiles(directory, { 'f.txt': 'base\n', 'gone.txt': 'x\n' }, 'base');
    git(directory, 'switch', '-q', '-c', 'topic');
    await commitFiles(directory, { 'f.txt': 'topic\n' }, 'topic change');
    git(directory, 'rm', '-q', 'gone.txt');
    git(directory, 'commit', '-q', '-m', 'topic removes gone');
    git(directory, 'switch', '-q', 'main');
    await commitFiles(directory, { 'f.txt': 'main\n', 'gone.txt': 'y\n' }, 'main change');

    expect(GitRepoStateSchema.parse(await service.repoState(PROJECT))).toMatchObject({
      state: 'idle',
      canContinue: false,
      canAbort: false,
    });
    const error = await caught(service.merge(PROJECT, { ref: 'topic' }));
    expect(error).toMatchObject({ code: 'CONFLICTS' });

    const state = await service.repoState(PROJECT);
    expect(state).toMatchObject({
      state: 'merging',
      conflicted: true,
      canContinue: false,
      canSkip: false,
      canAbort: true,
      branch: 'main',
    });
    const conflicts = GitConflictsSchema.parse(await service.conflicts(PROJECT));
    expect(conflicts.count).toBe(2);
    const f = conflicts.files.find((file) => file.path === 'f.txt');
    expect(f).toMatchObject({ code: 'UU', kind: 'both-modified' });
    expect([f?.base.content, f?.ours.content, f?.theirs.content]).toEqual([
      'base\n',
      'main\n',
      'topic\n',
    ]);
    expect(f?.merged.hasMarkers).toBe(true);
    expect(f?.merged.content).toContain('<<<<<<<');
    const gone = conflicts.files.find((file) => file.path === 'gone.txt');
    expect(gone).toMatchObject({ code: 'UD', kind: 'deleted-by-them' });
    expect(gone?.theirs).toMatchObject({ exists: false, content: null });
    await writeFile(join(directory, 'extra.txt'), '');
  });
});

describe('graph stats', () => {
  it('adds files / additions / deletions per commit only when asked, a merge against its first parent', async () => {
    const { service, a, d, m, directory } = await branchyRepository();
    await write(directory, 'a.txt', 'a\nmore\n');
    git(directory, 'commit', '-q', '-am', 'edit a');
    const edit = head(directory);

    const plain = GitGraphSchema.parse(await service.graph(PROJECT, { all: true }));
    expect(plain.commits.every((commit) => commit.stats === undefined)).toBe(true);

    const graph = GitGraphSchema.parse(await service.graph(PROJECT, { all: true, stats: true }));
    const stat = (sha: string) => graph.commits.find((commit) => commit.sha === sha)?.stats;
    expect(stat(a)).toEqual({ files: 1, additions: 1, deletions: 0 });
    expect(stat(d)).toEqual({ files: 1, additions: 1, deletions: 0 });
    expect(stat(edit)).toEqual({ files: 1, additions: 1, deletions: 0 });
    // The merge brought c.txt and d.txt into main: two files against the first parent.
    expect(stat(m)).toEqual({ files: 2, additions: 2, deletions: 0 });
    expect(graph.commits.map((commit) => commit.sha)).toEqual(
      plain.commits.map((commit) => commit.sha),
    );
  });
});
