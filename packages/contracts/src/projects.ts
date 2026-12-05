import { z } from 'zod';

const queryBoolean = z.enum(['true', 'false']).transform((value) => value === 'true');

export const ProjectListQuerySchema = z.object({
  search: z.string().optional(),
  language: z.string().optional(),
  favorite: queryBoolean.optional(),
  pinned: queryBoolean.optional(),
  includeArchived: queryBoolean.optional(),
  tag: z.string().optional(),
  sortBy: z.enum(['name', 'createdAt', 'updatedAt', 'favorite', 'pinned']).optional(),
  sortDirection: z.enum(['asc', 'desc']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const CreateProjectSchema = z.object({
  name: z.string().trim().min(1).max(200),
  path: z.string().trim().min(1).max(4096),
  description: z.string().max(4000).optional(),
  projectType: z.string().max(100).nullable().optional(),
  language: z.string().max(100).nullable().optional(),
  framework: z.string().max(100).nullable().optional(),
  workingDirectory: z.string().trim().min(1).max(4096).optional(),
  defaultPort: z.number().int().min(1).max(65535).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
});

export const UpdateProjectSchema = CreateProjectSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'At least one project field must be provided.',
);

export const ImportProjectSchema = z.object({
  path: z.string().trim().min(1).max(4096),
  accept: z.array(z.string().min(1).max(4096)).max(200),
});

/**
 * Duplicates a project record (metadata, modules, actions) for another existing directory. No
 * files are copied or created; `path` must differ from the source project's path.
 */
export const DuplicateProjectSchema = z.object({
  name: z.string().trim().min(1).max(200),
  path: z.string().trim().min(1).max(4096),
  includeModules: z.boolean().default(true),
  includeActions: z.boolean().default(true),
  includeTags: z.boolean().default(true),
  includeEnvProfileLink: z.boolean().default(false),
});

export const ProjectPathSchema = z.object({
  path: z.string().trim().min(1).max(4096),
});

export const ProjectFlagSchema = z.object({
  value: z.boolean(),
});

export const ProjectModuleSchema = z.object({
  name: z.string().trim().min(1).max(200),
  path: z.string().trim().min(1).max(4096),
  kind: z.string().trim().min(1).max(100),
  defaultPort: z.number().int().min(1).max(65535).nullable().optional(),
});

export const UpdateProjectModuleSchema = ProjectModuleSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  'At least one module field must be provided.',
);

export const ConfirmProjectDeleteSchema = z.object({
  confirm: z.literal(true),
});

export type ProjectListQuery = z.infer<typeof ProjectListQuerySchema>;
export type CreateProjectRequest = z.infer<typeof CreateProjectSchema>;
export type UpdateProjectRequest = z.infer<typeof UpdateProjectSchema>;
export type ImportProjectRequest = z.infer<typeof ImportProjectSchema>;
export type DuplicateProjectRequest = z.input<typeof DuplicateProjectSchema>;

export type ProjectActionCategory = 'build' | 'run' | 'test' | (string & {});

export interface ProjectDto {
  id: string;
  name: string;
  description: string;
  path: string;
  projectType: string | null;
  language: string | null;
  framework: string | null;
  workingDirectory: string;
  defaultPort: number | null;
  tags: string[];
  favorite: boolean;
  pinned: boolean;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

/** Action summary exposed on list items; never includes executable, args or cwd. */
export interface ProjectActionSummaryDto {
  id: string;
  category: ProjectActionCategory;
  name: string;
  /** Declared port, so the listing can run a port preflight before starting. */
  port: number | null;
}

export interface ProjectListItemDto extends ProjectDto {
  actions: ProjectActionSummaryDto[];
}

export interface ProjectModuleDto {
  id: string;
  projectId: string;
  name: string;
  path: string;
  kind: string;
  defaultPort: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectActionDto {
  id: string;
  projectId: string;
  moduleId: string | null;
  category: ProjectActionCategory;
  name: string;
  description: string;
  executable: string;
  args: string[];
  useShell: boolean;
  workingDirectory: string;
  /** Stop the process tree and report `timed_out` after this many ms; null = no timeout. */
  timeoutMs: number | null;
  /** Total attempts per execution (1 = no retry). */
  maxAttempts: number;
  /** TCP port the action is expected to listen on; null = none. */
  port: number | null;
  createdAt: number;
  updatedAt: number;
}

export type ProjectExecutionState = 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface ProjectExecutionDto {
  id: string;
  state: ProjectExecutionState;
  output: string[];
  exitCode: number | null;
  signal: string | null;
}

export interface SuggestedActionDto {
  id: string;
  category: 'build' | 'run' | 'test';
  name: string;
  executable: string;
  args: string[];
  workingDirectory: string;
  useShell: false;
}

export interface SuggestedModuleDto {
  id: string;
  name: string;
  path: string;
  kind: string;
}

export interface ProjectDetectionDto {
  status: 'ready' | 'unknown' | 'conflict' | 'duplicate';
  name: string;
  path: string;
  language: string | null;
  framework: string | null;
  actions: SuggestedActionDto[];
  modules: SuggestedModuleDto[];
  warnings: string[];
}

export interface ProjectImportDto {
  detection: ProjectDetectionDto;
  project: ProjectDto;
  modules: ProjectModuleDto[];
  actions: ProjectActionDto[];
}

/** Something that was not copied by a project duplication, with the reason. */
export interface ProjectDuplicateSkippedDto {
  kind: 'project' | 'module' | 'action';
  name: string;
  reason: string;
}

export interface ProjectDuplicateDto {
  project: ProjectDto;
  modules: ProjectModuleDto[];
  actions: ProjectActionDto[];
  skipped: ProjectDuplicateSkippedDto[];
}

/** Stable `details.errorCode` of the project routes. */
export const ProjectErrorCodeSchema = z.enum([
  'PROJECT_NOT_FOUND',
  'PROJECT_PATH_CONFLICT',
  'PROJECT_SAME_PATH',
  'PROJECT_PATH_NOT_ALLOWED',
  'PROJECT_IMPORT_INVALID_SELECTION',
  'PROJECT_IMPORT_CONFLICT',
]);
export type ProjectErrorCode = z.infer<typeof ProjectErrorCodeSchema>;
