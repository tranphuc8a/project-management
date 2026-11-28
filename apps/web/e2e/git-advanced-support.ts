import type { Route } from '@playwright/test';
import { MockApi } from './support';

// ---------------------------------------------------------------------------
// Mocked advanced Git API (docs/21-git-advanced-contract.md) for `/repos/:id/git/*`. It keeps a
// small repository model (graph with lanes, refs, reflog, stash, conflicts, repo state) and the
// rules the UI depends on: destructive operations need a single-use token bound to the repository
// version, writes are refused with OPERATION_IN_PROGRESS while an operation is mid-way, a merge
// that conflicts leaves the repository `merging`, `resolve` refuses leftover markers.
// ---------------------------------------------------------------------------

export const REPO_ID = 'repo-1';

export type RefFixture = {
  name: string;
  fullName: string;
  kind: 'head' | 'branch' | 'remote' | 'tag';
  current: boolean;
};

export type GraphCommitFixture = {
  sha: string;
  subject: string;
  author: string;
  parents: string[];
  refs: RefFixture[];
  lane: number;
  parentLanes: number[];
  passLanes: number[];
  mergeLanes: number[];
};

export type RepoStateFixture = {
  state: 'idle' | 'merging' | 'rebasing' | 'cherry-picking' | 'reverting' | 'bisecting';
  conflicted: boolean;
  canContinue: boolean;
  canSkip: boolean;
  canAbort: boolean;
  interactive: boolean;
  step: number | null;
  total: number | null;
  head: string | null;
  branch: string | null;
  onto: string | null;
  oursLabel: string;
  theirsLabel: string;
};

type Side = {
  exists: boolean;
  sha: string | null;
  mode: string | null;
  binary: boolean;
  truncated: boolean;
  content: string | null;
};

export type ConflictFixture = {
  path: string;
  code: string;
  kind: string;
  base: Side;
  ours: Side;
  theirs: Side;
  merged: {
    exists: boolean;
    binary: boolean;
    truncated: boolean;
    content: string | null;
    hasMarkers: boolean;
  };
};

export type StashFixture = {
  sha: string;
  message: string;
  branch: string | null;
  untracked: string[];
};

type TokenRecord = { key: string; version: number; used: boolean };

const hex = (prefix: string) => prefix + '0'.repeat(40 - prefix.length);
export const sha = hex;

const ref = (name: string, kind: RefFixture['kind'], current = false): RefFixture => ({
  name,
  fullName:
    kind === 'head'
      ? 'HEAD'
      : `refs/${kind === 'branch' ? 'heads' : kind === 'tag' ? 'tags' : 'remotes'}/${name}`,
  kind,
  current,
});

/** main (lane 0) merged feature (lane 1): two lanes, one merge commit, a tag and a remote ref. */
export function branchingHistory(): GraphCommitFixture[] {
  return [
    {
      sha: hex('a3c0de1'),
      subject: 'Merge branch feature vào main',
      author: 'Dev One',
      parents: [hex('a2c0de2'), hex('b2f00d2')],
      refs: [ref('HEAD', 'head', true), ref('main', 'branch', true)],
      lane: 0,
      parentLanes: [0, 1],
      passLanes: [],
      mergeLanes: [],
    },
    {
      sha: hex('b2f00d2'),
      subject: 'feat: thêm ô tìm kiếm',
      author: 'Dev Two',
      parents: [hex('b1f00d1')],
      refs: [ref('feature', 'branch')],
      lane: 1,
      parentLanes: [1],
      passLanes: [0],
      mergeLanes: [],
    },
    {
      sha: hex('a2c0de2'),
      subject: 'fix: sửa lỗi chính tả',
      author: 'Dev One',
      parents: [hex('a1c0de1')],
      refs: [ref('origin/main', 'remote')],
      lane: 0,
      parentLanes: [0],
      passLanes: [1],
      mergeLanes: [],
    },
    {
      sha: hex('b1f00d1'),
      subject: 'feat: dựng khung tìm kiếm',
      author: 'Dev Two',
      parents: [hex('a1c0de1')],
      refs: [],
      lane: 1,
      parentLanes: [1],
      passLanes: [0],
      mergeLanes: [],
    },
    {
      sha: hex('a1c0de1'),
      subject: 'chore: cập nhật phụ thuộc',
      author: 'Dev One',
      parents: [hex('0ba5e00')],
      refs: [ref('v1.0', 'tag')],
      lane: 0,
      parentLanes: [0],
      passLanes: [],
      mergeLanes: [1],
    },
    {
      sha: hex('0ba5e00'),
      subject: 'init: khởi tạo dự án',
      author: 'Dev One',
      parents: [],
      refs: [],
      lane: 0,
      parentLanes: [],
      passLanes: [],
      mergeLanes: [],
    },
  ];
}

/** A linear history of `count` commits (for paging). */
export function linearHistory(count: number): GraphCommitFixture[] {
  return Array.from({ length: count }, (_, index) => {
    const n = count - index;
    return {
      sha: hex(`c${n.toString(16).padStart(6, '0')}`),
      subject: `commit số ${n}`,
      author: n % 2 === 0 ? 'Dev One' : 'Dev Two',
      parents: n > 1 ? [hex(`c${(n - 1).toString(16).padStart(6, '0')}`)] : [],
      refs: index === 0 ? [ref('HEAD', 'head', true), ref('main', 'branch', true)] : [],
      lane: 0,
      parentLanes: n > 1 ? [0] : [],
      passLanes: [],
      mergeLanes: [],
    };
  });
}

export function idleState(overrides: Partial<RepoStateFixture> = {}): RepoStateFixture {
  return {
    state: 'idle',
    conflicted: false,
    canContinue: false,
    canSkip: false,
    canAbort: false,
    interactive: false,
    step: null,
    total: null,
    head: null,
    branch: 'main',
    onto: null,
    oursLabel: 'main (nhánh hiện tại)',
    theirsLabel: 'feature (nhánh được merge)',
    ...overrides,
  };
}

const text = (content: string | null, exists = true): Side => ({
  exists,
  sha: exists ? hex('5de0001') : null,
  mode: exists ? '100644' : null,
  binary: false,
  truncated: false,
  content,
});

export function conflictFile(
  path: string,
  options: { kind?: string; code?: string } = {},
): ConflictFixture {
  const merged = [
    'export function total(items) {',
    '<<<<<<< HEAD',
    '  return items.reduce((sum, item) => sum + item.price, 0);',
    '=======',
    '  return items.map((item) => item.price).reduce((a, b) => a + b, 0);',
    '>>>>>>> feature',
    '}',
    '',
  ].join('\n');
  return {
    path,
    code: options.code ?? 'UU',
    kind: options.kind ?? 'both-modified',
    base: text('export function total(items) {\n  return 0;\n}\n'),
    ours:
      options.kind === 'deleted-by-us'
        ? text(null, false)
        : text(
            'export function total(items) {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n',
          ),
    theirs: text(
      'export function total(items) {\n  return items.map((item) => item.price).reduce((a, b) => a + b, 0);\n}\n',
    ),
    merged: { exists: true, binary: false, truncated: false, content: merged, hasMarkers: true },
  };
}

const FILES = [
  { path: 'src/search.ts', kind: 'added', additions: 3, deletions: 0, binary: false },
  { path: 'README.md', kind: 'modified', additions: 1, deletions: 1, binary: false },
  { path: 'assets/logo.png', kind: 'added', additions: null, deletions: null, binary: true },
  {
    path: 'old/name.ts',
    originalPath: 'old/legacy.ts',
    kind: 'renamed',
    additions: 0,
    deletions: 0,
    binary: false,
  },
];

const PATCH = [
  'diff --git a/src/search.ts b/src/search.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/search.ts',
  '@@ -0,0 +1,3 @@',
  '+export function search(items, query) {',
  '+  return items.filter((item) => item.includes(query));',
  '+}',
  'diff --git a/README.md b/README.md',
  '--- a/README.md',
  '+++ b/README.md',
  '@@ -1,2 +1,2 @@',
  ' # Dự án',
  '-Bản cũ',
  '+Bản mới',
  'diff --git a/assets/logo.png b/assets/logo.png',
  'new file mode 100644',
  'Binary files /dev/null and b/assets/logo.png differ',
  '',
].join('\n');

const STATS = { files: FILES.length, additions: 4, deletions: 1 };

const DESTRUCTIVE = new Set([
  'rebase',
  'rebaseInteractive',
  'resetSoft',
  'resetMixed',
  'resetHard',
  'stashDrop',
  'amend',
]);

type TodoItem = { action: string; sha: string; message?: string };

export class GitAdvancedApi extends MockApi {
  commits: GraphCommitFixture[] = branchingHistory();
  repoState: RepoStateFixture = idleState();
  conflicts: ConflictFixture[] = [];
  stashes: StashFixture[] = [];
  reflog: Array<{ sha: string; action: string; message: string }> = [
    {
      sha: hex('a3c0de1'),
      action: 'merge',
      message: 'merge feature: Merge made by the ort strategy',
    },
    { sha: hex('a2c0de2'), action: 'rebase (finish)', message: 'fix: sửa lỗi chính tả' },
    { sha: hex('dead001'), action: 'reset', message: 'moving to HEAD~1' },
    { sha: hex('a1c0de1'), action: 'commit', message: 'chore: cập nhật phụ thuộc' },
  ];
  /** Commits `onto..HEAD` of a plain branch (newest first) for the rebase-i editor. */
  topic: Array<{ sha: string; subject: string; parents: string[] }> = [
    { sha: hex('d4d0004'), subject: 'D: dọn dẹp', parents: [hex('c3c0003')] },
    { sha: hex('c3c0003'), subject: 'C: thêm kiểm thử', parents: [hex('b2b0002')] },
    { sha: hex('b2b0002'), subject: 'B: sửa lỗi nhỏ', parents: [hex('a1a0001')] },
    { sha: hex('a1a0001'), subject: 'A: thêm tính năng', parents: [hex('0ba5e00')] },
  ];
  /** Rebase / merge target whose commits conflict. */
  conflictRef = 'feature-conflict';
  /** Makes `rebaseInteractive` stop on a conflict after confirming. */
  rebaseConflicts = false;
  /** `rebaseInteractive` describe fails with REBASE_TODO_INVALID and these problems. */
  todoProblems: string[] | null = null;
  /** Whether the working tree has something to stash. */
  hasChanges = true;
  version = 1;
  graphLatencyMs = 0;
  graphFailures = 0;
  stateFailures = 0;
  /** Pages after the first report `stale: true`. */
  staleGraph = false;
  /** Detail of this commit sha comes back `truncated: true`. */
  truncatedSha: string | null = null;
  /** The next execute of a destructive operation answers a stale-token 412 (repository changed). */
  expireNextToken = false;
  private tokens = new Map<string, TokenRecord>();
  private tokenCounter = 0;
  private extra = 0;

  seedLong(count: number) {
    this.commits = linearHistory(count);
  }

  /** Puts the repository in the middle of a conflicting merge. */
  startMerge(conflicts: ConflictFixture[] = [conflictFile('src/total.ts')]) {
    this.conflicts = structuredClone(conflicts);
    this.repoState = idleState({
      state: 'merging',
      conflicted: true,
      canContinue: false,
      canSkip: false,
      canAbort: true,
      head: hex('b2f00d2'),
      branch: 'main',
    });
    this.version += 1;
  }

  startRebase(step = 2, total = 4) {
    this.conflicts = [conflictFile('src/total.ts')];
    this.repoState = idleState({
      state: 'rebasing',
      conflicted: true,
      canSkip: true,
      canAbort: true,
      interactive: true,
      step,
      total,
      head: hex('c3c0003'),
      branch: 'topic',
      onto: 'main',
      oursLabel: 'main (nhánh đích)',
      theirsLabel: 'C: thêm kiểm thử (commit đang áp dụng)',
    });
    this.version += 1;
  }

  private settle() {
    this.conflicts = [];
    this.repoState = idleState();
    this.version += 1;
  }

  private pushReflog(action: string, message: string, at = this.commits[0]?.sha ?? hex('0')) {
    this.reflog.unshift({ sha: at, action, message });
  }

  private prepend(subject: string) {
    this.extra += 1;
    const top = this.commits[0];
    const newSha = hex(`e${this.extra.toString(16).padStart(6, '0')}`);
    const others = (top?.parentLanes ?? []).filter((lane) => lane !== 0);
    if (top)
      top.refs = top.refs.filter(
        (item) => item.kind !== 'head' && !(item.kind === 'branch' && item.current),
      );
    this.commits.unshift({
      sha: newSha,
      subject,
      author: 'Dev One',
      parents: top ? [top.sha] : [],
      refs: [ref('HEAD', 'head', true), ref('main', 'branch', true)],
      lane: 0,
      parentLanes: [0],
      passLanes: others,
      mergeLanes: [],
    });
    this.version += 1;
    return newSha;
  }

  private summary(commit: { sha: string; subject: string; parents: string[] }) {
    return {
      sha: commit.sha,
      shortSha: commit.sha.slice(0, 7),
      authorName: 'Dev One',
      authorEmail: 'dev@example.com',
      authoredAt: '2026-01-05T10:00:00Z',
      parents: commit.parents,
      refs: [],
      subject: commit.subject,
    };
  }

  private describeOp(request: Record<string, unknown>) {
    const operation = String(request.operation);
    const consequences: string[] = [];
    let summary = `Do ${operation}.`;
    const short = (value: string) => value.slice(0, 7);
    const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
    // The server's own English sentences (packages/modules/src/git/*): the UI must show Vietnamese.
    if (operation === 'rebaseInteractive') {
      const todo = (request.todo ?? []) as TodoItem[];
      const subject = (sha: string) =>
        this.topic.find((entry) => entry.sha.startsWith(short(sha)))?.subject ?? '';
      const label = (sha: string) => `${short(sha)} ${subject(sha)}`.trim();
      const dropped = todo.filter((item) => item.action === 'drop');
      const reworded = todo.filter((item) => item.action === 'reword');
      const edited = todo.filter((item) => item.action === 'edit');
      let combined = 0;
      if (dropped.length > 0) {
        consequences.push(
          `${dropped.length} commit(s) will be dropped and disappear from the branch (recoverable only through the reflog):`,
          ...dropped.map((item) => `  - ${label(item.sha)}`),
        );
      }
      let target: TodoItem | null = null;
      const groups = new Map<string, TodoItem[]>();
      for (const item of todo) {
        if (item.action === 'drop') continue;
        if (item.action === 'squash' || item.action === 'fixup') {
          combined += 1;
          if (target) groups.set(target.sha, [...(groups.get(target.sha) ?? []), item]);
        } else target = item;
      }
      for (const [sha, members] of groups) {
        consequences.push(
          `${members.length} commit(s) will be combined into ${label(sha)}:`,
          ...members.map(
            (member) =>
              `  - ${member.action} ${label(member.sha)}${member.action === 'fixup' ? ' (its message is discarded)' : ''}`,
          ),
        );
      }
      for (const item of reworded) {
        consequences.push(`Reword ${label(item.sha)} -> "${(item.message ?? '').split('\n')[0]}"`);
      }
      for (const item of edited) {
        consequences.push(`The rebase will stop after ${label(item.sha)} so you can edit it.`);
      }
      const kept = todo.filter((item) => item.action !== 'drop').map((item) => short(item.sha));
      const original = this.topic
        .map((entry) => short(entry.sha))
        .reverse()
        .filter((sha) => kept.includes(sha));
      if (kept.some((sha, index) => sha !== original[index])) {
        consequences.push('The order of the commits changes.');
      }
      consequences.push(
        `${todo.length - dropped.length} commit(s) are replayed and get new ids; the branch moves to the rewritten head.`,
      );
      consequences.push(
        'If a commit conflicts the rebase stops: resolve and continue, skip the commit, or abort.',
      );
      summary = `Interactive rebase of ${this.topic.length} commit(s): ${dropped.length} drop, ${combined} squash/fixup, ${reworded.length} reword, ${edited.length} edit. Onto ${String(request.onto)}.`;
    } else if (operation === 'rebase') {
      summary = `Rebase topic onto ${String(request.onto)}.`;
      consequences.push(
        `${plural(this.topic.length, 'commit')} will be rewritten and get new ids:`,
        ...this.topic.map((entry) => `  ${short(entry.sha)} ${entry.subject}`),
        'If a conflict occurs the rebase stops: resolve it and continue, skip the commit, or abort.',
      );
    } else if (operation === 'stashDrop') {
      const index = Number(request.index);
      const stash = this.stashes[index];
      const selector = `stash@{${index}}`;
      summary = `Drop ${selector} (${stash?.message ?? ''}).`;
      consequences.push(
        `The stash entry ${selector} "${stash?.message ?? ''}" holds ${plural(STATS.files, 'changed file')} (+${STATS.additions} -${STATS.deletions}); they will be deleted.`,
        `Entries after it are renumbered. The commit ${short(stash?.sha ?? '')} stays in git's object store until it is pruned.`,
      );
    } else if (operation.startsWith('reset')) {
      const ref = String(request.ref);
      const index = this.commits.findIndex((commit) => commit.sha.startsWith(ref.slice(0, 7)));
      const leaving = index > 0 ? this.commits.slice(0, index) : [];
      const mode =
        operation === 'resetSoft' ? 'soft' : operation === 'resetMixed' ? 'mixed' : 'hard';
      summary =
        mode === 'hard'
          ? `Hard-reset the current branch to ${ref} (${short(ref)}).`
          : `Reset (${mode}) the current branch to ${ref} (${short(ref)}).`;
      consequences.push(
        leaving.length > 0
          ? `${plural(leaving.length, 'commit')} will no longer be on the current branch (recoverable only through the reflog):`
          : 'No commit leaves the branch.',
        ...leaving.map((commit) => `  ${short(commit.sha)} ${commit.subject}`),
      );
      if (mode === 'soft') consequences.push('The changes of those commits stay staged.');
      if (mode === 'mixed') {
        consequences.push(
          'The changes of those commits stay in the working tree, unstaged; the index is reset.',
        );
      }
      if (mode === 'hard') {
        consequences.push('Untracked files are kept unless the target commit contains them.');
      }
    } else if (operation === 'amend') {
      const top = this.commits[0];
      summary = 'Amend the last commit.';
      consequences.push(
        `Commit ${short(top?.sha ?? '')} "${top?.subject ?? ''}" will be replaced by a new commit with a different id.`,
        'No staged changes: only the message / commit metadata changes.',
      );
    }
    const destructive = DESTRUCTIVE.has(operation);
    let token: string | null = null;
    if (destructive) {
      this.tokenCounter += 1;
      token = `tok-${this.tokenCounter}`;
      this.tokens.set(token, { key: JSON.stringify(request), version: this.version, used: false });
    }
    return {
      operation,
      destructive,
      summary,
      affectedFiles: [],
      consequences,
      confirmationToken: token,
      expiresAt: destructive ? new Date(Date.now() + 60_000).toISOString() : null,
    };
  }

  private applyTodo(todo: TodoItem[]) {
    const byPrefix = (value: string) =>
      this.topic.find((entry) => entry.sha.startsWith(value.slice(0, 7)));
    const next: typeof this.topic = [];
    for (const item of todo) {
      const commit = byPrefix(item.sha);
      if (!commit || item.action === 'drop') continue;
      if ((item.action === 'squash' || item.action === 'fixup') && next.length > 0) continue;
      next.push({
        ...commit,
        subject:
          item.action === 'reword' && item.message
            ? (item.message.split('\n')[0] ?? commit.subject)
            : commit.subject,
      });
    }
    this.topic = next.reverse();
  }

  override async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    const match = path.match(/^\/(repos|projects)\/([^/]+)\/git\/(.+)$/);
    if (!match) return super.handle(route);

    const method = request.method();
    const body = request.postData()
      ? (JSON.parse(request.postData() as string) as Record<string, unknown>)
      : {};
    this.requests.push({ method, path, search: url.search, body });
    const rest = match[3] as string;
    const query = url.searchParams;
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const error = (
      status: number,
      code: string,
      message: string,
      details: Record<string, unknown> = {},
    ) => json(status, { error: { code, message, details, requestId: 'req-mock' } });
    const result = (operation: string, summary: string, extra: Record<string, unknown> = {}) =>
      json(200, {
        data: { operation, summary, output: '', repoState: this.repoState, ...extra },
      });
    const blocked = () =>
      error(409, 'CONFLICT', 'Repository đang dở dang.', {
        errorCode: 'OPERATION_IN_PROGRESS',
        repoState: this.repoState,
      });
    const stopped = () =>
      error(409, 'CONFLICT', 'Dừng vì xung đột.', {
        errorCode: 'CONFLICTS',
        repoState: this.repoState,
        conflicts: this.conflicts.map(({ path: file, code, kind }) => ({ path: file, code, kind })),
      });
    const busy = this.repoState.state !== 'idle';

    // --- Reads -------------------------------------------------------------------------------
    if (method === 'GET' && rest === 'state') {
      if (this.stateFailures > 0) {
        this.stateFailures -= 1;
        return error(500, 'INTERNAL_ERROR', 'Không đọc được trạng thái.');
      }
      return json(200, { data: this.repoState });
    }
    if (method === 'GET' && rest === 'branches') {
      return json(200, {
        data: {
          current: 'main',
          detached: false,
          branches: [
            {
              name: 'main',
              fullName: 'refs/heads/main',
              kind: 'local',
              current: true,
              sha: hex('a3c0de1'),
              upstream: null,
              ahead: 0,
              behind: 0,
              gone: false,
              subject: 'Merge',
            },
            {
              name: 'feature',
              fullName: 'refs/heads/feature',
              kind: 'local',
              current: false,
              sha: hex('b2f00d2'),
              upstream: null,
              ahead: 0,
              behind: 0,
              gone: false,
              subject: 'feat',
            },
            {
              name: 'origin/main',
              fullName: 'refs/remotes/origin/main',
              kind: 'remote',
              current: false,
              sha: hex('a2c0de2'),
              upstream: null,
              ahead: 0,
              behind: 0,
              gone: false,
              subject: 'fix',
            },
          ],
        },
      });
    }
    if (method === 'GET' && rest === 'graph') {
      if (this.graphLatencyMs > 0)
        await new Promise((resolve) => setTimeout(resolve, this.graphLatencyMs));
      if (this.graphFailures > 0) {
        this.graphFailures -= 1;
        return error(500, 'INTERNAL_ERROR', 'Không đọc được đồ thị.');
      }
      const limit = Number(query.get('limit') ?? 200);
      const cursor = query.get('cursor');
      const offset = cursor ? Number(cursor.replace('o:', '')) : Number(query.get('offset') ?? 0);
      const page = this.commits.slice(offset, offset + limit);
      const end = offset + page.length;
      const lanes = page.reduce(
        (max, commit) =>
          Math.max(
            max,
            commit.lane + 1,
            ...commit.parentLanes.map((l) => l + 1),
            ...commit.passLanes.map((l) => l + 1),
          ),
        0,
      );
      return json(200, {
        data: {
          commits: page.map((commit) => ({
            sha: commit.sha,
            shortSha: commit.sha.slice(0, 7),
            parents: commit.parents,
            authorName: commit.author,
            authorEmail: 'dev@example.com',
            authoredAt: '2026-01-05T10:00:00Z',
            committedAt: '2026-01-05T10:00:00Z',
            subject: commit.subject,
            refs: commit.refs,
            lane: commit.lane,
            parentLanes: commit.parentLanes,
            passLanes: commit.passLanes,
            mergeLanes: commit.mergeLanes,
          })),
          hasMore: end < this.commits.length,
          nextCursor: end < this.commits.length ? `o:${end}` : null,
          limit,
          offset,
          laneCount: lanes,
          head: this.commits[0]?.sha ?? null,
          branch: 'main',
          stale: this.staleGraph && offset > 0,
        },
      });
    }
    const detail = rest.match(/^commits\/([^/]+)$/);
    if (method === 'GET' && detail) {
      const target = this.commits.find((commit) => commit.sha.startsWith(detail[1] as string));
      if (!target)
        return error(404, 'NOT_FOUND', 'Không có commit.', { errorCode: 'REF_NOT_FOUND' });
      const truncated = this.truncatedSha !== null && target.sha === this.truncatedSha;
      return json(200, {
        data: {
          sha: target.sha,
          shortSha: target.sha.slice(0, 7),
          parents: target.parents,
          authorName: target.author,
          authorEmail: 'dev@example.com',
          authoredAt: '2026-01-05T10:00:00Z',
          committerName: target.author,
          committerEmail: 'dev@example.com',
          committedAt: '2026-01-05T10:00:00Z',
          subject: target.subject,
          body: `Nội dung mô tả của commit ${target.sha.slice(0, 7)}.`,
          refs: target.refs,
          files: FILES,
          stats: STATS,
          patch: PATCH,
          truncated,
          path: null,
        },
      });
    }
    if (method === 'GET' && rest === 'compare') {
      const base = query.get('base') ?? '';
      const head = query.get('head') ?? '';
      const range = base === 'main' && head === 'HEAD';
      const commits = range
        ? this.topic.map((entry) => this.summary(entry))
        : this.commits
            .slice(0, 2)
            .map((entry) =>
              this.summary({ sha: entry.sha, subject: entry.subject, parents: entry.parents }),
            );
      return json(200, {
        data: {
          base,
          head,
          baseSha: hex('a1c0de1'),
          headSha: hex('a3c0de1'),
          mergeBase: hex('a1c0de1'),
          ahead: commits.length,
          behind: range ? 0 : 1,
          commits,
          files: FILES,
          stats: STATS,
          patch: PATCH,
          truncated: false,
          path: null,
          threeDot: query.get('threeDot') === 'true',
        },
      });
    }
    if (method === 'GET' && rest === 'reflog') {
      const limit = Number(query.get('limit') ?? 100);
      const entries = this.reflog.slice(0, limit).map((entry, index) => ({
        index,
        selector: `HEAD@{${index}}`,
        sha: entry.sha,
        shortSha: entry.sha.slice(0, 7),
        action: entry.action,
        message: entry.message,
        at: '2026-01-05T10:00:00Z',
      }));
      return json(200, {
        data: { ref: query.get('ref') ?? 'HEAD', entries, hasMore: this.reflog.length > limit },
      });
    }
    if (method === 'GET' && rest === 'stash') {
      return json(200, {
        data: this.stashes.map((stash, index) => ({
          index,
          selector: `stash@{${index}}`,
          sha: stash.sha,
          message: stash.message,
          branch: stash.branch,
          createdAt: '2026-01-05T10:00:00Z',
        })),
      });
    }
    const stashDetail = rest.match(/^stash\/(\d+)$/);
    if (method === 'GET' && stashDetail) {
      const index = Number(stashDetail[1]);
      const stash = this.stashes[index];
      if (!stash)
        return error(404, 'NOT_FOUND', 'Không có stash.', { errorCode: 'STASH_NOT_FOUND' });
      return json(200, {
        data: {
          entry: {
            index,
            selector: `stash@{${index}}`,
            sha: stash.sha,
            message: stash.message,
            branch: stash.branch,
            createdAt: '2026-01-05T10:00:00Z',
          },
          files: FILES.slice(0, 2),
          stats: { files: 2, additions: 4, deletions: 1 },
          patch: PATCH,
          truncated: false,
          untracked: stash.untracked,
        },
      });
    }
    if (method === 'GET' && rest === 'conflicts') {
      return json(200, {
        data: { repoState: this.repoState, count: this.conflicts.length, files: this.conflicts },
      });
    }

    // --- Safe writes ---------------------------------------------------------------------------
    if (method === 'POST' && rest === 'continue') {
      if (!busy)
        return error(409, 'CONFLICT', 'Không có gì để tiếp tục.', {
          errorCode: 'NOTHING_TO_CONTINUE',
          repoState: this.repoState,
        });
      if (this.conflicts.length > 0) return stopped();
      const label = this.repoState.state;
      this.prepend(
        label === 'merging'
          ? 'Merge hoàn tất sau khi giải quyết xung đột'
          : 'Áp dụng xong sau xung đột',
      );
      this.settle();
      this.pushReflog(label, `${label} (finish)`);
      return result('operationContinue', 'Continue.');
    }
    if (method === 'POST' && rest === 'skip') {
      if (!busy)
        return error(409, 'CONFLICT', 'Không có gì để bỏ qua.', {
          errorCode: 'NOTHING_TO_CONTINUE',
          repoState: this.repoState,
        });
      this.settle();
      return result('operationSkip', 'Skip.');
    }
    if (method === 'POST' && rest === 'abort') {
      if (!busy)
        return error(409, 'CONFLICT', 'Không có gì để hủy.', {
          errorCode: 'NOTHING_TO_CONTINUE',
          repoState: this.repoState,
        });
      this.settle();
      return result('operationAbort', 'Aborted.');
    }
    if (method === 'POST' && rest === 'resolve') {
      const file = this.conflicts.find((item) => item.path === body.path);
      if (!file)
        return error(404, 'NOT_FOUND', 'Không có xung đột ở file này.', {
          errorCode: 'CONFLICT_NOT_FOUND',
        });
      const resolution = String(body.resolution);
      const content = typeof body.content === 'string' ? body.content : '';
      if (resolution === 'manual' && body.markResolved !== false) {
        const markers = content.split('\n').filter((line) => /^(<{7}|={7}|>{7})/.test(line));
        if (markers.length > 0) {
          return error(422, 'VALIDATION_FAILED', 'Còn marker.', {
            errorCode: 'CONFLICT_MARKERS_REMAIN',
            lines: markers.length,
          });
        }
      }
      if (resolution === 'manual' && body.markResolved === false) {
        file.merged.content = content;
        file.merged.hasMarkers = /^<{7}/m.test(content);
        return result(
          'resolveConflict',
          `Saved ${file.path}; ${this.conflicts.length} conflicted file(s) left.`,
        );
      }
      this.conflicts = this.conflicts.filter((item) => item.path !== file.path);
      this.repoState = {
        ...this.repoState,
        conflicted: this.conflicts.length > 0,
        canContinue: this.conflicts.length === 0,
      };
      this.version += 1;
      return result(
        'resolveConflict',
        `Resolved ${file.path}; ${this.conflicts.length} conflicted file(s) left.`,
      );
    }

    if (
      method === 'POST' &&
      busy &&
      /^(merge|cherry-pick|revert|rebase|rebase\/interactive|stash.*|reset)$/.test(rest)
    ) {
      return blocked();
    }
    if (method === 'POST' && rest === 'merge') {
      if (body.ref === this.conflictRef) {
        this.startMerge();
        return stopped();
      }
      if (body.strategy === 'ff-only') {
        return error(409, 'CONFLICT', 'Không thể fast-forward.', {
          errorCode: 'OPERATION_FAILED',
          stderr: 'fatal: Not possible to fast-forward, aborting.',
        });
      }
      this.prepend(`Merge ${String(body.ref)} vào main`);
      return result('merge', `Merge of ${String(body.ref)}.`);
    }
    if (method === 'POST' && rest === 'cherry-pick') {
      const shas = (body.shas ?? []) as string[];
      if (shas.includes(this.conflictRef)) {
        this.repoState = idleState({
          state: 'cherry-picking',
          conflicted: true,
          canSkip: true,
          canAbort: true,
          step: 1,
          total: shas.length,
        });
        this.conflicts = [conflictFile('src/total.ts')];
        return stopped();
      }
      this.prepend(`Cherry-pick ${shas.map((s) => s.slice(0, 7)).join(', ')}`);
      return result('cherryPick', `Cherry-pick of ${shas.length} commits.`);
    }
    if (method === 'POST' && rest === 'revert') {
      this.prepend(`Revert ${String(body.sha).slice(0, 7)}`);
      return result('revert', `Revert of ${String(body.sha).slice(0, 7)}.`);
    }
    if (method === 'POST' && rest === 'stash') {
      if (!this.hasChanges)
        return error(409, 'CONFLICT', 'Không có gì để cất.', { errorCode: 'NOTHING_TO_STASH' });
      this.stashes.unshift({
        sha: hex(`f${(this.stashes.length + 1).toString(16).padStart(6, '0')}`),
        message: typeof body.message === 'string' && body.message ? body.message : 'WIP on main',
        branch: 'main',
        untracked: body.includeUntracked ? ['notes.txt'] : [],
      });
      this.version += 1;
      return result('stashPush', 'Stashed local changes.');
    }
    const stashOp = rest.match(/^stash\/(apply|pop|branch)$/);
    if (method === 'POST' && stashOp) {
      const index = Number(body.index);
      const stash = this.stashes[index];
      if (!stash)
        return error(404, 'NOT_FOUND', 'Không có stash.', { errorCode: 'STASH_NOT_FOUND' });
      if (stashOp[1] !== 'apply') this.stashes.splice(index, 1);
      this.version += 1;
      return result(
        `stash${(stashOp[1] as string).replace(/^./, (c) => c.toUpperCase())}`,
        stashOp[1] === 'branch'
          ? `Branch ${String(body.name)} created from stash@{${index}}.`
          : `${stashOp[1] === 'apply' ? 'Apply' : 'Pop'} of stash@{${index}}.`,
      );
    }
    if (method === 'POST' && rest === 'commit') {
      this.prepend(String(body.message ?? 'commit'));
      return result('commit', 'Created a commit.');
    }

    // --- Describe / execute --------------------------------------------------------------------
    if (method === 'POST' && rest === 'operations/describe') {
      if (body.operation === 'rebaseInteractive' && this.todoProblems) {
        return error(422, 'VALIDATION_FAILED', 'Todo không hợp lệ.', {
          errorCode: 'REBASE_TODO_INVALID',
          problems: this.todoProblems,
        });
      }
      return json(200, { data: this.describeOp(body) });
    }
    if (method === 'POST' && rest === 'operations/execute') {
      const input = { ...body };
      const confirmation = input.confirmation as { token: string } | undefined;
      delete input.confirmation;
      const operation = String(input.operation);
      if (busy && operation !== 'tagCreate') return blocked();
      if (DESTRUCTIVE.has(operation)) {
        const record = confirmation ? this.tokens.get(confirmation.token) : undefined;
        let reason: string | null = null;
        if (!confirmation) reason = 'missing';
        else if (!record || record.key !== JSON.stringify(input)) reason = 'invalid';
        else if (record.used) reason = 'used';
        else if (this.expireNextToken || record.version !== this.version) reason = 'stale';
        if (reason) {
          this.expireNextToken = false;
          if (record) record.used = true;
          return error(412, 'CONFIRMATION_REQUIRED', 'Cần xác nhận.', {
            errorCode: 'CONFIRMATION_REQUIRED',
            reason,
            description: this.describeOp(input),
          });
        }
        (record as TokenRecord).used = true;
      }
      switch (operation) {
        case 'rebaseInteractive': {
          if (this.rebaseConflicts) {
            this.startRebase();
            return stopped();
          }
          this.applyTodo((input.todo ?? []) as TodoItem[]);
          this.pushReflog('rebase (finish)', 'rebase -i (finish): returning to refs/heads/topic');
          this.version += 1;
          return result(operation, 'Interactive rebase.');
        }
        case 'rebase':
          if (input.onto === this.conflictRef) {
            this.startRebase(1, 3);
            return stopped();
          }
          this.pushReflog('rebase (finish)', 'rebase (finish)');
          this.version += 1;
          return result(operation, `Rebased onto ${String(input.onto)}.`);
        case 'resetSoft':
        case 'resetMixed':
        case 'resetHard': {
          const index = this.commits.findIndex(
            (commit) => commit.sha === input.ref || commit.sha.startsWith(String(input.ref)),
          );
          if (index > 0) this.commits = this.commits.slice(index);
          this.pushReflog(
            'reset',
            `reset: moving to ${String(input.ref).slice(0, 7)}`,
            String(input.ref),
          );
          this.version += 1;
          return result(
            operation,
            operation === 'resetHard'
              ? `Reset to ${String(input.ref).slice(0, 7)}.`
              : `Reset (${operation === 'resetSoft' ? 'soft' : 'mixed'}) to ${String(input.ref).slice(0, 7)}.`,
          );
        }
        case 'stashDrop':
          this.stashes.splice(Number(input.index), 1);
          this.version += 1;
          return result(operation, `Dropped stash@{${String(input.index)}}.`);
        case 'amend': {
          const top = this.commits[0];
          if (top && typeof input.message === 'string' && input.message)
            top.subject = input.message;
          this.version += 1;
          return result(operation, 'Amended the last commit.');
        }
        case 'checkout':
          this.version += 1;
          return result(operation, `Switched to ${String(input.ref)}.`);
        case 'createBranch':
          this.version += 1;
          return result(operation, `Created branch ${String(input.name)}.`);
        case 'tagCreate':
          this.version += 1;
          return result(operation, `Created tag ${String(input.name)}.`);
        default:
          return result(operation, `Done ${operation}.`);
      }
    }
    return error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }
}

export function advancedUrl(extra = '') {
  return `/_git-advanced?repo=${REPO_ID}${extra}`;
}
