import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { ExecutionScheduler, type ProjectDetection } from '@dwp/core';
import { NodeProcessDriver } from '@dwp/host';
import { ExecutionsRepository, openDatabase, ProjectsRepository } from '@dwp/storage';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ActionRecord,
  CreateActionInput,
  CreateProjectInput,
  ProjectRecord,
  ProjectModuleRecord,
} from '@dwp/storage';
import { allowedChildEnvironment } from '../executions/environment';
import { ExecutionRunner } from '../executions/execution-runner';
import { LogStore } from '../executions/log-store';
import { ExecutionService, type ExecutionEvent } from '../executions/service';
import { ProjectDetector } from './detector';

export interface ImportProjectRequest {
  path: string;
  accept: readonly string[];
}

export interface ImportProjectResult {
  detection: ProjectDetection;
  project: ProjectRecord;
  modules: ProjectModuleRecord[];
  actions: ActionRecord[];
}

export type ProjectImportErrorCode = 'PROJECT_NOT_IMPORTABLE' | 'INVALID_SUGGESTION_SELECTION';

export class ProjectImportError extends Error {
  readonly code: ProjectImportErrorCode;
  readonly detection: ProjectDetection;

  constructor(code: ProjectImportErrorCode, message: string, detection: ProjectDetection) {
    super(message);
    this.name = 'ProjectImportError';
    this.code = code;
    this.detection = detection;
  }
}

export class ProjectNotFoundError extends Error {
  constructor(projectId: string) {
    super(`Project not found: ${projectId}`);
    this.name = 'ProjectNotFoundError';
  }
}

export class ProjectPathConflictError extends Error {
  constructor(path: string) {
    super(`A project record already exists for path: ${path}`);
    this.name = 'ProjectPathConflictError';
  }
}

export class ProjectsService {
  private readonly repository: ProjectsRepository;
  private readonly detector: ProjectDetector;

  constructor(repository: ProjectsRepository, detector: ProjectDetector) {
    this.repository = repository;
    this.detector = detector;
  }

  detect(path: string): Promise<ProjectDetection> {
    return this.detector.detect(path);
  }

  async createProject(input: CreateProjectInput): Promise<ProjectRecord> {
    const path = await realpath(input.path);
    if (!(await stat(path)).isDirectory()) {
      throw new TypeError(`Project path must be a directory: ${path}`);
    }
    if (this.repository.hasProjectPath(path)) {
      throw new ProjectPathConflictError(path);
    }
    const workingDirectory = this.resolveWorkingDirectory(path, input.workingDirectory ?? path);
    return this.repository.createProject({ ...input, path, workingDirectory });
  }

  async updateProject(
    projectId: string,
    updates: Partial<CreateProjectInput>,
  ): Promise<ProjectRecord> {
    const current = this.repository.getProject(projectId);
    if (!current) {
      throw new ProjectNotFoundError(projectId);
    }

    const path = updates.path === undefined ? current.path : await realpath(updates.path);
    if (!(await stat(path)).isDirectory()) {
      throw new TypeError(`Project path must be a directory: ${path}`);
    }
    if (path !== current.path && this.repository.hasProjectPath(path)) {
      throw new ProjectPathConflictError(path);
    }
    const workingDirectory = this.resolveWorkingDirectory(
      path,
      updates.workingDirectory ?? (updates.path === undefined ? current.workingDirectory : path),
    );
    return this.repository.updateProject(projectId, { ...updates, path, workingDirectory });
  }

  async importProject(request: ImportProjectRequest): Promise<ImportProjectResult> {
    return this.persistImport(request, await this.detector.detect(request.path));
  }

  deleteProject(projectId: string): boolean {
    return this.repository.deleteProject(projectId);
  }

  private persistImport(
    request: ImportProjectRequest,
    detection: ProjectDetection,
  ): ImportProjectResult {
    if (detection.status !== 'ready') {
      throw new ProjectImportError(
        'PROJECT_NOT_IMPORTABLE',
        `Project detection status is ${detection.status}.`,
        detection,
      );
    }

    if (
      !Array.isArray(request.accept) ||
      request.accept.some((id) => typeof id !== 'string' || id.length === 0)
    ) {
      throw new ProjectImportError(
        'INVALID_SUGGESTION_SELECTION',
        'Accepted project suggestions must be non-empty string identifiers.',
        detection,
      );
    }

    const accepted = new Set(request.accept);
    if (accepted.size !== request.accept.length) {
      throw new ProjectImportError(
        'INVALID_SUGGESTION_SELECTION',
        'The same project suggestion cannot be accepted more than once.',
        detection,
      );
    }
    const suggestions = new Set([
      ...detection.actions.map(({ id }) => id),
      ...detection.modules.map(({ id }) => id),
    ]);
    const unknownSuggestions = [...accepted].filter((id) => !suggestions.has(id));
    if (unknownSuggestions.length > 0) {
      throw new ProjectImportError(
        'INVALID_SUGGESTION_SELECTION',
        `Unknown project suggestion: ${unknownSuggestions[0]}`,
        detection,
      );
    }

    const modules = detection.modules
      .filter(({ id }) => accepted.has(id))
      .map(({ name, path, kind }) => ({ name, path, kind }));
    const actions = detection.actions
      .filter(({ id }) => accepted.has(id))
      .map(
        ({
          category,
          name,
          executable,
          args,
          workingDirectory,
          useShell,
        }): Omit<CreateActionInput, 'projectId'> => ({
          category,
          name,
          executable,
          args,
          workingDirectory,
          useShell,
        }),
      );
    const imported = this.repository.createProjectWithRelations(
      {
        name: detection.name,
        path: detection.path,
        language: detection.language,
        framework: detection.framework,
        projectType: detection.language,
      },
      modules,
      actions,
    );

    return { detection, ...imported };
  }

  private resolveWorkingDirectory(projectPath: string, workingDirectory: string): string {
    const resolved = resolve(projectPath, workingDirectory);
    const relativeWorkingDirectory = relative(projectPath, resolved);
    if (
      relativeWorkingDirectory === '..' ||
      relativeWorkingDirectory.startsWith(`..${sep}`) ||
      isAbsolute(relativeWorkingDirectory)
    ) {
      throw new TypeError('Project working directory must remain inside the project directory.');
    }
    return resolved;
  }
}

export interface ProjectsRuntime {
  database: DatabaseSync;
  repository: ProjectsRepository;
  service: ProjectsService;
  executionRepository: ExecutionsRepository;
  executions: ExecutionService;
}

export interface ProjectsRuntimeOptions {
  /** Directory for per-execution output logs (kept apart from relational metadata). */
  logDirectory: string;
  /** Maximum executions running at the same time. Default 4. */
  maxConcurrentExecutions?: number;
  publish?: (event: ExecutionEvent) => void;
}

export function createProjectsRuntime(
  databasePath: string,
  options: ProjectsRuntimeOptions,
): ProjectsRuntime {
  const database = openDatabase(databasePath);
  const repository = new ProjectsRepository(database);
  const executionRepository = new ExecutionsRepository(database);
  const detector = new ProjectDetector(() => repository.listProjectPaths());
  const service = new ProjectsService(repository, detector);
  const executions = new ExecutionService({
    projects: repository,
    executions: executionRepository,
    runner: new ExecutionRunner(new NodeProcessDriver()),
    logStore: new LogStore(options.logDirectory),
    scheduler: new ExecutionScheduler({ maxConcurrent: options.maxConcurrentExecutions ?? 4 }),
    environment: allowedChildEnvironment,
    ...(options.publish === undefined ? {} : { publish: options.publish }),
  });
  executions.recoverOnStartup();
  return { database, repository, service, executionRepository, executions };
}
