import { randomBytes } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ExecutionScheduler, type ProjectDetection } from '@dwp/core';
import type { CloneJobDto } from '@dwp/contracts';
import {
  createPlatformTerminals,
  createPortInspector,
  FileSystemGuard,
  createProcessInspector,
  CompositeProcessDriver,
  NodeProcessDriver,
  PtyProcessDriver,
  ProcessTerminator,
  UnsupportedTerminalPlatformError,
  type PlatformTerminals,
  type PortInspector,
  type ProcessInspector,
} from '@dwp/host';
import {
  BackupsRepository,
  EnvironmentsRepository,
  ExecutionsRepository,
  ExternalEditorsRepository,
  EventsRepository,
  ManagedProcessesRepository,
  MetricsRepository,
  NotificationPreferencesRepository,
  openDatabase,
  PortBindingsRepository,
  ProfilesRepository,
  ProjectsRepository,
  ReposRepository,
  SecretBox,
  TerminalsRepository,
  WorkspaceRunsRepository,
  WorkspacesRepository,
  WorkflowsRepository,
} from '@dwp/storage';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ActionRecord,
  CreateActionInput,
  CreateProjectInput,
  CreateProjectModuleInput,
  NewProjectAction,
  ProjectRecord,
  ProjectModuleRecord,
} from '@dwp/storage';
import { BackupService } from '../backup/service';
import { EnvironmentsService } from '../environments/service';
import { allowedChildEnvironment } from '../executions/environment';
import { ExecutionRunner } from '../executions/execution-runner';
import { LogStore } from '../executions/log-store';
import { ExecutionService, type ExecutionEvent } from '../executions/service';
import { ExternalEditorLauncher, type EditorCatalog } from '../files/editor';
import { FilesService } from '../files/service';
import { GitService, type GitServiceOptions } from '../git/service';
import { ReposService } from '../repos/service';
import { PortsService } from '../ports/service';
import { MonitoringService, type MonitoringServiceDeps } from '../monitoring/service';
import { NotificationsService, type NotificationEvent } from '../notifications/service';
import { ProcessesService } from '../processes/service';
import { ProfilesService } from '../profiles/service';
import { TerminalsService, type TerminalServiceEvent } from '../terminals/service';
import { WorkflowsService, type WorkflowEvent } from '../workflows/service';
import { WorkspacesService } from '../workspaces/service';
import type { WorkspaceDeltaEvent, WorkspaceEvent } from '../workspaces/types';
import { findForbiddenPathReason } from '../repos/paths';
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

export interface DuplicateProjectRequest {
  name: string;
  /** Existing directory the copy points at; must differ from the source project's path. */
  path: string;
  includeModules?: boolean;
  includeActions?: boolean;
  includeTags?: boolean;
  includeEnvProfileLink?: boolean;
}

export interface DuplicateSkipped {
  kind: 'project' | 'module' | 'action';
  name: string;
  reason: string;
}

export interface DuplicateProjectResult {
  project: ProjectRecord;
  modules: ProjectModuleRecord[];
  actions: ActionRecord[];
  skipped: DuplicateSkipped[];
}

export type ProjectDuplicateErrorCode = 'SAME_PATH' | 'NOT_A_DIRECTORY' | 'PATH_NOT_ALLOWED';

/** The target of a duplication is unusable (same folder as the source, not a folder, forbidden). */
export class ProjectDuplicateError extends Error {
  readonly code: ProjectDuplicateErrorCode;

  constructor(code: ProjectDuplicateErrorCode, message: string) {
    super(message);
    this.name = 'ProjectDuplicateError';
    this.code = code;
  }
}

export interface ProjectsServiceOptions {
  /** Folders (and everything below them) a duplicated project must not point at. */
  deniedPaths?: readonly string[];
  /** Needed to re-link the environment profile of actions (`includeEnvProfileLink`). */
  environments?: EnvironmentsRepository;
}

function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

export class ProjectsService {
  private readonly repository: ProjectsRepository;
  private readonly detector: ProjectDetector;
  private readonly options: ProjectsServiceOptions;

  constructor(
    repository: ProjectsRepository,
    detector: ProjectDetector,
    options: ProjectsServiceOptions = {},
  ) {
    this.repository = repository;
    this.detector = detector;
    this.options = options;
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

  /**
   * Copies the configuration record of a project (metadata, modules, actions) to a new record
   * for another existing directory, for example a clone or a worktree of the same repository.
   * Nothing on disk is created or changed and no execution history is copied. Directories are
   * mapped relative to the new path; modules, actions and the working directory whose
   * counterpart does not exist there are skipped (and reported), never stored as broken
   * references. Everything is written in one transaction.
   */
  async duplicateProject(
    sourceId: string,
    request: DuplicateProjectRequest,
  ): Promise<DuplicateProjectResult> {
    const source = this.repository.getProject(sourceId);
    if (!source) throw new ProjectNotFoundError(sourceId);

    const path = await realpath(request.path);
    if (!(await stat(path)).isDirectory()) {
      throw new ProjectDuplicateError(
        'NOT_A_DIRECTORY',
        `The duplicate must point at a folder: ${path}`,
      );
    }
    const forbidden = findForbiddenPathReason(path, {
      deniedPaths: this.options.deniedPaths ?? [],
    });
    if (forbidden) {
      throw new ProjectDuplicateError('PATH_NOT_ALLOWED', `${path} is ${forbidden}.`);
    }
    const sourcePath = await realpath(source.path).catch(() => source.path);
    if (path === source.path || path === sourcePath) {
      throw new ProjectDuplicateError(
        'SAME_PATH',
        'Duplicating a project record needs a different folder than the source project (for example a clone or worktree); a folder can have only one project record.',
      );
    }
    if (this.repository.hasProjectPath(path)) throw new ProjectPathConflictError(path);

    const includeModules = request.includeModules ?? true;
    const includeActions = request.includeActions ?? true;
    const includeTags = request.includeTags ?? true;
    const includeEnvProfileLink = request.includeEnvProfileLink ?? false;
    const skipped: DuplicateSkipped[] = [];

    /** The same location below the new path, when it exists there as a folder inside it. */
    const mapDirectory = async (directory: string): Promise<string | null> => {
      const rel = relative(source.path, resolve(source.path, directory));
      if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
      const target = resolve(path, rel);
      if (!(await isDirectory(target))) return null;
      const real = await realpath(target);
      return isInside(path, real) ? target : null;
    };

    let workingDirectory = path;
    if (resolve(source.workingDirectory) !== resolve(source.path)) {
      const mapped = await mapDirectory(source.workingDirectory);
      if (mapped === null) {
        skipped.push({
          kind: 'project',
          name: 'workingDirectory',
          reason: `Folder ${relative(source.path, source.workingDirectory)} does not exist in the new folder; the project root is used.`,
        });
      } else {
        workingDirectory = mapped;
      }
    }

    const modules: CreateProjectModuleInput[] = [];
    const moduleIndexById = new Map<string, number>();
    if (includeModules) {
      for (const module of this.repository.listModules(source.id)) {
        const mapped = await mapDirectory(module.path);
        if (mapped === null) {
          skipped.push({
            kind: 'module',
            name: module.name,
            reason: `Folder ${module.path} does not exist in the new folder.`,
          });
          continue;
        }
        moduleIndexById.set(module.id, modules.length);
        modules.push({
          name: module.name,
          // keeps the form of the original (relative to the project, or absolute)
          path: isAbsolute(module.path) ? mapped : relative(path, mapped) || '.',
          kind: module.kind,
          defaultPort: module.defaultPort,
        });
      }
    }

    const actions: NewProjectAction[] = [];
    const sourceActionIds: string[] = [];
    if (includeActions) {
      for (const action of this.repository.listActions(source.id)) {
        const mapped = await mapDirectory(action.workingDirectory);
        if (mapped === null) {
          skipped.push({
            kind: 'action',
            name: action.name,
            reason: `Working directory ${action.workingDirectory} has no counterpart in the new folder.`,
          });
          continue;
        }
        const moduleIndex =
          action.moduleId === null ? undefined : moduleIndexById.get(action.moduleId);
        sourceActionIds.push(action.id);
        actions.push({
          category: action.category,
          name: action.name,
          description: action.description,
          executable: action.executable,
          args: action.args,
          useShell: action.useShell,
          workingDirectory: mapped,
          timeoutMs: action.timeoutMs,
          maxAttempts: action.maxAttempts,
          port: action.port,
          ...(moduleIndex === undefined ? {} : { moduleIndex }),
        });
      }
    }

    const environments = this.options.environments;
    const created = this.repository.createProjectWithRelations(
      {
        name: request.name,
        path,
        description: source.description,
        projectType: source.projectType,
        language: source.language,
        framework: source.framework,
        workingDirectory,
        defaultPort: source.defaultPort,
        tags: includeTags ? source.tags : [],
      },
      modules,
      actions,
      !includeEnvProfileLink || !environments
        ? undefined
        : (records) => {
            records.actions.forEach((action, index) => {
              const sourceActionId = sourceActionIds[index];
              const profileId =
                sourceActionId === undefined
                  ? null
                  : environments.getSelectedProfileId(sourceActionId);
              if (profileId === null) return;
              environments.selectProfileForAction(action.id, profileId);
            });
          },
    );
    return { ...created, skipped };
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
  processes: ProcessesService;
  ports: PortsService;
  portBindings: PortBindingsRepository;
  environmentsRepository: EnvironmentsRepository;
  environments: EnvironmentsService;
  git: GitService;
  /** Registered Git repositories (independent of projects), `git init` and clone. */
  repos: ReposService;
  reposRepository: ReposRepository;
  workspacesRepository: WorkspacesRepository;
  workspaces: WorkspacesService;
  workflowsRepository: WorkflowsRepository;
  workflows: WorkflowsService;
  /** Project-scoped file browse/search/read/write with recoverable copies, and editor launching. */
  files: FilesService;
  /** Dashboard summaries and retained metrics (`start()` begins periodic sampling). */
  monitoring: MonitoringService;
  /** Event history and in-app notifications; fed by execution/workspace/workflow events. */
  notifications: NotificationsService;
  /** Schema-versioned configuration export, validation and confirmed snapshot restore. */
  backup: BackupService;
  /** Application profiles and external editor configuration (`profiles.catalog` feeds `files`). */
  profiles: ProfilesService;
  /**
   * Interactive terminals (profiles and PTY sessions). Call `terminals.close()` when the backend
   * shuts down: it stops every shell and releases the driver.
   */
  terminals: TerminalsService;
  /**
   * Run once at backend start (before listening), after the execution recovery done by
   * `createProjectsRuntime`: classifies processes left by a previous backend as orphan or lost.
   */
  reconcile(): Promise<{ orphans: number; lost: number }>;
}

/**
 * Runtime log retention: 8 MiB x 16 files keeps roughly one million typical output lines
 * (about 110 bytes each) per execution, at most 128 MiB of disk. `LogStore` itself keeps the
 * smaller 1 MiB x 5 defaults for embedders that do not choose.
 */
const DEFAULT_RUNTIME_LOG_BYTES_PER_FILE = 8 * 1024 * 1024;
const DEFAULT_RUNTIME_LOG_FILES = 16;

export interface ProjectsRuntimeOptions {
  /** Overrides the per-file size of execution output logs (default 8 MiB). */
  logMaxBytesPerFile?: number;
  /** Overrides how many log files are kept per execution (default 16). */
  logMaxFiles?: number;
  /** Directory for per-execution output logs (kept apart from relational metadata). */
  logDirectory: string;
  /** Maximum executions running at the same time. Default 4. */
  maxConcurrentExecutions?: number;
  /**
   * File holding the 32-byte key that encrypts secret environment values (created with mode 0600
   * on first use). Default: `secret.key` next to the database; in-memory databases get a random
   * key that lives only as long as the process.
   */
  secretKeyPath?: string;
  /** Overrides for the Git service (tests isolate git configuration or shorten timeouts). */
  git?: Omit<GitServiceOptions, 'projects' | 'repos'>;
  /** Receives every progress/state change of a repository clone job. */
  publishClone?: (job: CloneJobDto) => void;
  /** Upper bound for one clone (default 15 minutes); tests shorten it. */
  cloneTimeoutMs?: number;
  publish?: (event: ExecutionEvent) => void;
  /** Receives every change of a workspace start/stop run. */
  publishWorkspace?: (event: WorkspaceEvent) => void;
  /** Receives the fine-grained workspace changes (one member, the run header, live members). */
  publishWorkspaceDelta?: (event: WorkspaceDeltaEvent) => void;
  /** Receives workflow run and node state changes (the server forwards them to realtime). */
  publishWorkflow?: (event: WorkflowEvent) => void;
  /** Receives created/changed notifications (the server forwards them to realtime). */
  publishNotification?: (event: NotificationEvent) => void;
  /** Receives terminal output, state and exit events (the server forwards them to realtime). */
  publishTerminal?: (event: TerminalServiceEvent) => void;
  /** Terminal driver and shell detector. Default: the ones of this platform (tests inject others). */
  terminalHost?: PlatformTerminals;
  /** Terminal sessions that may run at once. Default 16. */
  maxTerminalSessions?: number;
  /** Overrides for monitoring (probe, thresholds, retention); tests inject fakes. */
  monitoring?: Partial<
    Pick<
      MonitoringServiceDeps,
      'system' | 'thresholds' | 'retentionMaxAgeMs' | 'retentionMaxSamples' | 'now' | 'onError'
    >
  >;
  /**
   * Directory for recoverable copies made before file writes (`<hash of path>/<timestamp>`).
   * Default: `file-backups` next to the database (next to the log directory for in-memory ones).
   */
  fileBackupDirectory?: string;
  /**
   * External editors for the file launcher. Default: the editors configured through `profiles`
   * (an unknown or unavailable editor reports `EDITOR_UNAVAILABLE`, never a substitute).
   */
  editorCatalog?: EditorCatalog;
  /**
   * Directory for configuration backups (`backup-*.json`, `pre-restore-*.json`). Default:
   * `backups` next to the database (next to the log directory for in-memory ones).
   */
  backupDirectory?: string;
  /**
   * Allow executions to run in a pseudo-terminal (`tty`). Default true. Off: starting or rerunning
   * a `tty` execution is refused (`TtyUnavailableError`) and no pseudo-terminal driver is created.
   */
  ttyEnabled?: boolean;
}

/**
 * Platforms without a terminal driver still run the rest of the portal: opening a terminal then
 * fails with `UnsupportedTerminalPlatformError` instead of failing startup.
 */
function platformTerminals(): PlatformTerminals {
  try {
    return createPlatformTerminals();
  } catch (error) {
    if (!(error instanceof UnsupportedTerminalPlatformError)) throw error;
    return {
      driver: {
        open: () => Promise.reject(error),
        dispose: () => Promise.resolve(),
      },
      shells: {
        detect: () => Promise.resolve([]),
        probe: () =>
          Promise.resolve({ available: false, resolvedPath: null, reason: 'executable_not_found' }),
      },
    };
  }
}

/**
 * Platforms without a process/port driver still run the rest of the portal: the inspectors then
 * reject with `UnsupportedPlatformError` when used (the API reports it) instead of failing startup.
 */
function platformInspectors(): { processes: ProcessInspector; ports: PortInspector } {
  try {
    return {
      processes: createProcessInspector(process.platform),
      ports: createPortInspector(process.platform),
    };
  } catch (error) {
    const fail = (): never => {
      throw error;
    };
    return {
      processes: {
        list: async () => fail(),
        get: async () => fail(),
        listTree: async () => fail(),
        verifyIdentity: async () => fail(),
      },
      ports: {
        inspectListeningPorts: async () => fail(),
        isAvailable: async () => fail(),
        listListeners: async () => fail(),
      },
    };
  }
}

export function createProjectsRuntime(
  databasePath: string,
  options: ProjectsRuntimeOptions,
): ProjectsRuntime {
  const database = openDatabase(databasePath);
  const repository = new ProjectsRepository(database);
  const reposRepository = new ReposRepository(database);
  const executionRepository = new ExecutionsRepository(database);
  const portBindings = new PortBindingsRepository(database);
  const secretBox =
    options.secretKeyPath === undefined && databasePath === ':memory:'
      ? new SecretBox(randomBytes(32))
      : SecretBox.fromKeyFile(options.secretKeyPath ?? join(dirname(databasePath), 'secret.key'));
  const environmentsRepository = new EnvironmentsRepository(database, secretBox);
  const environments = new EnvironmentsService({
    repository: environmentsRepository,
    hostEnvironment: allowedChildEnvironment,
  });
  const profiles = new ProfilesService({
    profiles: new ProfilesRepository(database),
    editors: new ExternalEditorsRepository(database),
  });
  const detector = new ProjectDetector(() => repository.listProjectPaths());
  const dataDirectory = databasePath === ':memory:' ? undefined : dirname(databasePath);
  const service = new ProjectsService(repository, detector, {
    environments: environmentsRepository,
    deniedPaths: [...(dataDirectory === undefined ? [] : [dataDirectory]), options.logDirectory],
  });

  const { processes: inspector, ports: portInspector } = platformInspectors();
  // Processes and executions need each other: the registry records what executions start, and
  // stopping a managed process goes through its execution. The closure breaks the cycle.
  const executionRef: { current: ExecutionService | undefined } = { current: undefined };
  const requireExecutions = (): ExecutionService => {
    if (!executionRef.current) throw new Error('Execution service is not initialised yet.');
    return executionRef.current;
  };
  const processes = new ProcessesService({
    inspector,
    terminator: new ProcessTerminator({ inspector }),
    registry: new ManagedProcessesRepository(database),
    active: () => (executionRef.current ? executionRef.current.activeProcesses() : []),
    stopExecution: (executionId) => requireExecutions().cancel(executionId),
  });
  // Workspace runs follow execution states; the service exists only after the execution service.
  const workspacesRef: { current: WorkspacesService | undefined } = { current: undefined };
  const notificationsRef: { current: NotificationsService | undefined } = { current: undefined };
  const executions = new ExecutionService({
    projects: repository,
    executions: executionRepository,
    runner: new ExecutionRunner(
      new CompositeProcessDriver(
        new NodeProcessDriver(),
        // Own pseudo-terminal driver (not the Terminals module's): an execution's sessions must not
        // count towards, or be killed with, the interactive terminals.
        options.ttyEnabled === false
          ? undefined
          : new PtyProcessDriver({ terminals: platformTerminals().driver }),
      ),
    ),
    ttyEnabled: options.ttyEnabled !== false,
    logStore: new LogStore(options.logDirectory, {
      maxBytesPerFile: options.logMaxBytesPerFile ?? DEFAULT_RUNTIME_LOG_BYTES_PER_FILE,
      maxFiles: options.logMaxFiles ?? DEFAULT_RUNTIME_LOG_FILES,
    }),
    scheduler: new ExecutionScheduler({ maxConcurrent: options.maxConcurrentExecutions ?? 4 }),
    processRegistry: processes,
    environment: allowedChildEnvironment,
    environments,
    publish: (event) => {
      try {
        workspacesRef.current?.handleExecutionEvent(event);
        // never throws: a notification problem must not break execution bookkeeping
        notificationsRef.current?.handleExecutionEvent(event);
      } finally {
        options.publish?.(event);
      }
    },
  });
  executionRef.current = executions;
  const workspacesRepository = new WorkspacesRepository(database);
  const eventsRepository = new EventsRepository(database);
  const notifications = new NotificationsService({
    events: eventsRepository,
    preferences: new NotificationPreferencesRepository(database),
    readOutput: async (executionId) => executions.readOutput(executionId),
    projectName: (projectId) => repository.getProject(projectId)?.name ?? null,
    workspaceName: (workspaceId) => workspacesRepository.getWorkspace(workspaceId)?.name ?? null,
    ...(options.publishNotification === undefined ? {} : { publish: options.publishNotification }),
  });
  notificationsRef.current = notifications;
  const workspaces = new WorkspacesService({
    repository: workspacesRepository,
    projects: repository,
    executions,
    runs: new WorkspaceRunsRepository(database),
    ...(options.publishWorkspaceDelta === undefined
      ? {}
      : { publishDelta: options.publishWorkspaceDelta }),
    audit: (entry) => {
      eventsRepository.insert({
        severity: 'info',
        type: entry.type,
        title:
          entry.type === 'workspace.node.skip'
            ? 'Workspace member skipped by hand'
            : 'Workspace member marked as succeeded by hand',
        workspaceId: entry.workspaceId,
        data: { runId: entry.runId, memberId: entry.memberId, reason: entry.reason },
      });
    },
    publish: (event) => {
      notifications.handleWorkspaceEvent(event);
      options.publishWorkspace?.(event);
    },
  });
  workspacesRef.current = workspaces;
  executions.recoverOnStartup();
  workspaces.recoverOnStartup();

  const workflowsRepository = new WorkflowsRepository(database);
  const workflows = new WorkflowsService({
    repository: workflowsRepository,
    executions,
    runner: new ExecutionRunner(new NodeProcessDriver()),
    projects: repository,
    environment: allowedChildEnvironment,
    publish: (event) => {
      notifications.handleWorkflowEvent(event);
      options.publishWorkflow?.(event);
    },
  });
  workflows.recoverOnStartup();

  const terminalHost = options.terminalHost ?? platformTerminals();
  const terminals = new TerminalsService({
    repository: new TerminalsRepository(database),
    projects: repository,
    driver: terminalHost.driver,
    shells: terminalHost.shells,
    ...(options.publishTerminal === undefined ? {} : { publish: options.publishTerminal }),
    ...(options.maxTerminalSessions === undefined
      ? {}
      : { maxSessions: options.maxTerminalSessions }),
  });
  terminals.recoverOnStartup();

  const files = new FilesService({
    projects: repository,
    guard: new FileSystemGuard({
      allowedRoots: () => repository.listProjectPaths(),
      backupDirectory:
        options.fileBackupDirectory ??
        join(dataDirectory ?? dirname(options.logDirectory), 'file-backups'),
      // Never expose the database, secret key or logs, even when a project directory contains them.
      deniedRoots: [
        ...(dataDirectory === undefined
          ? []
          : [
              databasePath,
              `${databasePath}-wal`,
              `${databasePath}-shm`,
              options.secretKeyPath ?? join(dataDirectory, 'secret.key'),
            ]),
        options.logDirectory,
      ],
    }),
    editor: new ExternalEditorLauncher({
      catalog: options.editorCatalog ?? profiles.catalog,
    }),
  });
  const ports = new PortsService({
    ports: portInspector,
    processes,
    bindings: portBindings,
    projects: repository,
  });
  const monitoring = new MonitoringService({
    projects: repository,
    executions,
    processes,
    ports,
    workspaces,
    events: eventsRepository,
    metrics: new MetricsRepository(database),
    firstError: (executionId) => notifications.firstErrorLocation(executionId),
    ...(options.monitoring ?? {}),
  });
  return {
    database,
    repository,
    service,
    executionRepository,
    executions,
    processes,
    ports,
    portBindings,
    environmentsRepository,
    environments,
    git: new GitService({ projects: repository, repos: reposRepository, ...(options.git ?? {}) }),
    repos: new ReposService({
      repos: reposRepository,
      projects: repository,
      projectService: service,
      ...(options.git?.git === undefined ? {} : { git: options.git.git }),
      deniedPaths: [...(dataDirectory === undefined ? [] : [dataDirectory]), options.logDirectory],
      ...(options.cloneTimeoutMs === undefined ? {} : { cloneTimeoutMs: options.cloneTimeoutMs }),
      ...(options.publishClone === undefined ? {} : { publish: options.publishClone }),
    }),
    reposRepository,
    workflowsRepository,
    workflows,
    files,
    workspacesRepository,
    workspaces,
    monitoring,
    notifications,
    backup: new BackupService({
      repository: new BackupsRepository(database, secretBox),
      backupDirectory:
        options.backupDirectory ?? join(dataDirectory ?? dirname(options.logDirectory), 'backups'),
    }),
    profiles,
    terminals,
    reconcile: async () => {
      const result = await processes.reconcileOnStartup();
      if (result.orphans > 0) {
        // surface what the previous backend left behind; once per orphan (deduplicated by identity)
        try {
          const { processes: listed } = await processes.list({ scope: 'portal', limit: 1000 });
          for (const entry of listed) {
            if (entry.status === 'orphan' && entry.rootPid === null) {
              notifications.handleProcessOrphan({
                pid: entry.pid,
                startTicks: entry.startTicks,
                command: entry.command,
                projectId: entry.projectId,
                executionId: entry.executionId,
              });
            }
          }
        } catch {
          // the orphans are still listed by the process inventory; the alert is best effort
        }
      }
      return result;
    },
  };
}
