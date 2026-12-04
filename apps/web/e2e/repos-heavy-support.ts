import type { Route } from '@playwright/test';
import { makeGitFixture, patchFor } from './environments-git-support';
import { ReposApi } from './repos-support';
import { alpha, beta, gamma } from './support';

// ---------------------------------------------------------------------------
// "Heavy" Git data for the Repository page (AC-6 / AC-7 of docs/design/10): 10,000 commits served
// page by page through the graph cursor, 3,000 changed files, one commit that changed 120 files,
// and a diff of 20,000 lines. Everything is generated on demand so the mock itself stays cheap.
// ---------------------------------------------------------------------------

export const HEAVY_COMMITS = 10_000;
export const HEAVY_FILES = 3_000;
export const BIG_DIFF_LINES = 20_000;
export const BIG_FILE = 'src/generated/big.ts';
export const WIDE_COMMIT_FILES = 120;

const sha = (index: number) => (0x100000 + index).toString(16).padStart(40, '0');

export function bigPatch(path: string, lines: number): string {
  const body: string[] = [];
  for (let index = 0; index < lines; index += 1) {
    body.push(
      index % 5 === 0
        ? `-const value${index} = ${index}; // ${'x'.repeat(index % 40)}`
        : index % 5 === 1
          ? `+const value${index} = ${index + 1}; // ${'y'.repeat(index % 40)}`
          : ` context line ${index}`,
    );
  }
  const removed = body.filter((line) => line.startsWith('-')).length;
  const added = body.filter((line) => line.startsWith('+')).length;
  const context = body.length - removed - added;
  return [
    `diff --git a/${path} b/${path}`,
    'index 1111111..2222222 100644',
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${context + removed} +1,${context + added} @@ big`,
    ...body,
    '',
  ].join('\n');
}

export function commitFiles(index: number): string[] {
  const count = index % 7 === 0 ? WIDE_COMMIT_FILES : (index % 4) + 1;
  return Array.from({ length: count }, (_, at) => `src/module-${index % 50}/file-${at}.ts`);
}

export class HeavyReposApi extends ReposApi {
  heavyRepo = 'r-heavy';
  graphRequests: string[] = [];

  constructor() {
    super([structuredClone(alpha), structuredClone(beta), structuredClone(gamma)]);
    this.addRepo({ id: this.heavyRepo, name: 'heavy-repo', path: '/work/heavy-repo' });
    const fixture = makeGitFixture();
    fixture.unstaged = Array.from({ length: HEAVY_FILES }, (_, index) => ({
      path: index === 0 ? BIG_FILE : `src/pkg-${index % 60}/file-${index}.ts`,
      kind: 'modified' as const,
    }));
    fixture.staged = [{ path: 'README.md', kind: 'modified' }];
    fixture.untracked = [];
    fixture.patches = {
      's:README.md': patchFor('README.md', ['# Old title'], ['# New title']),
      [`u:${BIG_FILE}`]: bigPatch(BIG_FILE, BIG_DIFF_LINES),
    };
    this.seedRepo(this.heavyRepo, fixture);
  }

  protected override async handleGit(
    route: Route,
    method: string,
    id: string,
    rest: string,
    body: unknown,
    query: URLSearchParams,
    scope: 'project' | 'repo' = 'project',
  ) {
    const json = (payload: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: payload }),
      });
    if (id === this.heavyRepo && method === 'GET') {
      if (rest === 'graph') {
        this.graphRequests.push(query.toString());
        const limit = Number(query.get('limit') ?? 100);
        const cursor = query.get('cursor');
        const offset = cursor ? Number(cursor.replace('c', '')) : 0;
        const end = Math.min(HEAVY_COMMITS, offset + limit);
        const commits = [];
        for (let index = offset; index < end; index += 1) {
          const files = commitFiles(index).length;
          commits.push({
            sha: sha(index),
            shortSha: sha(index).slice(0, 7),
            parents: index + 1 < HEAVY_COMMITS ? [sha(index + 1)] : [],
            authorName: 'Dev One',
            authorEmail: 'dev@example.com',
            authoredAt: new Date(1_700_000_000_000 - index * 60_000).toISOString(),
            committedAt: new Date(1_700_000_000_000 - index * 60_000).toISOString(),
            subject: `Commit số ${HEAVY_COMMITS - index}`,
            refs:
              index === 0
                ? [{ name: 'main', fullName: 'refs/heads/main', kind: 'branch', current: true }]
                : [],
            lane: 0,
            parentLanes: index + 1 < HEAVY_COMMITS ? [0] : [],
            passLanes: [],
            mergeLanes: [],
            ...(query.get('stats') === 'true'
              ? { stats: { files, additions: files * 3, deletions: files } }
              : {}),
          });
        }
        return json({
          commits,
          hasMore: end < HEAVY_COMMITS,
          nextCursor: end < HEAVY_COMMITS ? `c${end}` : null,
          limit,
          offset,
          laneCount: 1,
          head: sha(0),
          branch: 'main',
          stale: false,
        });
      }
      const commit = rest.match(/^commits\/([0-9a-f]{40})$/);
      if (commit) {
        const index = Number.parseInt(commit[1] as string, 16) - 0x100000;
        const paths = commitFiles(index);
        const only = query.get('path');
        const files = paths.map((path) => ({
          path,
          kind: 'modified',
          additions: 3,
          deletions: 1,
          binary: false,
        }));
        const patch = paths
          .filter((path) => only === null || path === only)
          .slice(0, 8)
          .map((path) => patchFor(path, ['old line'], ['new line', 'another line']))
          .join('');
        return json({
          sha: commit[1],
          shortSha: (commit[1] as string).slice(0, 7),
          parents: index + 1 < HEAVY_COMMITS ? [sha(index + 1)] : [],
          authorName: 'Dev One',
          authorEmail: 'dev@example.com',
          authoredAt: '2024-01-02T03:04:05Z',
          committerName: 'Dev One',
          committerEmail: 'dev@example.com',
          committedAt: '2024-01-02T03:04:05Z',
          subject: `Commit số ${HEAVY_COMMITS - index}`,
          body: 'Nội dung mô tả dài của commit.',
          refs: [],
          files,
          stats: { files: files.length, additions: files.length * 3, deletions: files.length },
          patch,
          truncated: only === null && paths.length > 8,
          path: only,
        });
      }
    }
    return super.handleGit(route, method, id, rest, body, query, scope);
  }
}
