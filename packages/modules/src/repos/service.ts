import { randomUUID } from 'node:crypto';
import { lstat, readdir, realpath, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  GitInvalidUrlError,
  GitRunner,
  isSafeDirectoryName,
  parseGitRemoteUrl,
  type GitCliOptions,
  type GitProgress,
} from '@dwp/host';
import type {
  CloneJobDto,
  CloneJobState,
  CloneRepoRequest,
  RepoDto,
  RepoListDto,
  RepoListQuery,
} from '@dwp/contracts';
import {
  RepoNotFoundError,
  RepoPathConflictError,
  type CreateProjectInput,
  type ProjectRecord,
  type RepoRecord,
  type ReposRepository,
} from '@dwp/storage';
import { GitServiceError } from '../git/errors';
import { failure } from '../git/planners';
import { ProjectNotFoundError } from '../projects/service';
import { CloneJobNotFoundError, RepoPathInvalidError, RepoPathNotAllowedError } from './errors';
import { findForbiddenPathReason } from './paths';

export * from './errors';
export * from './paths';

export interface ReposServiceOptions {
  repos: ReposRepository;
  projects: {
    getProject(id: string): ProjectRecord | null;
    getProjectByPath(path: string): ProjectRecord | null;
  };
  /** Used to register a clone as a project (`asProject`). */
  projectService: { createProject(input: CreateProjectInput): Promise<ProjectRecord> };
  /** Passed to every git process; tests use it to isolate git configuration. */
  git?: GitCliOptions;
  /** Folders (and everything below) that can never be registered, e.g. the portal data directory. */
  deniedPaths?: readonly string[];
  /** Upper bound for one clone. Default 15 minutes. */
  cloneTimeoutMs?: number;
  /** Finished clone jobs kept for `GET /repos/clone/:id`. Default 20. */
  maxFinishedJobs?: number;
  /** Receives every state or progress change of a clone job. */
  publish?: (job: CloneJobDto) => void;
  now?: () => number;
}

export interface RegisterRepoInput {
  path: string;
  name?: string;
  description?: string;
  tags?: string[];
}

interface CloneJob {
  id: string;
  state: CloneJobState;
  url: string;
  targetPath: string;
  branch: string | null;
  depth: number | null;
  progress: { phase: string | null; percent: number | null; message: string | null };
  startedAt: number;
  finishedAt: number | null;
  error: CloneJobDto['error'];
  repo: RepoDto | null;
  project: { id: string; name: string } | null;
  projectError: string | null;
  controller: AbortController;
  done: Promise<void>;
}

const DEFAULT_MAX_FINISHED_JOBS = 20;

async function isEmptyDirectory(path: string): Promise<boolean> {
  return (await readdir(path)).length === 0;
}

/**
 * Registered Git repositories, independent of projects: register / unregister folders, `git init`,
 * and clone from a remote (as a cancellable background job that can also register a project).
 * Day-to-day Git (status, commit, push...) is `GitService` with a `{ repoId }` target.
 */
export class ReposService {
  private readonly options: ReposServiceOptions;
  private readonly runner: GitRunner;
  private readonly jobs = new Map<string, CloneJob>();
  private readonly now: () => number;

  constructor(options: ReposServiceOptions) {
    this.options = options;
    this.runner = new GitRunner(options.git);
    this.now = options.now ?? Date.now;
  }

  // -------------------------------------------------------------------------------------------
  // Registry
  // -------------------------------------------------------------------------------------------

  async list(query: Partial<RepoListQuery> = {}): Promise<RepoListDto> {
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    const { items, total } = this.options.repos.listRepos({
      limit,
      offset,
      ...(query.query === undefined ? {} : { query: query.query }),
      ...(query.isGit === undefined ? {} : { isGit: query.isGit }),
      ...(query.tag === undefined ? {} : { tag: query.tag }),
    });
    return {
      data: await Promise.all(items.map((record) => this.toDto(record))),
      nextCursor: offset + items.length < total ? String(offset + limit) : null,
      total,
    };
  }

  async get(id: string): Promise<RepoDto> {
    return this.toDto(this.require(id));
  }

  /** Registers an existing directory (a Git repository or not). */
  async register(input: RegisterRepoInput): Promise<RepoDto> {
    return this.toDto(await this.registerRecord(input));
  }

  async update(
    id: string,
    updates: { name?: string; description?: string; tags?: string[] },
  ): Promise<RepoDto> {
    this.require(id);
    return this.toDto(
      this.options.repos.updateRepo(id, {
        ...(updates.name === undefined ? {} : { name: updates.name }),
        ...(updates.description === undefined ? {} : { description: updates.description }),
        ...(updates.tags === undefined ? {} : { tags: updates.tags }),
      }),
    );
  }

  /** Removes the registration only; the folder and its files are never touched. */
  unregister(id: string): void {
    if (!this.options.repos.deleteRepo(id)) throw new RepoNotFoundError(id);
  }

  /** Re-checks whether the folder is (still) a Git working-tree root. */
  async refresh(id: string): Promise<RepoDto> {
    const record = this.require(id);
    const isGit =
      (await directoryExists(record.path)) && (await this.runner.isRepositoryRoot(record.path));
    return this.toDto(this.options.repos.markChecked(id, isGit, this.now()));
  }

  /**
   * The repository registered for a project's folder, registering it first when needed. This is
   * how a project's Git screen finds its `repoId`.
   */
  async ensureForProject(projectId: string): Promise<RepoDto> {
    const project = this.options.projects.getProject(projectId);
    if (!project) throw new ProjectNotFoundError(projectId);
    const existing = this.options.repos.getRepoByPath(project.path);
    if (existing) return this.toDto(existing);
    // The folder already is a project, so Git on it is available anyway: no deny-list check.
    return this.toDto(
      await this.registerRecord({ path: project.path, name: project.name }, { trusted: true }),
    );
  }

  // -------------------------------------------------------------------------------------------
  // git init
  // -------------------------------------------------------------------------------------------

  /** `git init` in a registered folder that is not a repository yet. Never overwrites one. */
  async init(id: string, options: { initialBranch?: string } = {}): Promise<RepoDto> {
    const record = this.require(id);
    await this.assertDirectory(record.path);
    await this.initDirectory(record.path, options.initialBranch);
    return this.toDto(this.options.repos.markChecked(id, true, this.now()));
  }

  /** Registers `path` when it is new, then `git init` in it. */
  async initAtPath(input: RegisterRepoInput & { initialBranch?: string }): Promise<RepoDto> {
    const { initialBranch, ...registration } = input;
    const path = await this.resolveDirectory(registration.path);
    const existing = this.options.repos.getRepoByPath(path);
    // Nothing is registered unless git init is possible.
    await this.assertInitializable(path, initialBranch);
    const record = existing ?? (await this.registerRecord({ ...registration, path }));
    await this.initDirectory(record.path, initialBranch);
    return this.toDto(this.options.repos.markChecked(record.id, true, this.now()));
  }

  private async assertInitializable(path: string, initialBranch?: string): Promise<void> {
    if (await this.hasGitEntry(path)) {
      throw new GitServiceError('ALREADY_A_REPOSITORY', `Already a Git repository: ${path}`);
    }
    if (
      initialBranch !== undefined &&
      !(await this.runner.isValidBranchName(initialBranch, path))
    ) {
      throw new GitServiceError(
        'INVALID_ARGUMENT',
        `Invalid branch name: ${JSON.stringify(initialBranch)}`,
      );
    }
  }

  private async hasGitEntry(path: string): Promise<boolean> {
    try {
      await lstat(join(path, '.git'));
      return true;
    } catch {
      return false;
    }
  }

  private async initDirectory(path: string, initialBranch?: string): Promise<void> {
    await this.assertInitializable(path, initialBranch);
    if (await this.runner.isRepositoryRoot(path)) {
      throw new GitServiceError('ALREADY_A_REPOSITORY', `Already a Git repository: ${path}`);
    }
    try {
      await this.runner.init({ directory: path, ...(initialBranch ? { initialBranch } : {}) });
    } catch (error) {
      return failure(error);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Clone
  // -------------------------------------------------------------------------------------------

  /**
   * Validates the request (URL, destination, branch) and starts the clone in the background.
   * Rejects at once with `INVALID_URL`, `TARGET_EXISTS`, `REPO_PATH_INVALID`... when it cannot
   * start; otherwise returns the running job. Poll `getCloneJob` for progress and the outcome.
   */
  async startClone(request: CloneRepoRequest): Promise<CloneJobDto> {
    let parsed: ReturnType<typeof parseGitRemoteUrl>;
    try {
      parsed = parseGitRemoteUrl(request.url);
    } catch (error) {
      if (error instanceof GitInvalidUrlError)
        throw new GitServiceError('INVALID_URL', error.message);
      throw error;
    }

    const parent = await this.resolveDirectory(request.parentDir);
    const forbidden = findForbiddenPathReason(parent, {
      allowHome: true,
      deniedPaths: this.options.deniedPaths ?? [],
    });
    if (forbidden) throw new RepoPathNotAllowedError(parent, forbidden);

    const directoryName = request.directoryName ?? parsed.suggestedName;
    if (!isSafeDirectoryName(directoryName)) {
      throw new GitServiceError(
        'INVALID_ARGUMENT',
        `Invalid directory name: ${JSON.stringify(directoryName)}`,
      );
    }
    const target = join(parent, directoryName);
    const created = await this.assertCloneTarget(target);

    if (
      request.branch !== undefined &&
      !(await this.runner.isValidBranchName(request.branch, parent))
    ) {
      throw new GitServiceError(
        'INVALID_ARGUMENT',
        `Invalid branch name: ${JSON.stringify(request.branch)}`,
      );
    }

    this.pruneJobs();
    const controller = new AbortController();
    const job: CloneJob = {
      id: randomUUID(),
      state: 'running',
      url: parsed.display,
      targetPath: target,
      branch: request.branch ?? null,
      depth: request.depth ?? null,
      progress: { phase: null, percent: null, message: null },
      startedAt: this.now(),
      finishedAt: null,
      error: null,
      repo: null,
      project: null,
      projectError: null,
      controller,
      done: Promise.resolve(),
    };
    this.jobs.set(job.id, job);
    job.done = this.runClone(job, {
      request,
      url: parsed.url,
      parent,
      target,
      directoryName,
      created,
    });
    return this.jobDto(job);
  }

  getCloneJob(jobId: string): CloneJobDto {
    return this.jobDto(this.requireJob(jobId));
  }

  /** Newest first. */
  listCloneJobs(): CloneJobDto[] {
    return [...this.jobs.values()]
      .sort((left, right) => right.startedAt - left.startedAt)
      .map((job) => this.jobDto(job));
  }

  /** Stops a running clone (kills git) and removes what it had written; resolves once it ended. */
  async cancelClone(jobId: string): Promise<CloneJobDto> {
    const job = this.requireJob(jobId);
    if (job.state === 'running') {
      job.controller.abort();
      await job.done;
    }
    return this.jobDto(job);
  }

  /** Resolves once the job has finished (for tests and shutdown). */
  async waitForClone(jobId: string): Promise<CloneJobDto> {
    const job = this.requireJob(jobId);
    await job.done;
    return this.jobDto(job);
  }

  /** Cancels every running clone; call when the backend shuts down. */
  async close(): Promise<void> {
    const running = [...this.jobs.values()].filter((job) => job.state === 'running');
    for (const job of running) job.controller.abort();
    await Promise.all(running.map((job) => job.done));
  }

  private async runClone(
    job: CloneJob,
    context: {
      request: CloneRepoRequest;
      url: string;
      parent: string;
      target: string;
      directoryName: string;
      created: boolean;
    },
  ): Promise<void> {
    const { request, url, parent, target, directoryName, created } = context;
    try {
      await this.runner.clone({
        url,
        destination: target,
        cwd: parent,
        signal: job.controller.signal,
        timeoutMs: this.options.cloneTimeoutMs ?? 15 * 60_000,
        ...(request.branch === undefined ? {} : { branch: request.branch }),
        ...(request.depth === undefined ? {} : { depth: request.depth }),
        onProgress: (progress) => this.recordProgress(job, progress),
      });
    } catch (error) {
      await this.discardClone(target, created);
      if (job.controller.signal.aborted) {
        this.finish(job, 'cancelled', { code: 'CANCELLED', message: 'The clone was cancelled.' });
        return;
      }
      this.finish(job, 'failed', describeFailure(error));
      return;
    }

    try {
      const path = await realpath(target);
      const existing = this.options.repos.getRepoByPath(path);
      const record =
        existing ??
        this.options.repos.createRepo({
          name: request.name ?? directoryName,
          path,
          isGit: await this.runner.isRepositoryRoot(path),
          ...(request.tags === undefined ? {} : { tags: request.tags }),
        });
      job.repo = await this.toDto(record);
      if (request.asProject) {
        const projectTags = request.asProject.tags ?? request.tags;
        try {
          const project = await this.options.projectService.createProject({
            name: request.asProject.name ?? request.name ?? directoryName,
            path,
            ...(projectTags === undefined ? {} : { tags: projectTags }),
          });
          job.project = { id: project.id, name: project.name };
          job.repo = await this.toDto(record);
        } catch (error) {
          job.projectError = error instanceof Error ? error.message : String(error);
        }
      }
      this.finish(job, 'succeeded', null);
    } catch (error) {
      // The clone itself worked; only registering it failed. Leave the files in place.
      this.finish(job, 'failed', describeFailure(error));
    }
  }

  private recordProgress(job: CloneJob, progress: GitProgress): void {
    if (job.state !== 'running') return;
    job.progress = {
      phase: progress.phase ?? job.progress.phase,
      percent: progress.phase === null ? job.progress.percent : progress.percent,
      message: progress.message,
    };
    this.options.publish?.(this.jobDto(job));
  }

  private finish(job: CloneJob, state: CloneJobState, error: CloneJobDto['error']): void {
    job.state = state;
    job.error = error;
    job.finishedAt = this.now();
    if (state === 'succeeded') job.progress = { ...job.progress, percent: 100 };
    this.options.publish?.(this.jobDto(job));
  }

  /** Removes a destination this clone created; an existing empty folder is left in place. */
  private async discardClone(target: string, created: boolean): Promise<void> {
    if (!created) return;
    try {
      const info = await lstat(target);
      if (info.isDirectory() && !info.isSymbolicLink()) {
        await rm(target, { recursive: true, force: true });
      }
    } catch {
      // Nothing was written.
    }
  }

  /** `true` when the target does not exist yet, `false` for an existing empty folder. */
  private async assertCloneTarget(target: string): Promise<boolean> {
    let info;
    try {
      info = await lstat(target);
    } catch {
      if (this.options.repos.getRepoByPath(target)) {
        throw new GitServiceError(
          'TARGET_EXISTS',
          `A repository is already registered at ${target}`,
        );
      }
      return true;
    }
    if (info.isDirectory() && !info.isSymbolicLink() && (await isEmptyDirectory(target))) {
      if (this.options.repos.getRepoByPath(target)) {
        throw new GitServiceError(
          'TARGET_EXISTS',
          `A repository is already registered at ${target}`,
        );
      }
      return false;
    }
    throw new GitServiceError(
      'TARGET_EXISTS',
      `The destination already exists and is not an empty folder: ${target}`,
    );
  }

  private requireJob(jobId: string): CloneJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new CloneJobNotFoundError(jobId);
    return job;
  }

  private pruneJobs(): void {
    const limit = this.options.maxFinishedJobs ?? DEFAULT_MAX_FINISHED_JOBS;
    const finished = [...this.jobs.values()]
      .filter((job) => job.state !== 'running')
      .sort((left, right) => (left.finishedAt ?? 0) - (right.finishedAt ?? 0));
    for (const job of finished.slice(0, Math.max(0, finished.length - limit + 1))) {
      this.jobs.delete(job.id);
    }
  }

  private jobDto(job: CloneJob): CloneJobDto {
    return {
      id: job.id,
      state: job.state,
      url: job.url,
      targetPath: job.targetPath,
      branch: job.branch,
      depth: job.depth,
      progress: { ...job.progress },
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      error: job.error,
      repo: job.repo,
      project: job.project,
      projectError: job.projectError,
    };
  }

  // -------------------------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------------------------

  private require(id: string): RepoRecord {
    const record = this.options.repos.getRepo(id);
    if (!record) throw new RepoNotFoundError(id);
    return record;
  }

  private async resolveDirectory(input: string): Promise<string> {
    let path: string;
    try {
      path = await realpath(input);
    } catch {
      throw new RepoPathInvalidError(input, 'The folder does not exist');
    }
    await this.assertDirectory(path);
    return path;
  }

  private async assertDirectory(path: string): Promise<void> {
    let isDirectory = false;
    try {
      isDirectory = (await stat(path)).isDirectory();
    } catch {
      throw new RepoPathInvalidError(path, 'The folder does not exist');
    }
    if (!isDirectory) throw new RepoPathInvalidError(path, 'The path is not a folder');
  }

  private async registerRecord(
    input: RegisterRepoInput,
    options: { trusted?: boolean } = {},
  ): Promise<RepoRecord> {
    const path = await this.resolveDirectory(input.path);
    if (options.trusted !== true) {
      const forbidden = findForbiddenPathReason(path, {
        deniedPaths: this.options.deniedPaths ?? [],
      });
      if (forbidden) throw new RepoPathNotAllowedError(path, forbidden);
    }
    if (this.options.repos.getRepoByPath(path)) throw new RepoPathConflictError(path);
    return this.options.repos.createRepo({
      name: input.name ?? (basename(path) || path),
      path,
      isGit: await this.runner.isRepositoryRoot(path),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.tags === undefined ? {} : { tags: input.tags }),
    });
  }

  private async toDto(record: RepoRecord): Promise<RepoDto> {
    const project = this.options.projects.getProjectByPath(record.path);
    return {
      id: record.id,
      name: record.name,
      path: record.path,
      isGit: record.isGit,
      tags: record.tags,
      description: record.description,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      lastCheckedAt: record.lastCheckedAt,
      exists: await directoryExists(record.path),
      projects: project ? [{ id: project.id, name: project.name }] : [],
    };
  }
}

async function directoryExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function describeFailure(error: unknown): NonNullable<CloneJobDto['error']> {
  try {
    failure(error);
  } catch (mapped) {
    if (mapped instanceof GitServiceError) {
      const stderr = (mapped as { stderr?: unknown }).stderr;
      return {
        code: mapped.code,
        message: mapped.message,
        ...(typeof stderr === 'string' && stderr.length > 0 ? { stderr } : {}),
      };
    }
    return {
      code: 'OPERATION_FAILED',
      message: mapped instanceof Error ? mapped.message : String(mapped),
    };
  }
  return { code: 'OPERATION_FAILED', message: 'The clone failed.' };
}
