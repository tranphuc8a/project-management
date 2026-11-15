import { ApiError, asJson, jsonRequest } from "./http";

/** contracts/git-api.md — shapes mirror backend/src/git/parsers.ts and service.ts. */

export interface StatusFile {
  path: string;
  origPath?: string;
  /** Git's X letter: "." unchanged, "M", "A", "D", "R", "C", "T"; "?" untracked. */
  index: string;
  /** Git's Y letter, same alphabet. */
  worktree: string;
  conflicted: boolean;
}

export type InProgress = "merge" | "rebase" | "cherry-pick" | "revert" | null;

export interface RepositoryStatus {
  root: string;
  branch: string | null;
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  operation: InProgress;
  files: StatusFile[];
}

export interface Commit {
  sha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorDate: string;
  subject: string;
  refs: string[];
}

export interface CommitFile {
  path: string;
  origPath?: string;
  status: string;
  additions: number | null;
  deletions: number | null;
  binary: boolean;
}

export interface CommitDetail extends Commit {
  /** The full message, subject included. */
  body: string;
  committerName: string;
  committerEmail: string;
  committerDate: string;
  files: CommitFile[];
}

export interface DiffLine {
  kind: "context" | "add" | "remove";
  oldNo?: number;
  newNo?: number;
  text: string;
}

export interface FileDiff {
  path: string;
  origPath?: string;
  binary: boolean;
  truncated: boolean;
  hunks: Array<{ header: string; oldStart: number; newStart: number; lines: DiffLine[] }>;
}

export interface Branch {
  name: string;
  remote: boolean;
  sha: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  current: boolean;
}

export interface Stash {
  index: number;
  message: string;
  branch: string | null;
  createdAt: string;
}

export interface Remote {
  name: string;
  fetchUrl: string | null;
  pushUrl: string | null;
}

export interface GitOperation {
  id: string;
  projectId: number | null;
  kind: string;
  state: "running" | "finished";
  outcome: "succeeded" | "failed" | "conflicts" | "cancelled" | null;
  output: string;
  conflicts: string[];
  clonedPath?: string;
  startedAt: string;
  endedAt: string | null;
}

/** What a destructive operation would discard (a `428` body). */
export interface WillLose {
  files?: string[];
  commits?: Commit[];
  branch?: string;
  stash?: Stash;
  remote?: string;
  expectedRemoteSha?: string;
}

export type Unavailable = { available: false; reason: "git-missing" | "git-too-old" | "not-a-repository"; message: string };

export function isUnavailable(value: unknown): value is Unavailable {
  return typeof value === "object" && value !== null && (value as { available?: unknown }).available === false;
}

/** The backend's "not available" answer (no Git, not a repository) as an error with its explanation. */
function available<T>(body: T | Unavailable): T {
  if (isUnavailable(body)) throw new ApiError(200, { ...body, error: body.message });
  return body;
}

async function read<T>(url: string): Promise<T> {
  return available(await asJson<T | Unavailable>(await fetch(url)));
}

const base = (projectId: number) => `/api/projects/${projectId}/git`;

export async function getRepository(projectId: number): Promise<{ available: true; status: RepositoryStatus } | Unavailable> {
  return asJson(await fetch(base(projectId)));
}

export const getLog = (projectId: number, skip: number, limit = 100) =>
  read<{ commits: Commit[]; hasMore: boolean }>(`${base(projectId)}/log?skip=${skip}&limit=${limit}`);
export const getCommit = (projectId: number, sha: string) => read<CommitDetail>(`${base(projectId)}/commits/${sha}`);
export const getDiff = (projectId: number, scope: "worktree" | "staged", path: string) =>
  read<FileDiff>(`${base(projectId)}/diff?scope=${scope}&path=${encodeURIComponent(path)}`);
export const getCommitDiff = (projectId: number, sha: string, path: string) =>
  read<FileDiff>(`${base(projectId)}/commits/${sha}/diff?path=${encodeURIComponent(path)}`);
export const getBranches = (projectId: number) => read<{ local: Branch[]; remote: Branch[] }>(`${base(projectId)}/branches`);
export const getStashes = (projectId: number) => read<Stash[]>(`${base(projectId)}/stashes`);
export const getRemotes = (projectId: number) => read<Remote[]>(`${base(projectId)}/remotes`);

export interface OperationResult {
  operation: GitOperation;
  status: RepositoryStatus;
}

/** A short operation; resolves when Git has finished. A `428` throws ApiError with `willLose`. */
export async function gitAction(
  projectId: number,
  method: "POST" | "PUT" | "DELETE",
  path: string,
  body?: Record<string, unknown>,
): Promise<OperationResult> {
  const init: RequestInit = method === "DELETE" ? { method } : jsonRequest(method, body ?? {});
  return available(await asJson<OperationResult | Unavailable>(await fetch(`${base(projectId)}${path}`, init)));
}

/** A long operation (fetch, pull, push); progress and the end arrive as `git.output` / `git.operation` events. */
export async function startGitOperation(projectId: number, path: string, body: Record<string, unknown> = {}): Promise<string> {
  const response = await fetch(`${base(projectId)}${path}`, jsonRequest("POST", body));
  return available(await asJson<{ operationId: string } | Unavailable>(response)).operationId;
}

export async function cloneRepository(input: { url: string; parentDirectory: string; folderName: string }): Promise<string> {
  return (await asJson<{ operationId: string }>(await fetch("/api/git/clone", jsonRequest("POST", input)))).operationId;
}

export async function cancelGitOperation(operationId: string): Promise<boolean> {
  return (await asJson<{ cancelled: boolean }>(await fetch(`/api/git/operations/${operationId}/cancel`, jsonRequest("POST")))).cancelled;
}

export function willLoseOf(error: unknown): WillLose | null {
  return error instanceof ApiError && error.status === 428 ? ((error.body.willLose as WillLose) ?? {}) : null;
}
