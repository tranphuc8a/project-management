import { z } from 'zod';

/**
 * Git repositories registered with the portal, independent of projects. A repository is a
 * directory (usually, but not necessarily, a Git working tree) that the user wants to manage Git
 * for; a project may or may not use the same directory.
 */

export const RepoErrorCodeSchema = z.enum([
  'REPO_NOT_FOUND',
  /** The directory is already registered (paths are compared after `realpath`). */
  'REPO_PATH_CONFLICT',
  /** `/`, system folders, the home directory itself or the portal's own data directory. */
  'REPO_PATH_NOT_ALLOWED',
  /** The path does not exist or is not a directory. */
  'REPO_PATH_INVALID',
  'CLONE_JOB_NOT_FOUND',
]);
export type RepoErrorCode = z.infer<typeof RepoErrorCodeSchema>;

const queryBoolean = z.enum(['true', 'false']).transform((value) => value === 'true');
const TagsSchema = z.array(z.string().trim().min(1).max(100)).max(50);

export const RepoIdParamsSchema = z.object({ id: z.string().min(1).max(200) });

export const RepoListQuerySchema = z.object({
  /** Free text matched against name, path and description. */
  query: z.string().trim().max(200).optional(),
  isGit: queryBoolean.optional(),
  tag: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
export type RepoListQuery = z.infer<typeof RepoListQuerySchema>;

/** Registers an existing directory. It does not have to be a Git repository yet. */
export const RegisterRepoSchema = z.object({
  path: z.string().trim().min(1).max(4096),
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(4000).optional(),
  tags: TagsSchema.optional(),
});
export type RegisterRepoRequest = z.infer<typeof RegisterRepoSchema>;

export const UpdateRepoSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(4000).optional(),
    tags: TagsSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to update.' });
export type UpdateRepoRequest = z.infer<typeof UpdateRepoSchema>;

const BranchNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((value) => !value.startsWith('-'), { message: 'Branch names cannot start with "-".' });

/** Body of `POST /repos/:id/init`. */
export const InitRepoSchema = z.object({ initialBranch: BranchNameSchema.optional() });
export type InitRepoRequest = z.infer<typeof InitRepoSchema>;

/** Body of `POST /repos/init`: registers `path` (when new) and runs `git init` in it. */
export const InitRepoAtPathSchema = RegisterRepoSchema.extend({
  initialBranch: BranchNameSchema.optional(),
});
export type InitRepoAtPathRequest = z.infer<typeof InitRepoAtPathSchema>;

export const CloneAsProjectSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  tags: TagsSchema.optional(),
});

/**
 * Body of `POST /repos/clone`. `url` may be `https://`, `ssh://`, `user@host:path` (scp-like),
 * `file://` or an absolute local path; credentials embedded in the URL are refused. Authentication
 * uses what the machine already has (ssh-agent, credential helper); the portal never asks for or
 * stores a password or token, and git never prompts.
 */
export const CloneRepoSchema = z.object({
  url: z.string().trim().min(1).max(4096),
  /** Existing directory that will contain the clone. */
  parentDir: z.string().trim().min(1).max(4096),
  /** Folder name for the clone; default: derived from the URL. */
  directoryName: z.string().trim().min(1).max(255).optional(),
  branch: BranchNameSchema.optional(),
  /** Shallow clone depth. */
  depth: z.number().int().min(1).max(1_000_000).optional(),
  /** Display name of the registered repository. */
  name: z.string().trim().min(1).max(200).optional(),
  tags: TagsSchema.optional(),
  /** Also register the clone as a project. */
  asProject: CloneAsProjectSchema.optional(),
});
export type CloneRepoRequest = z.infer<typeof CloneRepoSchema>;

export interface RepoProjectLinkDto {
  id: string;
  name: string;
}

export interface RepoDto {
  id: string;
  name: string;
  /** Absolute, after `realpath`. */
  path: string;
  /** Whether the directory was a Git working-tree root at registration or the last refresh. */
  isGit: boolean;
  tags: string[];
  description: string;
  createdAt: number;
  updatedAt: number;
  /** When `isGit` was last evaluated. */
  lastCheckedAt: number | null;
  /** Whether the directory exists right now (computed on every read). */
  exists: boolean;
  /** Projects whose path is this directory. */
  projects: RepoProjectLinkDto[];
}

export interface RepoListDto {
  data: RepoDto[];
  /** Offset for the next page, or `null`. */
  nextCursor: string | null;
  /** Number of repositories matching the filters, ignoring paging. */
  total: number;
}

export type CloneJobState = 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface CloneProgressDto {
  /** git's own phase label, for example `Receiving objects`; `null` before the first report. */
  phase: string | null;
  /** 0-100 within the phase; `null` when git did not report a percentage. */
  percent: number | null;
  /** Last progress line from git (credential-masked). */
  message: string | null;
}

export interface CloneJobErrorDto {
  /** A `GitErrorCode` or `RepoErrorCode`. */
  code: string;
  message: string;
  stderr?: string;
}

export interface CloneJobDto {
  id: string;
  state: CloneJobState;
  /** Credential-masked. */
  url: string;
  targetPath: string;
  branch: string | null;
  depth: number | null;
  progress: CloneProgressDto;
  startedAt: number;
  finishedAt: number | null;
  error: CloneJobErrorDto | null;
  /** Set once the clone succeeded and was registered. */
  repo: RepoDto | null;
  /** Set when `asProject` was requested and the project was created. */
  project: { id: string; name: string } | null;
  /** The clone worked but creating the project failed. */
  projectError: string | null;
}
