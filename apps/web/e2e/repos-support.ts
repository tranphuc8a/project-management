import type { Route } from '@playwright/test';
import { EnvGitApi, makeGitFixture, type GitFixture } from './environments-git-support';
import { mockProject, type MockProject } from './support';

// Mocked API of the independent repositories (docs/20-repos-git-contract.md): the registry, the
// clone job, and (inherited from EnvGitApi) `/repos/:id/git/*`. Clone progress advances with time,
// so the UI's polling sees real transitions; `cloneFrozenStep` stops it for assertions.

export type RepoRecord = {
  id: string;
  name: string;
  path: string;
  isGit: boolean;
  tags: string[];
  description: string;
  createdAt: number;
  updatedAt: number;
  lastCheckedAt: number | null;
  exists: boolean;
};

type CloneStep = { phase: string; percent: number | null };

export type CloneJob = {
  id: string;
  url: string;
  targetPath: string;
  branch: string | null;
  depth: number | null;
  asProject: { name?: string } | null;
  name: string | null;
  startedAt: number;
  cancelled: boolean;
  steps: CloneStep[];
  outcome: { fail: { code: string; message: string; stderr?: string } } | 'success';
};

export const cloneSteps: CloneStep[] = [
  { phase: 'Counting objects', percent: null },
  { phase: 'Receiving objects', percent: 20 },
  { phase: 'Receiving objects', percent: 70 },
  { phase: 'Resolving deltas', percent: 90 },
];

const FORBIDDEN = new Set(['/', '/etc', '/usr', '/proc', '/home/dev', '/home/dev/.ssh']);

/** Registry of folders. A path ending in `-plain` is a folder that is not a Git repository. */
export class ReposApi extends EnvGitApi {
  repoRecords: RepoRecord[] = [];
  reposLatencyMs = 0;
  repoListFailures = 0;
  /** Time between two simulated clone steps. */
  cloneStepMs = 350;
  /** Holds every running job on this step (0-based) until it is set back to `null`. */
  cloneFrozenStep: number | null = null;
  cloneOutcome: CloneJob['outcome'] = 'success';
  cloneJobs: CloneJob[] = [];
  /** The next `POST /repos/clone` answers this domain error instead of a job. */
  cloneStartError: { status: number; code: string; errorCode: string; message: string } | null =
    null;
  private repoCounter = 0;

  constructor(projects: MockProject[]) {
    super(projects);
  }

  /** Adds a registered folder; a Git folder gets a Git fixture unless one is given. */
  addRepo(
    input: Partial<RepoRecord> & { id: string; name: string; path: string },
    git: GitFixture | null | undefined = undefined,
  ): RepoRecord {
    const record: RepoRecord = {
      isGit: !input.path.endsWith('-plain'),
      tags: [],
      description: '',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_100_000,
      lastCheckedAt: 1_700_000_100_000,
      exists: true,
      ...input,
    };
    this.repoRecords.push(record);
    if (record.isGit && git !== null) this.seedRepo(record.id, git ?? makeGitFixture());
    return record;
  }

  private projectsAt(path: string) {
    return this.projects
      .filter((project) => project.path === path)
      .map((project) => ({ id: project.id, name: project.name }));
  }

  private dto(record: RepoRecord) {
    return { ...record, projects: this.projectsAt(record.path) };
  }

  private cloneDto(job: CloneJob) {
    const now = Date.now();
    const step = job.cancelled
      ? job.steps.length
      : (this.cloneFrozenStep ?? Math.floor((now - job.startedAt) / this.cloneStepMs));
    const done = job.cancelled || step >= job.steps.length;
    const current = job.steps[Math.min(Math.max(step, 0), job.steps.length - 1)] as CloneStep;
    let state: 'running' | 'succeeded' | 'failed' | 'cancelled' = 'running';
    let error: { code: string; message: string; stderr?: string } | null = null;
    let repo: unknown = null;
    let project: { id: string; name: string } | null = null;
    if (job.cancelled) {
      state = 'cancelled';
      error = { code: 'CANCELLED', message: 'Clone đã bị hủy.' };
    } else if (done) {
      if (job.outcome === 'success') {
        state = 'succeeded';
        const existing = this.repoRecords.find((item) => item.path === job.targetPath);
        const record =
          existing ??
          this.addRepo({
            id: `r-clone-${job.id}`,
            name: job.name ?? job.targetPath.split('/').pop() ?? 'clone',
            path: job.targetPath,
          });
        repo = this.dto(record);
        if (job.asProject) {
          const found = this.projects.find((item) => item.path === job.targetPath);
          const created =
            found ??
            mockProject({
              id: `p-clone-${job.id}`,
              name: job.asProject.name ?? record.name,
              path: job.targetPath,
            });
          if (!found) this.projects.push(created);
          project = { id: created.id, name: created.name };
        }
      } else {
        state = 'failed';
        error = job.outcome.fail;
      }
    }
    return {
      id: job.id,
      state,
      url: job.url,
      targetPath: job.targetPath,
      branch: job.branch,
      depth: job.depth,
      progress: done
        ? { phase: null, percent: null, message: null }
        : {
            phase: step < 0 ? null : current.phase,
            percent: step < 0 ? null : current.percent,
            message: step < 0 ? null : `${current.phase}: ${current.percent ?? 0}%`,
          },
      startedAt: job.startedAt,
      finishedAt: done ? job.startedAt + job.steps.length * this.cloneStepMs : null,
      error,
      repo,
      project,
      projectError: null,
    };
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
    if (scope === 'repo') {
      const record = this.repoRecords.find((item) => item.id === id);
      if (!record) {
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'NOT_FOUND',
              message: 'The repository was not found.',
              details: { errorCode: 'REPO_NOT_FOUND' },
              requestId: 'req-mock',
            },
          }),
        });
      }
    }
    return super.handleGit(route, method, id, rest, body, query, scope);
  }

  override async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1', '');
    const projectRepo = path.match(/^\/projects\/([^/]+)\/repo$/);
    const isRegistry = path === '/repos' || path.startsWith('/repos/');
    if (!isRegistry && !projectRepo) return super.handle(route);
    if (/^\/repos\/[^/]+\/git\//.test(path)) return super.handle(route);

    const method = request.method();
    const body = request.postData() ? (JSON.parse(request.postData() as string) as unknown) : null;
    this.requests.push({ method, path, search: url.search, body });
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const error = (status: number, code: string, message: string, errorCode?: string) =>
      json(status, {
        error: {
          code,
          message,
          ...(errorCode ? { details: { errorCode } } : {}),
          requestId: 'req-mock',
        },
      });
    if (this.reposLatencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.reposLatencyMs));
    }
    const input = (body ?? {}) as Record<string, unknown>;

    if (projectRepo) {
      const project = this.projects.find((item) => item.id === projectRepo[1]);
      if (!project) return error(404, 'NOT_FOUND', 'The project was not found.');
      let record = this.repoRecords.find((item) => item.path === project.path);
      record ??= this.addRepo({ id: `r-of-${project.id}`, name: project.name, path: project.path });
      return json(200, { data: this.dto(record) });
    }

    // Clone job -------------------------------------------------------------------------
    if (method === 'POST' && path === '/repos/clone') {
      if (this.cloneStartError) {
        const failure = this.cloneStartError;
        this.cloneStartError = null;
        return error(failure.status, failure.code, failure.message, failure.errorCode);
      }
      const target = String(input.directoryName ?? '') || String(input.url).split(/[/:]/).pop();
      const targetPath = `${String(input.parentDir)}/${String(target).replace(/\.git$/, '')}`;
      if (this.repoRecords.some((item) => item.path === targetPath)) {
        return error(409, 'CONFLICT', 'The target exists.', 'TARGET_EXISTS');
      }
      const job: CloneJob = {
        id: `job-${this.cloneJobs.length + 1}`,
        url: String(input.url).replace(/\/\/[^/@]+@/, '//***@'),
        targetPath,
        branch: typeof input.branch === 'string' ? input.branch : null,
        depth: typeof input.depth === 'number' ? input.depth : null,
        asProject: (input.asProject as { name?: string } | undefined) ?? null,
        name: typeof input.name === 'string' ? input.name : null,
        startedAt: Date.now(),
        cancelled: false,
        steps: cloneSteps,
        outcome: this.cloneOutcome,
      };
      this.cloneJobs.unshift(job);
      return json(202, { data: this.cloneDto(job) });
    }
    if (method === 'GET' && path === '/repos/clone') {
      return json(200, { data: this.cloneJobs.map((job) => this.cloneDto(job)) });
    }
    const jobRoute = path.match(/^\/repos\/clone\/([^/]+)(\/cancel)?$/);
    if (jobRoute) {
      const job = this.cloneJobs.find((item) => item.id === jobRoute[1]);
      if (!job) return error(404, 'NOT_FOUND', 'No such clone job.', 'CLONE_JOB_NOT_FOUND');
      if (jobRoute[2] && method === 'POST') {
        if (this.cloneDto(job).state === 'running') job.cancelled = true;
      }
      return json(200, { data: this.cloneDto(job) });
    }

    // Registry --------------------------------------------------------------------------
    if (method === 'GET' && path === '/repos') {
      if (this.repoListFailures > 0) {
        this.repoListFailures -= 1;
        return error(500, 'INTERNAL_ERROR', 'Không đọc được danh sách repository.');
      }
      const query = (url.searchParams.get('query') ?? '').toLowerCase();
      const isGit = url.searchParams.get('isGit');
      const tag = url.searchParams.get('tag');
      const limit = Number(url.searchParams.get('limit') ?? 50);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const matching = this.repoRecords
        .filter(
          (item) =>
            (query === '' ||
              `${item.name} ${item.path} ${item.description}`.toLowerCase().includes(query)) &&
            (isGit === null || item.isGit === (isGit === 'true')) &&
            (tag === null || item.tags.includes(tag)),
        )
        .sort((a, b) => a.name.localeCompare(b.name));
      const page = matching.slice(offset, offset + limit);
      return json(200, {
        data: page.map((item) => this.dto(item)),
        nextCursor: offset + limit < matching.length ? String(offset + limit) : null,
        total: matching.length,
      });
    }
    if (method === 'POST' && (path === '/repos' || path === '/repos/init')) {
      const repoPath = String(input.path ?? '');
      if (FORBIDDEN.has(repoPath)) {
        return error(403, 'PATH_NOT_ALLOWED', 'Path not allowed.', 'REPO_PATH_NOT_ALLOWED');
      }
      if (repoPath.includes('missing')) {
        return error(422, 'VALIDATION_FAILED', 'No such directory.', 'REPO_PATH_INVALID');
      }
      let record = this.repoRecords.find((item) => item.path === repoPath);
      if (record && path === '/repos') {
        return error(409, 'CONFLICT', 'Already registered.', 'REPO_PATH_CONFLICT');
      }
      this.repoCounter += 1;
      record ??= this.addRepo({
        id: `r-new-${this.repoCounter}`,
        name: String(input.name ?? repoPath.split('/').pop() ?? 'repo'),
        path: repoPath,
        tags: Array.isArray(input.tags) ? (input.tags as string[]) : [],
      });
      if (path === '/repos/init' && !record.isGit) this.initGit(record);
      return json(201, { data: this.dto(record) });
    }
    const one = path.match(/^\/repos\/([^/]+)(\/refresh|\/init)?$/);
    if (one) {
      const record = this.repoRecords.find(
        (item) => item.id === decodeURIComponent(one[1] as string),
      );
      if (!record)
        return error(404, 'NOT_FOUND', 'The repository was not found.', 'REPO_NOT_FOUND');
      if (!one[2] && method === 'GET') return json(200, { data: this.dto(record) });
      if (!one[2] && method === 'PATCH') {
        Object.assign(record, input, { updatedAt: record.updatedAt + 1 });
        return json(200, { data: this.dto(record) });
      }
      if (!one[2] && method === 'DELETE') {
        this.repoRecords = this.repoRecords.filter((item) => item !== record);
        return route.fulfill({ status: 204 });
      }
      if (one[2] === '/refresh' && method === 'POST') {
        record.lastCheckedAt = (record.lastCheckedAt ?? 0) + 1;
        return json(200, { data: this.dto(record) });
      }
      if (one[2] === '/init' && method === 'POST') {
        if (record.isGit) {
          return error(409, 'CONFLICT', 'Already a repository.', 'ALREADY_A_REPOSITORY');
        }
        this.initGit(record, typeof input.initialBranch === 'string' ? input.initialBranch : null);
        return json(200, { data: this.dto(record) });
      }
    }
    return error(404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }

  /** `git init`: a Git folder with no commits and no remotes. */
  private initGit(record: RepoRecord, initialBranch: string | null = null) {
    record.isGit = true;
    this.seedRepo(record.id, {
      ...makeGitFixture(),
      branch: { name: initialBranch ?? 'main', upstream: null, ahead: 0, behind: 0 },
      staged: [],
      unstaged: [],
      untracked: [],
      commits: [],
      branches: [initialBranch ?? 'main'],
      remotes: [],
      remoteBranches: [],
      tags: [],
    });
  }
}
