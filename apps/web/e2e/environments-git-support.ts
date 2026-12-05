import type { Route } from '@playwright/test';
import { MockApi, type MockProject } from './support';

// ---------------------------------------------------------------------------
// Mocked Environments + Git API (docs/16-environments-git-contract.md). It mirrors the rules the
// UI depends on: 412 without `confirm`, secrets never in ordinary responses, cycle 409, required
// variables refusing a run (422), destructive Git operations needing a single-use token that goes
// stale when the repository changes or expires.
// ---------------------------------------------------------------------------

export type EnvVarFixture = {
  key: string;
  /** Plaintext as stored; ordinary responses never carry it for a secret. */
  value: string | null;
  secret: boolean;
  required: boolean;
};

export type EnvProfileFixture = {
  id: string;
  name: string;
  kind: string;
  parentId: string | null;
  description: string;
  envFiles: string[];
  variables: EnvVarFixture[];
};

export const SECRET_PLAINTEXT = 'hunter2-never-in-dom';

export const envFixtures = {
  base: {
    id: 'env-base',
    name: 'base',
    kind: 'dev',
    parentId: null,
    description: 'Biến chung',
    envFiles: [],
    variables: [
      { key: 'NODE_ENV', value: 'development', secret: false, required: false },
      { key: 'LOG_LEVEL', value: 'info', secret: false, required: false },
    ],
  } satisfies EnvProfileFixture,
  staging: {
    id: 'env-staging',
    name: 'staging',
    kind: 'staging',
    parentId: 'env-base',
    description: '',
    envFiles: ['.env.staging'],
    variables: [
      { key: 'LOG_LEVEL', value: 'debug', secret: false, required: false },
      { key: 'DB_PASSWORD', value: SECRET_PLAINTEXT, secret: true, required: true },
      { key: 'API_KEY', value: null, secret: true, required: true },
    ],
  } satisfies EnvProfileFixture,
  empty: {
    id: 'env-empty',
    name: 'ci',
    kind: 'ci',
    parentId: null,
    description: '',
    envFiles: [],
    variables: [],
  } satisfies EnvProfileFixture,
};

export type GitFile = { path: string; kind: 'added' | 'modified' | 'deleted' | 'renamed' };

export type GitFixture = {
  branch: { name: string | null; upstream: string | null; ahead: number; behind: number };
  staged: GitFile[];
  unstaged: GitFile[];
  untracked: string[];
  conflicts: Array<{ path: string; code: string }>;
  commits: Array<{ sha: string; subject: string; author: string; refs: string[] }>;
  branches: string[];
  remotes: Array<{ name: string; url: string }>;
  /** Branches the remotes know (`origin/main`): what fetch and pull may name. */
  remoteBranches: string[];
  tags: Array<{ name: string; annotated: boolean; subject: string }>;
  patches: Record<string, string>;
  /** Content of untracked files by path (the diff of an untracked file shows it whole). */
  contents: Record<string, string>;
  version: number;
};

/** What the server answers for an untracked file: the whole content as a new file. */
export function newFilePatch(path: string, content: string): string {
  const lines = content === '' ? [] : content.split('\n');
  const endsWithNewline = content.endsWith('\n');
  if (endsWithNewline) lines.pop();
  const head = [`diff --git a/${path} b/${path}`, 'new file mode 100644'];
  if (content.includes('\0')) {
    return `${[...head, `Binary files /dev/null and b/${path} differ`].join('\n')}\n`;
  }
  if (lines.length === 0) return `${head.join('\n')}\n`;
  return `${[
    ...head,
    '--- /dev/null',
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
    ...(endsWithNewline ? [] : ['\\ No newline at end of file']),
  ].join('\n')}\n`;
}

export function patchFor(path: string, removed: string[], added: string[], context = 2): string {
  const lines = [
    `diff --git a/${path} b/${path}`,
    'index 1111111..2222222 100644',
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${context + removed.length} +1,${context + added.length} @@ function demo()`,
    ...Array.from({ length: context }, (_, index) => ` context ${index + 1}`),
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ];
  return `${lines.join('\n')}\n`;
}

export function makeGitFixture(): GitFixture {
  const commits = Array.from({ length: 120 }, (_, index) => ({
    sha: `${(1000 + index).toString(16).padStart(40, '0')}`,
    subject: `Commit số ${120 - index}`,
    author: 'Dev One',
    refs: index === 0 ? ['HEAD -> main', 'origin/main'] : [],
  }));
  return {
    branch: { name: 'main', upstream: 'origin/main', ahead: 1, behind: 0 },
    staged: [{ path: 'README.md', kind: 'modified' }],
    unstaged: [
      { path: 'src/app.ts', kind: 'modified' },
      { path: 'src/old.ts', kind: 'deleted' },
    ],
    untracked: ['notes.txt'],
    conflicts: [],
    commits,
    branches: ['main', 'feature/login'],
    remotes: [{ name: 'origin', url: 'https://ghp_secrettoken:x@github.com/acme/alpha.git' }],
    remoteBranches: ['origin/main', 'origin/develop'],
    tags: [
      { name: 'v1.0.0', annotated: true, subject: 'Phát hành 1.0.0' },
      { name: 'v0.9.0', annotated: false, subject: '' },
    ],
    patches: {
      's:README.md': patchFor('README.md', ['# Old title'], ['# New title']),
      'u:src/app.ts': patchFor('src/app.ts', ['const a = 1;'], ['const a = 2;', 'const b = 3;']),
      'u:src/old.ts': patchFor('src/old.ts', ['export {};'], []),
    },
    contents: { 'notes.txt': '# Ghi chú\nviệc cần làm\n' },
    version: 1,
  };
}

/** `HEAD -> main`, `origin/main`, `tag: v1` of the fixture → the graph's ref objects. */
function graphRefs(refs: string[]) {
  const result: Array<{ name: string; fullName: string; kind: string; current: boolean }> = [];
  for (const ref of refs) {
    let name = ref;
    let current = false;
    if (name.startsWith('HEAD -> ')) {
      result.push({ name: 'HEAD', fullName: 'HEAD', kind: 'head', current: false });
      name = name.slice('HEAD -> '.length);
      current = true;
    }
    if (name.startsWith('tag: ')) {
      result.push({
        name: name.slice(5),
        fullName: `refs/tags/${name.slice(5)}`,
        kind: 'tag',
        current,
      });
    } else if (name.includes('/')) {
      result.push({ name, fullName: `refs/remotes/${name}`, kind: 'remote', current });
    } else {
      result.push({ name, fullName: `refs/heads/${name}`, kind: 'branch', current });
    }
  }
  return result;
}

const DESTRUCTIVE = new Set([
  'checkoutForce',
  'discardChanges',
  'resetHard',
  'cleanUntracked',
  'forcePush',
  'deleteBranchForce',
  'amend',
  'rebase',
  'remoteRemove',
  'pullRebase',
]);

/** `pull` with `mode: 'rebase'` is reported (and confirmed) as its own destructive operation. */
function effectiveOperation(request: { operation: string; mode?: string }): string {
  return request.operation === 'pull' && request.mode === 'rebase'
    ? 'pullRebase'
    : request.operation;
}

type Described = {
  operation: string;
  destructive: boolean;
  summary: string;
  affectedFiles: string[];
  consequences: string[];
  confirmationToken: string | null;
  expiresAt: string | null;
};

type TokenRecord = { key: string; version: number; used: boolean };

export class EnvGitApi extends MockApi {
  // --- Environments ---------------------------------------------------------------------
  profiles: EnvProfileFixture[] = [];
  actionProfiles = new Map<string, string | null>();
  audit: Array<{
    id: string;
    profileId: string;
    key: string;
    action: 'reveal' | 'export';
    actor: string;
    occurredAt: number;
  }> = [];
  history: Array<{
    id: string;
    profileId: string;
    reason: string;
    changedAt: number;
    snapshot: unknown;
  }> = [];
  envLatencyMs = 0;
  profileListFailures = 0;
  /** Next PATCH of a profile answers the server-side cycle error (a stale client list). */
  nextPatchCycle = false;
  private idCounter = 0;

  // --- Git ------------------------------------------------------------------------------
  repos = new Map<string, GitFixture>();
  gitLatencyMs = 0;
  statusFailures = 0;
  /** The next execute of a valid token answers `expired`. */
  expireNextToken = false;
  /** Pull answers a dirty working tree. */
  pullDirty = false;
  diffTruncated = new Set<string>();
  /** The next network operation (fetch, pull, push, tag push) fails the way a remote would. */
  networkFailure: 'AUTH_FAILED' | 'REMOTE_UNREACHABLE' | null = null;
  /** The next push is rejected as a non-fast-forward. */
  pushRejected = false;
  /** What `GET .../state` answers per repository (default: idle). */
  repoStates = new Map<string, unknown>();
  private tokens = new Map<string, TokenRecord>();
  private tokenCounter = 0;

  constructor(projects: MockProject[]) {
    super(projects);
  }

  seedProfiles(...profiles: EnvProfileFixture[]) {
    this.profiles = structuredClone(profiles);
  }

  seedRepo(projectId: string, repo: GitFixture = makeGitFixture()) {
    this.repos.set(projectId, structuredClone(repo));
  }

  /** Simulates someone else changing the repository behind the UI's back. */
  touchRepo(projectId: string) {
    const repo = this.repos.get(projectId);
    if (repo) repo.version += 1;
  }

  repo(projectId: string): GitFixture {
    const repo = this.repos.get(projectId);
    if (!repo) throw new Error(`No repo for ${projectId}`);
    return repo;
  }

  // --- helpers --------------------------------------------------------------------------

  private profile(id: string) {
    return this.profiles.find((item) => item.id === id);
  }

  private chain(profile: EnvProfileFixture): string[] {
    const ids: string[] = [];
    const seen = new Set<string>();
    let current: EnvProfileFixture | undefined = profile;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      ids.unshift(current.id);
      current = current.parentId ? this.profile(current.parentId) : undefined;
    }
    return ids;
  }

  private profileDto(profile: EnvProfileFixture) {
    return {
      id: profile.id,
      name: profile.name,
      kind: profile.kind,
      parentId: profile.parentId,
      scope: 'global',
      scopeId: null,
      description: profile.description,
      envFiles: profile.envFiles,
      createdAt: 1,
      updatedAt: 1,
    };
  }

  private variableDto(variable: EnvVarFixture) {
    return {
      key: variable.key,
      value: variable.secret ? null : variable.value,
      secret: variable.secret,
      required: variable.required,
      hasValue: variable.value !== null,
      updatedAt: 1,
    };
  }

  private snapshot(profile: EnvProfileFixture) {
    return {
      variables: profile.variables.map((variable) => ({
        key: variable.key,
        value: variable.secret ? null : variable.value,
        secret: variable.secret,
        required: variable.required,
      })),
    };
  }

  private record(profile: EnvProfileFixture, reason: string) {
    this.idCounter += 1;
    this.history.unshift({
      id: `h-${this.idCounter}`,
      profileId: profile.id,
      reason,
      changedAt: 1_700_000_000_000 + this.idCounter,
      snapshot: this.snapshot(profile),
    });
  }

  /** Merged variables for an action: host < project < profile chain < action. */
  private preview(actionId: string) {
    const found = this.findAction(actionId);
    const profileId = this.actionProfiles.get(actionId) ?? null;
    const merged = new Map<
      string,
      { value: string | null; secret: boolean; required: boolean; layer: string; label: string }
    >();
    merged.set('PATH', {
      value: '/usr/bin',
      secret: false,
      required: false,
      layer: 'host',
      label: 'tiến trình portal',
    });
    if (found) {
      merged.set('PROJECT_NAME', {
        value: found.project.name,
        secret: false,
        required: false,
        layer: 'project',
        label: found.project.name,
      });
    }
    const profile = profileId ? this.profile(profileId) : undefined;
    if (profile) {
      for (const id of this.chain(profile)) {
        const item = this.profile(id) as EnvProfileFixture;
        for (const variable of item.variables) {
          const previous = merged.get(variable.key);
          merged.set(variable.key, {
            value: variable.value ?? previous?.value ?? null,
            secret: variable.secret,
            required: variable.required || (previous?.required ?? false),
            layer: 'profile',
            label: item.name,
          });
        }
      }
    }
    const variables = [...merged.entries()]
      .filter(([, entry]) => entry.value !== null)
      .map(([key, entry]) => ({
        key,
        value: entry.secret ? '****' : (entry.value as string),
        secret: entry.secret,
        required: entry.required,
        source: { layer: entry.layer, label: entry.label },
      }));
    const missingRequired = [...merged.entries()]
      .filter(([, entry]) => entry.required && entry.value === null)
      .map(([key]) => key);
    return { variables, missingRequired, warnings: [] as string[] };
  }

  // --- Environments handler ------------------------------------------------------------

  private async handleEnv(
    route: Route,
    method: string,
    path: string,
    body: unknown,
    query: URLSearchParams,
  ) {
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const error = (status: number, code: string, message: string, details?: unknown) =>
      json(status, { error: { code, message, details, requestId: 'req-mock' } });
    if (this.envLatencyMs > 0)
      await new Promise((resolve) => setTimeout(resolve, this.envLatencyMs));

    if (method === 'GET' && path === '/env-profiles') {
      if (this.profileListFailures > 0) {
        this.profileListFailures -= 1;
        return error(500, 'INTERNAL_ERROR', 'Không đọc được danh sách profile.');
      }
      return json(200, { data: this.profiles.map((item) => this.profileDto(item)) });
    }
    if (method === 'POST' && path === '/env-profiles') {
      const input = body as {
        name: string;
        kind?: string;
        parentId?: string | null;
        description?: string;
        envFiles?: string[];
      };
      if (this.profiles.some((item) => item.name === input.name)) {
        return error(409, 'CONFLICT', 'Profile name already exists.', {
          errorCode: 'ENV_PROFILE_NAME_CONFLICT',
        });
      }
      this.idCounter += 1;
      const created: EnvProfileFixture = {
        id: `env-new-${this.idCounter}`,
        name: input.name,
        kind: input.kind ?? 'custom',
        parentId: input.parentId ?? null,
        description: input.description ?? '',
        envFiles: input.envFiles ?? [],
        variables: [],
      };
      this.profiles.push(created);
      this.record(created, 'create');
      return json(201, { data: this.profileDto(created) });
    }
    if (method === 'GET' && path === '/env-profiles/secret-audit') {
      const profileId = query.get('profileId');
      return json(200, {
        data: this.audit.filter((item) => !profileId || item.profileId === profileId),
      });
    }
    if (method === 'POST' && path === '/env-profiles/import') {
      const input = body as {
        data: {
          name: string;
          kind: string;
          description: string;
          envFiles: string[];
          parentName: string | null;
          variables: EnvVarFixture[];
        };
        onConflict?: 'fail' | 'rename';
      };
      let name = input.data.name;
      if (this.profiles.some((item) => item.name === name)) {
        if (input.onConflict !== 'rename') {
          return error(409, 'CONFLICT', 'Profile name already exists.', {
            errorCode: 'ENV_PROFILE_NAME_CONFLICT',
          });
        }
        name = `${name} (2)`;
      }
      this.idCounter += 1;
      const created: EnvProfileFixture = {
        id: `env-imported-${this.idCounter}`,
        name,
        kind: input.data.kind,
        parentId: this.profiles.find((item) => item.name === input.data.parentName)?.id ?? null,
        description: input.data.description,
        envFiles: input.data.envFiles,
        variables: input.data.variables.map((variable) => ({ ...variable })),
      };
      this.profiles.push(created);
      this.record(created, 'import');
      return json(201, { data: this.profileDto(created) });
    }

    const profileMatch = path.match(/^\/env-profiles\/([^/]+)(?:\/(.*))?$/);
    if (profileMatch) {
      const profile = this.profile(profileMatch[1] as string);
      if (!profile) {
        return error(404, 'NOT_FOUND', 'Profile not found.', {
          errorCode: 'ENV_PROFILE_NOT_FOUND',
        });
      }
      const rest = profileMatch[2];
      if (!rest) {
        if (method === 'GET') {
          return json(200, {
            data: {
              ...this.profileDto(profile),
              variables: profile.variables.map((variable) => this.variableDto(variable)),
              chain: this.chain(profile),
            },
          });
        }
        if (method === 'PATCH') {
          const patch = body as Partial<EnvProfileFixture>;
          const cycle = this.nextPatchCycle;
          this.nextPatchCycle = false;
          if (
            cycle ||
            (patch.parentId &&
              this.chain(this.profile(patch.parentId) ?? profile).includes(profile.id))
          ) {
            return error(409, 'CONFLICT', 'Inheritance cycle.', {
              errorCode: 'ENV_INHERITANCE_CYCLE',
              cycle: [profile.id, patch.parentId ?? profile.id, profile.id],
            });
          }
          Object.assign(profile, patch);
          this.record(profile, 'update');
          return json(200, { data: this.profileDto(profile) });
        }
        if (method === 'DELETE') {
          this.profiles = this.profiles.filter((item) => item.id !== profile.id);
          return route.fulfill({ status: 204 });
        }
      }
      if (rest === 'variables' && method === 'PUT') {
        const input = body as {
          variables: Array<{
            key: string;
            value?: string | null;
            secret?: boolean;
            required?: boolean;
          }>;
        };
        // Like the server: a stored secret cannot become a plain variable without a new value.
        const downgrade = input.variables.find(
          (item) =>
            item.value === undefined &&
            item.secret === false &&
            profile.variables.some((variable) => variable.key === item.key && variable.secret),
        );
        if (downgrade) {
          return error(400, 'VALIDATION_FAILED', 'A new value is required.', {
            errorCode: 'ENV_INVALID',
          });
        }
        profile.variables = input.variables.map((item) => {
          const existing = profile.variables.find((variable) => variable.key === item.key);
          return {
            key: item.key,
            value: item.value === undefined ? (existing?.value ?? null) : item.value,
            secret: item.secret ?? existing?.secret ?? false,
            required: item.required ?? existing?.required ?? false,
          };
        });
        this.record(profile, 'variables');
        return json(200, { data: profile.variables.map((variable) => this.variableDto(variable)) });
      }
      if (rest === 'history' && method === 'GET') {
        return json(200, { data: this.history.filter((item) => item.profileId === profile.id) });
      }
      const reveal = rest?.match(/^secrets\/([^/]+)\/reveal$/);
      if (reveal && method === 'POST') {
        if ((body as { confirm?: boolean } | null)?.confirm !== true) {
          return error(412, 'CONFIRMATION_REQUIRED', 'Confirmation required.', {
            errorCode: 'CONFIRMATION_REQUIRED',
            requires: 'confirm',
          });
        }
        const variable = profile.variables.find(
          (item) => item.key === decodeURIComponent(reveal[1] as string),
        );
        if (!variable || !variable.secret) {
          return error(404, 'NOT_FOUND', 'Variable not found.', {
            errorCode: 'ENV_VARIABLE_NOT_FOUND',
          });
        }
        this.audit.unshift({
          id: `audit-${this.audit.length + 1}`,
          profileId: profile.id,
          key: variable.key,
          action: 'reveal',
          actor: 'local-user',
          occurredAt: 1_700_000_100_000 + this.audit.length,
        });
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'cache-control': 'no-store', pragma: 'no-cache' },
          body: JSON.stringify({ data: { key: variable.key, value: variable.value ?? '' } }),
        });
      }
      if (rest === 'export' && method === 'GET') {
        const includeSecrets = query.get('includeSecrets') === 'true';
        if (includeSecrets && query.get('confirm') !== 'true') {
          return error(412, 'CONFIRMATION_REQUIRED', 'Confirmation required.', {
            errorCode: 'CONFIRMATION_REQUIRED',
            requires: 'confirm',
          });
        }
        if (includeSecrets) {
          for (const variable of profile.variables.filter((item) => item.secret)) {
            this.audit.unshift({
              id: `audit-${this.audit.length + 1}`,
              profileId: profile.id,
              key: variable.key,
              action: 'export',
              actor: 'local-user',
              occurredAt: 1_700_000_200_000 + this.audit.length,
            });
          }
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'cache-control': 'no-store' },
          body: JSON.stringify({
            data: {
              format: 'dwp-env-profile',
              version: 1,
              name: profile.name,
              kind: profile.kind,
              description: profile.description,
              envFiles: profile.envFiles,
              parentName: this.profile(profile.parentId ?? '')?.name ?? null,
              includesSecrets: includeSecrets,
              variables: profile.variables.map((variable) => ({
                key: variable.key,
                value: variable.secret && !includeSecrets ? null : variable.value,
                secret: variable.secret,
                required: variable.required,
              })),
            },
          }),
        });
      }
    }

    const actionProfile = path.match(/^\/actions\/([^/]+)\/env-profile$/);
    if (actionProfile) {
      const actionId = actionProfile[1] as string;
      if (method === 'GET') {
        return json(200, {
          data: { actionId, profileId: this.actionProfiles.get(actionId) ?? null },
        });
      }
      if (method === 'PUT') {
        const profileId = (body as { profileId: string | null }).profileId;
        this.actionProfiles.set(actionId, profileId);
        return json(200, { data: { actionId, profileId } });
      }
    }
    const actionPreview = path.match(/^\/actions\/([^/]+)\/env-preview$/);
    if (actionPreview && (method === 'GET' || method === 'POST')) {
      return json(200, { data: this.preview(actionPreview[1] as string) });
    }
    return error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }

  // --- Git handler ---------------------------------------------------------------------

  private describe(
    repo: GitFixture,
    request: {
      operation: string;
      paths?: string[];
      ref?: string;
      branch?: string;
      onto?: string;
      name?: string;
      remote?: string;
      mode?: string;
    },
  ): Described {
    const operation = effectiveOperation(request);
    const destructive = DESTRUCTIVE.has(operation);
    const files = [...repo.staged.map((f) => f.path), ...repo.unstaged.map((f) => f.path)];
    let summary = `Thực hiện ${request.operation}`;
    let affected: string[] = [];
    let consequences: string[] = [];
    switch (operation) {
      case 'discardChanges':
        affected = request.paths ?? [];
        summary = `Bỏ thay đổi chưa commit của ${affected.length} file`;
        consequences = [
          'Thay đổi chưa commit của các file này bị mất vĩnh viễn và không thể khôi phục.',
        ];
        break;
      case 'cleanUntracked':
        affected = request.paths ?? repo.untracked;
        summary = `Xóa ${affected.length} file chưa theo dõi`;
        consequences = ['Các file bị xóa khỏi ổ đĩa, không đi vào thùng rác.'];
        break;
      case 'resetHard':
        affected = files;
        summary = `Reset cứng về ${request.ref}`;
        consequences = [
          'Mọi thay đổi đã stage và chưa stage bị mất.',
          'HEAD di chuyển về ' + request.ref + '.',
        ];
        break;
      case 'checkoutForce':
        affected = repo.unstaged.map((f) => f.path);
        summary = `Checkout ${request.ref} và bỏ thay đổi`;
        consequences = ['Thay đổi chưa commit của các file này bị ghi đè.'];
        break;
      case 'forcePush':
        summary = request.remote
          ? `Force push ${request.branch} lên ${request.remote}`
          : 'Force push nhánh hiện tại lên origin';
        consequences = [
          `Lịch sử trên ${request.remote ?? 'origin'} bị ghi đè; commit người khác đã push có thể mất.`,
        ];
        break;
      case 'remoteRemove':
        summary = `Xóa remote ${request.name}`;
        consequences = [
          'URL của remote và mọi tracking branch của nó bị xóa khỏi repository này.',
          'Dữ liệu trên máy chủ remote không bị ảnh hưởng.',
        ];
        break;
      case 'pullRebase':
        summary = `Pull ${request.remote}/${request.branch} bằng rebase`;
        consequences = ['Các commit local được viết lại với mã băm mới.'];
        break;
      case 'deleteBranchForce':
        summary = `Xóa nhánh ${request.branch} bất kể đã merge hay chưa`;
        consequences = ['2 commit chỉ có trên nhánh này sẽ không còn nhánh nào trỏ tới.'];
        break;
      case 'amend':
        summary = 'Sửa commit cuối cùng';
        consequences = [
          'Commit cuối được viết lại với mã băm mới; nếu đã push thì cần force push.',
        ];
        break;
      case 'rebase':
        summary = `Rebase nhánh hiện tại lên ${request.onto}`;
        consequences = ['Các commit của nhánh được viết lại với mã băm mới.'];
        break;
      default:
        break;
    }
    let token: string | null = null;
    if (destructive) {
      this.tokenCounter += 1;
      token = `tok-${this.tokenCounter}`;
      this.tokens.set(token, { key: JSON.stringify(request), version: repo.version, used: false });
    }
    return {
      operation,
      destructive,
      summary,
      affectedFiles: affected,
      consequences,
      confirmationToken: token,
      expiresAt: destructive ? new Date(Date.now() + 60_000).toISOString() : null,
    };
  }

  private applyOperation(
    repo: GitFixture,
    request: {
      operation: string;
      paths?: string[];
      ref?: string;
      branch?: string;
      message?: string;
      name?: string;
      remote?: string;
      mode?: string;
    },
  ) {
    repo.version += 1;
    switch (request.operation) {
      case 'discardChanges':
        repo.unstaged = repo.unstaged.filter((file) => !(request.paths ?? []).includes(file.path));
        return 'Đã bỏ thay đổi';
      case 'cleanUntracked':
        repo.untracked = request.paths
          ? repo.untracked.filter((p) => !request.paths?.includes(p))
          : [];
        return 'Đã xóa file chưa theo dõi';
      case 'resetHard':
        repo.staged = [];
        repo.unstaged = [];
        return `Đã reset cứng về ${request.ref}`;
      case 'checkoutForce':
        repo.unstaged = [];
        repo.branch.name = request.ref ?? repo.branch.name;
        return `Đã chuyển sang ${request.ref}`;
      case 'forcePush':
        repo.branch.ahead = 0;
        return `Đã force push ${request.branch ?? ''}`.trim();
      case 'remoteRemove':
        repo.remotes = repo.remotes.filter((remote) => remote.name !== request.name);
        repo.remoteBranches = repo.remoteBranches.filter(
          (name) => !name.startsWith(`${request.name}/`),
        );
        return `Đã xóa remote ${request.name}`;
      case 'pull':
        repo.branch.behind = 0;
        return `Đã pull ${request.remote}/${request.branch} (${request.mode ?? 'ff-only'})`;
      case 'deleteBranchForce':
      case 'deleteBranch':
        repo.branches = repo.branches.filter((name) => name !== request.branch);
        return `Đã xóa nhánh ${request.branch}`;
      case 'amend': {
        const [first] = repo.commits;
        if (first && request.message) first.subject = request.message;
        return 'Đã sửa commit cuối';
      }
      default:
        return `Đã thực hiện ${request.operation}`;
    }
  }

  /** `scope: 'repo'` is `/repos/:id/git/*` (remote and branch are never guessed). */
  protected async handleGit(
    route: Route,
    method: string,
    projectId: string,
    rest: string,
    body: unknown,
    query: URLSearchParams,
    scope: 'project' | 'repo' = 'project',
  ) {
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const error = (status: number, code: string, message: string, details?: unknown) =>
      json(status, { error: { code, message, details, requestId: 'req-mock' } });
    if (this.gitLatencyMs > 0)
      await new Promise((resolve) => setTimeout(resolve, this.gitLatencyMs));

    if (scope === 'project' && !this.projects.some((project) => project.id === projectId)) {
      return error(404, 'NOT_FOUND', 'The project was not found.');
    }
    const repo = this.repos.get(projectId);
    if (!repo) {
      return error(409, 'CONFLICT', 'Not a git repository.', { errorCode: 'NOT_A_REPOSITORY' });
    }
    const result = (operation: string, summary: string, extra: object = {}) =>
      json(200, { data: { operation, summary, output: '', ...extra } });
    const input = (body ?? {}) as Record<string, unknown> & { paths?: string[] };

    if (method === 'GET' && rest === 'status') {
      if (this.statusFailures > 0) {
        this.statusFailures -= 1;
        return error(500, 'INTERNAL_ERROR', 'Không đọc được trạng thái Git.');
      }
      const clean =
        repo.staged.length +
          repo.unstaged.length +
          repo.untracked.length +
          repo.conflicts.length ===
        0;
      return json(200, {
        data: {
          branch: {
            name: repo.branch.name,
            oid: 'abcdef1234567890abcdef1234567890abcdef12',
            upstream: repo.branch.upstream,
            ahead: repo.branch.ahead,
            behind: repo.branch.behind,
            detached: repo.branch.name === null,
          },
          staged: repo.staged,
          unstaged: repo.unstaged,
          untracked: repo.untracked,
          conflicts: repo.conflicts,
          clean,
        },
      });
    }
    if (method === 'GET' && rest === 'history') {
      const limit = Number(query.get('limit') ?? 50);
      const offset = Number(query.get('offset') ?? 0);
      const page = repo.commits.slice(offset, offset + limit);
      return json(200, {
        data: {
          commits: page.map((commit) => ({
            sha: commit.sha,
            shortSha: commit.sha.slice(0, 7),
            authorName: commit.author,
            authorEmail: 'dev@example.com',
            authoredAt: '2024-01-02T03:04:05Z',
            parents: [],
            refs: commit.refs,
            subject: commit.subject,
          })),
          hasMore: offset + limit < repo.commits.length,
          limit,
          offset,
        },
      });
    }
    if (method === 'GET' && rest === 'graph') {
      // A straight line of commits (one lane) built from the fixture's commit list.
      const limit = Number(query.get('limit') ?? 200);
      const cursor = query.get('cursor');
      const offset = cursor ? Number(cursor.replace(/^c/, '')) : Number(query.get('offset') ?? 0);
      const end = Math.min(repo.commits.length, offset + limit);
      const commits = repo.commits.slice(offset, end).map((commit, index) => {
        const next = repo.commits[offset + index + 1];
        return {
          sha: commit.sha,
          shortSha: commit.sha.slice(0, 7),
          parents: next ? [next.sha] : [],
          authorName: commit.author,
          authorEmail: 'dev@example.com',
          authoredAt: '2024-01-02T03:04:05Z',
          committedAt: '2024-01-02T03:04:05Z',
          subject: commit.subject,
          refs: graphRefs(commit.refs),
          lane: 0,
          parentLanes: next ? [0] : [],
          passLanes: [],
          mergeLanes: [],
          ...(query.get('stats') === 'true'
            ? { stats: { files: 1, additions: 2, deletions: 1 } }
            : {}),
        };
      });
      return json(200, {
        data: {
          commits,
          hasMore: end < repo.commits.length,
          nextCursor: end < repo.commits.length ? `c${end}` : null,
          limit,
          offset,
          laneCount: commits.length > 0 ? 1 : 0,
          head: repo.commits[0]?.sha ?? null,
          branch: repo.branch.name,
          stale: false,
        },
      });
    }
    const commitMatch = rest.match(/^commits\/([0-9a-f]+)$/);
    if (method === 'GET' && commitMatch) {
      const commit = repo.commits.find((item) => item.sha === commitMatch[1]);
      if (!commit) return error(404, 'NOT_FOUND', 'Commit not found.');
      const patch = patchFor('src/app.ts', ['const a = 1;'], ['const a = 2;', 'const b = 3;']);
      return json(200, {
        data: {
          sha: commit.sha,
          shortSha: commit.sha.slice(0, 7),
          parents: [],
          authorName: commit.author,
          authorEmail: 'dev@example.com',
          authoredAt: '2024-01-02T03:04:05Z',
          committerName: commit.author,
          committerEmail: 'dev@example.com',
          committedAt: '2024-01-02T03:04:05Z',
          subject: commit.subject,
          body: '',
          refs: graphRefs(commit.refs),
          files: [
            { path: 'src/app.ts', kind: 'modified', additions: 2, deletions: 1, binary: false },
          ],
          stats: { files: 1, additions: 2, deletions: 1 },
          patch,
          truncated: false,
          path: query.get('path'),
        },
      });
    }
    if (method === 'GET' && rest === 'diff') {
      const path = query.get('path') ?? '';
      const staged = query.get('staged') === 'true';
      if (!staged && query.get('untracked') === 'true' && repo.untracked.includes(path)) {
        const content = repo.contents[path] ?? '';
        const patch = newFilePatch(path, content);
        const binary = patch.includes('Binary files');
        const added = patch.split('\n').filter((line) => /^\+[^+]|^\+$/.test(line)).length;
        return json(200, {
          data: {
            files: [
              {
                path,
                kind: 'added',
                additions: binary ? null : added,
                deletions: binary ? null : 0,
                binary,
              },
            ],
            patch,
            truncated: this.diffTruncated.has(path),
            staged: false,
            path,
            untracked: true,
            size: Buffer.byteLength(content),
          },
        });
      }
      const patch = repo.patches[`${staged ? 's' : 'u'}:${path}`] ?? '';
      const binary = patch.includes('Binary files');
      const adds = patch
        .split('\n')
        .filter((line) => line.startsWith('+') && !line.startsWith('+++')).length;
      const dels = patch
        .split('\n')
        .filter((line) => line.startsWith('-') && !line.startsWith('---')).length;
      return json(200, {
        data: {
          files: patch
            ? [
                {
                  path,
                  kind: 'modified',
                  additions: binary ? null : adds,
                  deletions: binary ? null : dels,
                  binary,
                },
              ]
            : [],
          patch,
          truncated: this.diffTruncated.has(path),
          staged,
          path,
        },
      });
    }
    if (method === 'GET' && rest === 'branches') {
      return json(200, {
        data: {
          current: repo.branch.name,
          detached: false,
          branches: [
            ...repo.branches.map((name) => ({
              name,
              fullName: `refs/heads/${name}`,
              kind: 'local',
              current: name === repo.branch.name,
              sha: 'a'.repeat(40),
              upstream: name === 'main' ? 'origin/main' : null,
              ahead: 0,
              behind: 0,
              gone: false,
              subject: 'Commit số 120',
            })),
            ...repo.remoteBranches.map((name) => ({
              name,
              fullName: `refs/remotes/${name}`,
              kind: 'remote',
              current: false,
              sha: 'a'.repeat(40),
              upstream: null,
              ahead: 0,
              behind: 0,
              gone: false,
              subject: 'Commit số 120',
            })),
          ],
        },
      });
    }
    if (method === 'GET' && rest === 'remotes') {
      return json(200, {
        data: repo.remotes.map((remote) => ({
          name: remote.name,
          fetchUrl: remote.url,
          pushUrl: remote.url,
        })),
      });
    }

    if (method === 'GET' && rest === 'tags') {
      return json(200, {
        data: repo.tags.map((tag, index) => ({
          name: tag.name,
          annotated: tag.annotated,
          sha: `${(9000 + index).toString(16).padStart(40, '0')}`,
          targetSha: `${(1000 + index).toString(16).padStart(40, '0')}`,
          subject: tag.subject,
          taggedAt: '2024-01-02T03:04:05Z',
        })),
      });
    }
    if (method === 'GET' && rest === 'state') {
      return json(200, {
        data: this.repoStates.get(projectId) ?? {
          state: 'idle',
          conflicted: false,
          canContinue: false,
          canSkip: false,
          canAbort: false,
          interactive: false,
          step: null,
          total: null,
          head: null,
          branch: null,
          onto: null,
          oursLabel: 'ours',
          theirsLabel: 'theirs',
        },
      });
    }

    if (method === 'POST' && rest === 'stage') {
      const paths = input.paths ?? [];
      for (const path of paths) {
        const unstaged = repo.unstaged.find((file) => file.path === path);
        if (unstaged) {
          repo.unstaged = repo.unstaged.filter((file) => file !== unstaged);
          repo.staged.push(unstaged);
        } else if (repo.untracked.includes(path)) {
          repo.untracked = repo.untracked.filter((item) => item !== path);
          repo.staged.push({ path, kind: 'added' });
          const content = repo.contents[path];
          if (content !== undefined) repo.patches[`s:${path}`] = newFilePatch(path, content);
        }
      }
      repo.version += 1;
      return result('stage', `Đã stage ${paths.length} file`);
    }
    if (method === 'POST' && rest === 'unstage') {
      const paths = input.paths ?? [];
      for (const path of paths) {
        const file = repo.staged.find((item) => item.path === path);
        if (!file) continue;
        repo.staged = repo.staged.filter((item) => item !== file);
        if (file.kind === 'added') repo.untracked.push(path);
        else repo.unstaged.push(file);
      }
      repo.version += 1;
      return result('unstage', `Đã bỏ stage ${paths.length} file`);
    }
    if (method === 'POST' && rest === 'commit') {
      if (repo.staged.length === 0 && input.allowEmpty !== true) {
        return error(409, 'CONFLICT', 'Nothing to commit.', { errorCode: 'NOTHING_TO_COMMIT' });
      }
      const message = String(input.message ?? '').trim();
      const sha = `${(5000 + repo.commits.length).toString(16).padStart(40, '0')}`;
      repo.commits.unshift({ sha, subject: message, author: 'Dev One', refs: ['HEAD -> main'] });
      repo.staged = [];
      repo.branch.ahead += 1;
      repo.version += 1;
      return result('commit', `Đã commit ${sha.slice(0, 7)}`, {
        commit: {
          sha,
          shortSha: sha.slice(0, 7),
          authorName: 'Dev One',
          authorEmail: 'dev@example.com',
          authoredAt: '2024-01-02T03:04:05Z',
          parents: [],
          refs: [],
          subject: message,
        },
      });
    }
    if (method === 'POST' && rest === 'branch') {
      const name = String(input.name);
      repo.branches.push(name);
      if (input.checkout) repo.branch.name = name;
      repo.version += 1;
      return json(201, {
        data: { operation: 'createBranch', summary: `Đã tạo nhánh ${name}`, output: '' },
      });
    }
    if (method === 'POST' && rest === 'checkout') {
      if (repo.unstaged.length > 0 && input.force !== true) {
        return error(409, 'CONFLICT', 'Working tree has uncommitted changes.', {
          errorCode: 'DIRTY_WORKING_TREE',
          files: repo.unstaged.map((file) => file.path),
        });
      }
      repo.branch.name = String(input.ref);
      repo.version += 1;
      return result('checkout', `Đã chuyển sang ${String(input.ref)}`);
    }
    const validation = (errorCode: string, message: string) =>
      error(422, 'VALIDATION_FAILED', message, { errorCode });
    const networkError = () => {
      const code = this.networkFailure;
      this.networkFailure = null;
      return code
        ? error(502, 'INTERNAL_ERROR', 'Remote operation failed.', {
            errorCode: code,
            stderr:
              code === 'AUTH_FAILED'
                ? 'git@github.com: Permission denied (publickey).'
                : 'ssh: Could not resolve hostname github.com',
          })
        : null;
    };
    /** Network routes of a repository: the remote (and branch) must be named and must exist. */
    const checkRemote = (remote: unknown, branchRequired: boolean, branch: unknown) => {
      if (scope !== 'repo') return null;
      if (typeof remote !== 'string' || remote === '') {
        return validation('REMOTE_REQUIRED', 'A remote is required.');
      }
      if (branchRequired && (typeof branch !== 'string' || branch === '')) {
        return validation('BRANCH_REQUIRED', 'A branch is required.');
      }
      if (!repo.remotes.some((item) => item.name === remote)) {
        return error(404, 'NOT_FOUND', 'The remote was not found.', {
          errorCode: 'REMOTE_NOT_FOUND',
        });
      }
      return null;
    };
    if (method === 'POST' && rest === 'fetch') {
      const refused = checkRemote(input.remote, false, input.branch);
      if (refused) return refused;
      if (
        scope === 'repo' &&
        typeof input.branch === 'string' &&
        !repo.remoteBranches.includes(`${String(input.remote)}/${input.branch}`)
      ) {
        return error(404, 'NOT_FOUND', 'The branch was not found on the remote.', {
          errorCode: 'BRANCH_NOT_FOUND',
        });
      }
      const failure = networkError();
      if (failure) return failure;
      return result(
        'fetch',
        scope === 'repo'
          ? `Đã fetch ${String(input.remote)}${input.branch ? `/${String(input.branch)}` : ''}`
          : 'Đã fetch từ origin',
      );
    }
    if (method === 'POST' && rest === 'pull') {
      const refused = checkRemote(input.remote, true, input.branch);
      if (refused) return refused;
      if (scope === 'repo' && input.mode === 'rebase') {
        return error(412, 'CONFIRMATION_REQUIRED', 'Confirmation required.', {
          errorCode: 'CONFIRMATION_REQUIRED',
          reason: 'missing',
        });
      }
      if (
        scope === 'repo' &&
        !repo.remoteBranches.includes(`${String(input.remote)}/${String(input.branch)}`)
      ) {
        return error(404, 'NOT_FOUND', 'The branch was not found on the remote.', {
          errorCode: 'BRANCH_NOT_FOUND',
        });
      }
      const failure = networkError();
      if (failure) return failure;
      if (this.pullDirty) {
        return error(409, 'CONFLICT', 'Working tree has uncommitted changes.', {
          errorCode: 'DIRTY_WORKING_TREE',
          files: repo.unstaged.map((file) => file.path),
        });
      }
      repo.branch.behind = 0;
      return result(
        'pull',
        scope === 'repo'
          ? `Đã pull ${String(input.remote)}/${String(input.branch)} (${String(input.mode ?? 'ff-only')})`
          : 'Đã pull (fast-forward)',
      );
    }
    if (method === 'POST' && rest === 'push') {
      const refused = checkRemote(input.remote, true, input.branch);
      if (refused) return refused;
      if (scope === 'repo' && !repo.branches.includes(String(input.branch))) {
        return error(404, 'NOT_FOUND', 'The branch was not found.', { errorCode: 'REF_NOT_FOUND' });
      }
      const failure = networkError();
      if (failure) return failure;
      if (this.pushRejected) {
        this.pushRejected = false;
        return error(409, 'CONFLICT', 'The push was rejected.', {
          errorCode: 'OPERATION_FAILED',
          stderr: '! [rejected] main -> main (non-fast-forward)',
        });
      }
      repo.branch.ahead = 0;
      repo.version += 1;
      if (input.setUpstream === true) {
        repo.branch.upstream = `${String(input.remote)}/${String(input.branch)}`;
      }
      return result(
        'push',
        scope === 'repo'
          ? `Đã push ${String(input.branch)} lên ${String(input.remote)}`
          : 'Đã push lên origin',
      );
    }

    // Remotes, branch rename/upstream and tags (docs/20).
    const remoteRoute = rest.match(/^remotes\/([^/]+)\/(rename|url)$/);
    if (method === 'POST' && rest === 'remotes') {
      const name = String(input.name);
      const url = String(input.url);
      if (/^(ext|fd)::/.test(url)) {
        return error(422, 'VALIDATION_FAILED', 'Dangerous URL.', { errorCode: 'INVALID_URL' });
      }
      if (repo.remotes.some((remote) => remote.name === name)) {
        return error(409, 'CONFLICT', 'The remote already exists.', {
          errorCode: 'ALREADY_EXISTS',
        });
      }
      repo.remotes.push({ name, url });
      repo.version += 1;
      return json(201, {
        data: { operation: 'remoteAdd', summary: `Đã thêm remote ${name}`, output: '' },
      });
    }
    if (method === 'POST' && remoteRoute) {
      const name = decodeURIComponent(remoteRoute[1] as string);
      const remote = repo.remotes.find((item) => item.name === name);
      if (!remote) {
        return error(404, 'NOT_FOUND', 'The remote was not found.', {
          errorCode: 'REMOTE_NOT_FOUND',
        });
      }
      repo.version += 1;
      if (remoteRoute[2] === 'rename') {
        const newName = String(input.newName);
        if (repo.remotes.some((item) => item.name === newName)) {
          return error(409, 'CONFLICT', 'The remote already exists.', {
            errorCode: 'ALREADY_EXISTS',
          });
        }
        remote.name = newName;
        repo.remoteBranches = repo.remoteBranches.map((item) =>
          item.startsWith(`${name}/`) ? `${newName}/${item.slice(name.length + 1)}` : item,
        );
        return result('remoteRename', `Đã đổi tên remote ${name} thành ${newName}`);
      }
      if (/^(ext|fd)::/.test(String(input.url))) {
        return error(422, 'VALIDATION_FAILED', 'Dangerous URL.', { errorCode: 'INVALID_URL' });
      }
      remote.url = String(input.url);
      return result('remoteSetUrl', `Đã đổi URL của remote ${name}`);
    }
    if (method === 'POST' && rest === 'branches/rename') {
      const from = String(input.from);
      const to = String(input.to);
      if (!repo.branches.includes(from)) {
        return error(404, 'NOT_FOUND', 'The branch was not found.', { errorCode: 'REF_NOT_FOUND' });
      }
      if (repo.branches.includes(to)) {
        return error(409, 'CONFLICT', 'The branch already exists.', {
          errorCode: 'ALREADY_EXISTS',
        });
      }
      repo.branches = repo.branches.map((name) => (name === from ? to : name));
      if (repo.branch.name === from) repo.branch.name = to;
      repo.version += 1;
      return result('renameBranch', `Đã đổi tên nhánh ${from} thành ${to}`);
    }
    if (method === 'POST' && rest === 'branches/upstream') {
      const branch = String(input.branch);
      if (typeof input.remote === 'string' && typeof input.remoteBranch === 'string') {
        const tracking = `${input.remote}/${input.remoteBranch}`;
        if (!repo.remoteBranches.includes(tracking)) {
          return error(404, 'NOT_FOUND', 'No tracking branch.', { errorCode: 'BRANCH_NOT_FOUND' });
        }
        if (branch === repo.branch.name) repo.branch.upstream = tracking;
        repo.version += 1;
        return result('setUpstream', `Đã đặt upstream của ${branch} là ${tracking}`);
      }
      if (branch === repo.branch.name) repo.branch.upstream = null;
      repo.version += 1;
      return result('setUpstream', `Đã bỏ upstream của ${branch}`);
    }
    if (method === 'POST' && rest === 'tags') {
      const name = String(input.name);
      if (repo.tags.some((tag) => tag.name === name)) {
        return error(409, 'CONFLICT', 'The tag already exists.', { errorCode: 'ALREADY_EXISTS' });
      }
      const message = typeof input.message === 'string' ? input.message : '';
      repo.tags.unshift({ name, annotated: message !== '', subject: message });
      repo.version += 1;
      return json(201, {
        data: { operation: 'tagCreate', summary: `Đã tạo tag ${name}`, output: '' },
      });
    }
    if (method === 'POST' && rest === 'tags/delete') {
      const name = String(input.name);
      if (!repo.tags.some((tag) => tag.name === name)) {
        return error(404, 'NOT_FOUND', 'The tag was not found.', { errorCode: 'TAG_NOT_FOUND' });
      }
      repo.tags = repo.tags.filter((tag) => tag.name !== name);
      repo.version += 1;
      return result('tagDelete', `Đã xóa tag ${name}`);
    }
    if (method === 'POST' && rest === 'tags/push') {
      const refused = checkRemote(input.remote, false, null);
      if (refused) return refused;
      const failure = networkError();
      if (failure) return failure;
      return result('tagPush', `Đã push tag ${String(input.name)} lên ${String(input.remote)}`);
    }

    if (method === 'POST' && rest === 'operations/describe') {
      return json(200, { data: this.describe(repo, input as never) });
    }
    if (method === 'POST' && rest === 'operations/execute') {
      const request = { ...input } as { operation: string; confirmation?: { token: string } };
      const confirmation = request.confirmation;
      delete request.confirmation;
      const operation = effectiveOperation(request as { operation: string; mode?: string });
      if (scope === 'repo' && (operation === 'forcePush' || operation === 'pullRebase')) {
        const named = request as { remote?: string; branch?: string };
        if (!named.remote) return validation('REMOTE_REQUIRED', 'A remote is required.');
        if (!named.branch) return validation('BRANCH_REQUIRED', 'A branch is required.');
      }
      if (DESTRUCTIVE.has(operation)) {
        const record = confirmation ? this.tokens.get(confirmation.token) : undefined;
        let reason: string | null = null;
        if (!confirmation) reason = 'missing';
        else if (!record || record.key !== JSON.stringify(request)) reason = 'invalid';
        else if (record.used) reason = 'used';
        else if (this.expireNextToken) reason = 'expired';
        else if (record.version !== repo.version) reason = 'stale';
        if (reason) {
          this.expireNextToken = false;
          if (record) record.used = true;
          return error(412, 'CONFIRMATION_REQUIRED', 'Confirmation required.', {
            errorCode: 'CONFIRMATION_REQUIRED',
            reason,
            description: this.describe(repo, request as never),
          });
        }
        (record as TokenRecord).used = true;
      }
      const summary = this.applyOperation(repo, request as never);
      return result(operation, summary);
    }
    return error(404, 'NOT_FOUND', `Unmocked ${method} ${rest}`);
  }

  override async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    const gitMatch = path.match(/^\/projects\/([^/]+)\/git\/(.+)$/);
    const repoGitMatch = path.match(/^\/repos\/([^/]+)\/git\/(.+)$/);
    const envPath =
      path.startsWith('/env-profiles') || /^\/actions\/[^/]+\/env-(profile|preview)$/.test(path);
    const runMatch = path.match(/^\/actions\/([^/]+)\/run$/);

    if (!gitMatch && !repoGitMatch && !envPath && !runMatch) return super.handle(route);

    const method = request.method();
    const body = request.postData() ? (JSON.parse(request.postData() as string) as unknown) : null;
    this.requests.push({ method, path, search: url.search, body });
    if (repoGitMatch) {
      return this.handleGit(
        route,
        method,
        decodeURIComponent(repoGitMatch[1] as string),
        repoGitMatch[2] as string,
        body,
        url.searchParams,
        'repo',
      );
    }
    if (gitMatch) {
      return this.handleGit(
        route,
        method,
        gitMatch[1] as string,
        gitMatch[2] as string,
        body,
        url.searchParams,
      );
    }
    if (envPath) return this.handleEnv(route, method, path, body, url.searchParams);

    // Run: a required variable without a value refuses the run and creates no execution.
    const actionId = runMatch?.[1] as string;
    const missing = this.preview(actionId).missingRequired;
    if (method === 'POST' && missing.length > 0) {
      return route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'VALIDATION_FAILED',
            message: 'Required environment variables have no value.',
            details: { errorCode: 'ENV_REQUIRED_MISSING', keys: missing },
            requestId: 'req-mock',
          },
        }),
      });
    }
    // Hand over without logging twice.
    this.requests.pop();
    return super.handle(route);
  }
}
