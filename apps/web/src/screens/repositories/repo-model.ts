import { formatDate } from '../../i18n';
import type {
  CloneJobDto,
  CloneRepoRequest,
  GitBranch,
  GitPullMode,
  GitRepoState,
  GitTag,
  RepoDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import type { RepoListParams } from '../../api/repos';
import { AUTH_HINT } from './git-model';

// Pure logic of the independent Repositories screens: client-side validation that mirrors the
// server rules (so mistakes are caught before a request), the clone job, the "remote and branch
// are always chosen" rule of fetch/pull/push, and the mapping of repository errors to words.

// --- Validation -----------------------------------------------------------------------------

export type Check = { ok: true } | { ok: false; reason: string };
const ok: Check = { ok: true };
const fail = (reason: string): Check => ({ ok: false, reason });

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** An absolute POSIX, Windows drive or UNC path; the server resolves it with realpath. */
export function validateRepoPath(value: string): Check {
  const path = value.trim();
  if (path === '') return fail('Nhập đường dẫn thư mục.');
  if (path.length > 4096) return fail('Đường dẫn quá dài (tối đa 4096 ký tự).');
  if (CONTROL.test(path)) return fail('Đường dẫn chứa ký tự điều khiển.');
  const absolute = path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\');
  if (!absolute) {
    return fail('Dùng đường dẫn tuyệt đối, ví dụ /home/dev/my-repo (không dùng ~ hoặc ./).');
  }
  if (path === '/' || /^[A-Za-z]:[\\/]?$/.test(path)) {
    return fail('Không thể đăng ký thư mục gốc của ổ đĩa.');
  }
  return ok;
}

export type GitUrlKind = 'https' | 'ssh' | 'scp' | 'file' | 'local';

export type GitUrlCheck =
  { ok: true; kind: GitUrlKind } | { ok: false; reason: string; kind: null };

const urlFail = (reason: string): GitUrlCheck => ({ ok: false, reason, kind: null });

/**
 * The same URL rules as the server (`INVALID_URL`): https, ssh, scp-like `user@host:path`, file
 * and absolute local paths; never credentials, helper transports (`ext::`) or options.
 */
export function validateGitUrl(value: string): GitUrlCheck {
  const url = value.trim();
  if (url === '') return urlFail('Nhập URL của repository.');
  if (url.length > 4096) return urlFail('URL quá dài (tối đa 4096 ký tự).');
  if (url.startsWith('-')) return urlFail('URL không được bắt đầu bằng "-".');
  if (/^(ext|fd|x)::/i.test(url)) return urlFail('Không hỗ trợ transport helper (ext::, fd::).');

  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(url);
  if (scheme) {
    const name = (scheme[1] as string).toLowerCase();
    if (name !== 'https' && name !== 'ssh' && name !== 'file') {
      return urlFail('Chỉ hỗ trợ https://, ssh:// và file://.');
    }
    if (/\s/.test(url) || CONTROL.test(url)) return urlFail('URL không được chứa khoảng trắng.');
    if (name === 'file') return { ok: true, kind: 'file' };
    const rest = url.slice(scheme[0].length);
    const authority = rest.split('/')[0] ?? '';
    const at = authority.lastIndexOf('@');
    const userinfo = at === -1 ? '' : authority.slice(0, at);
    const host = at === -1 ? authority : authority.slice(at + 1);
    if (host === '' || host.startsWith('-') || host.includes('%')) {
      return urlFail('Tên máy chủ trong URL không hợp lệ.');
    }
    if (userinfo.startsWith('-') || userinfo.includes('%')) {
      return urlFail('Tên người dùng trong URL không hợp lệ.');
    }
    if (userinfo.includes(':')) {
      return urlFail('URL không được chứa mật khẩu. Dùng ssh key hoặc credential helper.');
    }
    if (name === 'https' && userinfo !== '') {
      return urlFail('URL https không được chứa token/tên đăng nhập. Dùng credential helper.');
    }
    return { ok: true, kind: name === 'https' ? 'https' : 'ssh' };
  }

  if (url.startsWith('/') || /^[A-Za-z]:[\\/]/.test(url)) {
    return { ok: true, kind: 'local' };
  }
  if (url.startsWith('.') || url.startsWith('~')) {
    return urlFail('Đường dẫn cục bộ phải là đường dẫn tuyệt đối.');
  }
  if (/\s/.test(url) || CONTROL.test(url)) return urlFail('URL không được chứa khoảng trắng.');
  // scp-like: user@host:path
  const scp = /^(?:([^@/:\s]+)@)?([^@/:\s]+):(.+)$/.exec(url);
  if (scp) {
    const user = scp[1] ?? '';
    const host = scp[2] as string;
    if (host.startsWith('-') || user.startsWith('-') || host.includes('%') || user.includes('%')) {
      return urlFail('Tên máy chủ hoặc người dùng không hợp lệ.');
    }
    return { ok: true, kind: 'scp' };
  }
  return urlFail('Không nhận ra URL: dùng https://…, ssh://…, user@host:đường-dẫn hoặc file://….');
}

/** Folder name `git clone` would pick for a URL: the last path segment without `.git`. */
export function deriveDirectoryName(url: string): string {
  const trimmed = url.trim().replace(/[\\/]+$/, '');
  const last =
    trimmed
      .split(/[\\/:]/)
      .filter(Boolean)
      .pop() ?? '';
  return last.replace(/\.git$/i, '');
}

/** A single folder name: no separators, no `..`, not an option. */
export function validateDirectoryName(value: string): Check {
  const name = value.trim();
  if (name === '') return ok;
  if (name.length > 255) return fail('Tên thư mục quá dài (tối đa 255 ký tự).');
  if (/[\\/]/.test(name)) return fail('Tên thư mục không được chứa / hoặc \\.');
  if (name === '.' || name === '..') return fail('Tên thư mục không hợp lệ.');
  if (name.startsWith('-')) return fail('Tên thư mục không được bắt đầu bằng "-".');
  if (CONTROL.test(name)) return fail('Tên thư mục chứa ký tự điều khiển.');
  return ok;
}

/** A branch, tag or remote-branch name, by the rules of `git check-ref-format` that matter here. */
export function validateRefName(value: string, label = 'Tên'): Check {
  const name = value.trim();
  if (name === '') return fail(`Nhập ${label.toLowerCase()}.`);
  if (name.length > 255) return fail(`${label} quá dài (tối đa 255 ký tự).`);
  if (name.startsWith('-')) return fail(`${label} không được bắt đầu bằng "-".`);
  if (/\s/.test(name) || CONTROL.test(name)) return fail(`${label} không được chứa khoảng trắng.`);
  if (/[~^:?*[\\]/.test(name)) return fail(`${label} không được chứa ~ ^ : ? * [ hoặc \\.`);
  if (name.includes('..') || name.includes('@{'))
    return fail(`${label} không được chứa ".." hay "@{".`);
  if (name.startsWith('/') || name.endsWith('/') || name.includes('//')) {
    return fail(`${label} không được bắt đầu/kết thúc bằng "/" hoặc chứa "//".`);
  }
  if (name.endsWith('.') || name.endsWith('.lock') || name === '@') {
    return fail(`${label} không được kết thúc bằng "." hoặc ".lock".`);
  }
  if (name.split('/').some((part) => part.startsWith('.'))) {
    return fail(`Thành phần của ${label.toLowerCase()} không được bắt đầu bằng ".".`);
  }
  return ok;
}

export function validateRemoteName(value: string): Check {
  const name = value.trim();
  if (name === '') return fail('Nhập tên remote.');
  if (name.length > 255) return fail('Tên remote quá dài.');
  if (name.startsWith('-') || /\s/.test(name) || /[~^:?*[\\/]/.test(name)) {
    return fail('Tên remote không được chứa khoảng trắng, / hoặc ký tự đặc biệt.');
  }
  if (name.includes('..')) return fail('Tên remote không được chứa "..".');
  return ok;
}

/** A remote URL: same rules as clone, but optional (e.g. push URL). */
export function validateOptionalGitUrl(value: string): Check {
  if (value.trim() === '') return ok;
  const result = validateGitUrl(value);
  return result.ok ? ok : fail(result.reason);
}

export function parseDepth(
  value: string,
): { ok: true; depth: number | null } | { ok: false; reason: string } {
  const text = value.trim();
  if (text === '') return { ok: true, depth: null };
  if (!/^\d+$/.test(text)) return { ok: false, reason: 'Độ sâu (depth) phải là số nguyên dương.' };
  const depth = Number(text);
  if (depth < 1 || depth > 1_000_000)
    return { ok: false, reason: 'Độ sâu (depth) từ 1 đến 1.000.000.' };
  return { ok: true, depth };
}

/** Splits a tag field ("a, b  c") into unique, non-empty tags. */
export function parseTagInput(value: string): string[] {
  const seen = new Set<string>();
  for (const part of value.split(/[,\n]+/)) {
    const tag = part.trim();
    if (tag !== '' && tag.length <= 100) seen.add(tag);
  }
  return [...seen].slice(0, 50);
}

// --- Clone ----------------------------------------------------------------------------------

export type CloneForm = {
  url: string;
  parentDir: string;
  directoryName: string;
  branch: string;
  depth: string;
  name: string;
  asProject: boolean;
};

export const emptyCloneForm: CloneForm = {
  url: '',
  parentDir: '',
  directoryName: '',
  branch: '',
  depth: '',
  name: '',
  asProject: false,
};

export type CloneFormErrors = Partial<Record<keyof CloneForm, string>>;

export function validateCloneForm(form: CloneForm): CloneFormErrors {
  const errors: CloneFormErrors = {};
  const url = validateGitUrl(form.url);
  if (!url.ok) errors.url = url.reason;
  const parent = validateRepoPath(form.parentDir);
  if (!parent.ok) errors.parentDir = parent.reason;
  const directory = validateDirectoryName(form.directoryName);
  if (!directory.ok) errors.directoryName = directory.reason;
  if (form.branch.trim() !== '') {
    const branch = validateRefName(form.branch, 'Tên nhánh');
    if (!branch.ok) errors.branch = branch.reason;
  }
  const depth = parseDepth(form.depth);
  if (!depth.ok) errors.depth = depth.reason;
  return errors;
}

/** The request for the form, or `null` while it has errors. Empty optional fields are left out. */
export function buildCloneRequest(form: CloneForm): CloneRepoRequest | null {
  if (Object.keys(validateCloneForm(form)).length > 0) return null;
  const depth = parseDepth(form.depth);
  const request: CloneRepoRequest = { url: form.url.trim(), parentDir: form.parentDir.trim() };
  if (form.directoryName.trim()) request.directoryName = form.directoryName.trim();
  if (form.branch.trim()) request.branch = form.branch.trim();
  if (depth.ok && depth.depth !== null) request.depth = depth.depth;
  if (form.name.trim()) request.name = form.name.trim();
  if (form.asProject) request.asProject = {};
  return request;
}

/** Where the clone will land, shown before the request is made. */
export function cloneTargetPreview(form: CloneForm): string | null {
  const parent = form.parentDir.trim().replace(/[\\/]+$/, '');
  const folder = form.directoryName.trim() || deriveDirectoryName(form.url);
  if (parent === '' || folder === '') return null;
  return `${parent}/${folder}`;
}

export const isCloneActive = (job: Pick<CloneJobDto, 'state'>): boolean => job.state === 'running';

export type CloneProgressView = {
  /** 0-100, or `null` when git has not reported a percentage (show an indeterminate bar). */
  percent: number | null;
  label: string;
};

export function cloneProgressView(job: CloneJobDto): CloneProgressView {
  const { phase, percent, message } = job.progress;
  const clamped = percent === null ? null : Math.min(100, Math.max(0, Math.round(percent)));
  if (job.state === 'succeeded') return { percent: 100, label: 'Đã clone xong' };
  if (job.state === 'cancelled') return { percent: clamped, label: 'Đã hủy' };
  if (job.state === 'failed') return { percent: clamped, label: 'Clone thất bại' };
  if (!phase && !message) return { percent: null, label: 'Đang khởi động git clone…' };
  const base = phase ?? message ?? 'Đang clone';
  return { percent: clamped, label: clamped === null ? base : `${base}: ${clamped}%` };
}

/**
 * Extra text of a running clone, or `null` when it only repeats the label ("Receiving objects: 70%"
 * as phase and again as message). What remains after a repeated prefix (e.g. "(7/10)") is kept.
 */
export function cloneProgressDetail(job: CloneJobDto): string | null {
  const { phase, message } = job.progress;
  if (!message) return null;
  const norm = (text: string) => text.replace(/\s+/g, ' ').trim();
  const text = norm(message);
  const label = norm(cloneProgressView(job).label);
  if (text === label || (phase !== null && text === norm(phase))) return null;
  if (text.startsWith(label)) return text.slice(label.length).trim() || null;
  if (phase !== null && text.startsWith(norm(phase))) {
    const rest = text
      .slice(norm(phase).length)
      .replace(/^:?\s*\d+%\s*/, '')
      .trim();
    return rest || null;
  }
  return text;
}

// --- Errors ---------------------------------------------------------------------------------

export type RepoFailure = {
  title: string;
  description: string;
  /** What the user can do about it. */
  hint: string | null;
  /** Git's own (credential-masked) output. */
  stderr: string | null;
};

/** Words for the domain codes of the repository registry and the clone job. */
export function describeRepoCode(
  code: string | null,
  fallback: string,
  stderr: string | null = null,
): RepoFailure {
  const out = (title: string, description: string, hint: string | null = null): RepoFailure => ({
    title,
    description,
    hint,
    stderr,
  });
  switch (code) {
    case 'AUTH_FAILED':
      return out(
        'Remote từ chối xác thực',
        'Máy chủ git từ chối thông tin xác thực mà máy này đang có.',
        AUTH_HINT,
      );
    case 'REMOTE_UNREACHABLE':
      return out(
        'Không kết nối được remote',
        'Không phân giải được máy chủ, không kết nối được, remote không tồn tại hoặc lỗi TLS.',
        'Kiểm tra URL và kết nối mạng, rồi thử lại.',
      );
    case 'TIMEOUT':
      return out(
        'Quá thời gian chờ',
        'Máy chủ không phản hồi kịp nên thao tác đã bị dừng.',
        'Kiểm tra mạng/remote rồi thử lại (clone lớn có thể dùng depth nhỏ).',
      );
    case 'INVALID_URL':
      return out(
        'URL không hợp lệ hoặc không an toàn',
        'Chỉ nhận https://, ssh://, user@host:đường-dẫn, file:// hoặc đường dẫn cục bộ tuyệt đối.',
        'Bỏ mật khẩu/token khỏi URL: portal không lưu thông tin xác thực. ' + AUTH_HINT,
      );
    case 'TARGET_EXISTS':
      return out(
        'Thư mục đích đã tồn tại',
        'Thư mục đích không rỗng, là một file hoặc đã được đăng ký làm repository.',
        'Đổi tên thư mục đích hoặc chọn thư mục cha khác.',
      );
    case 'ALREADY_A_REPOSITORY':
      return out(
        'Thư mục đã là repository Git',
        'Không ghi đè một repository có sẵn; git init bị bỏ qua.',
      );
    case 'REPO_PATH_CONFLICT':
      return out(
        'Thư mục này đã được đăng ký',
        'Mỗi thư mục chỉ xuất hiện một lần trong danh sách repository.',
        'Tìm repository đó trong danh sách.',
      );
    case 'REPO_PATH_NOT_ALLOWED':
      return out(
        'Đường dẫn không được phép',
        'Thư mục gốc, thư mục hệ thống, thư mục home, kho khóa (~/.ssh, ~/.aws…) và thư mục dữ liệu của portal không thể đăng ký.',
        'Chọn một thư mục dự án cụ thể.',
      );
    case 'REPO_PATH_INVALID':
      return out(
        'Đường dẫn không hợp lệ',
        'Thư mục không tồn tại hoặc không phải thư mục.',
        'Kiểm tra đường dẫn tuyệt đối (phân biệt hoa/thường).',
      );
    case 'REPO_NOT_FOUND':
      return out(
        'Không tìm thấy repository',
        'Repository này đã bị xóa khỏi danh sách hoặc không tồn tại.',
        'Quay lại danh sách repository.',
      );
    case 'CLONE_JOB_NOT_FOUND':
      return out(
        'Không còn thông tin tiến độ clone',
        'Job clone không còn trong bộ nhớ của máy chủ (có thể đã khởi động lại).',
        'Kiểm tra danh sách repository: nếu clone đã xong, repository vẫn nằm ở đó.',
      );
    case 'CANCELLED':
      return out('Đã hủy clone', 'Thư mục đã tạo dở được dọn dẹp.');
    case 'GIT_UNAVAILABLE':
      return out(
        'Không chạy được git',
        'Máy chủ không tìm thấy hoặc không chạy được lệnh git.',
        'Kiểm tra git đã được cài đặt.',
      );
    default:
      return out('Thao tác thất bại', fallback);
  }
}

/** Failure of a request to the repository registry. */
export function describeRepoError(error: unknown): RepoFailure {
  if (!(error instanceof ApiClientError)) {
    return describeRepoCode(null, error instanceof Error ? error.message : 'Không rõ nguyên nhân.');
  }
  const code = typeof error.details?.errorCode === 'string' ? error.details.errorCode : null;
  const stderr = typeof error.details?.stderr === 'string' ? error.details.stderr.trim() : '';
  return describeRepoCode(code, error.message, stderr || null);
}

/** Failure recorded in a finished clone job. */
export function describeCloneJobError(job: Pick<CloneJobDto, 'error'>): RepoFailure | null {
  if (!job.error) return null;
  return describeRepoCode(job.error.code, job.error.message, job.error.stderr?.trim() || null);
}

// --- Repository list ------------------------------------------------------------------------

export type RepoKind = 'git' | 'plain' | 'missing';

export function repoKind(repo: Pick<RepoDto, 'isGit' | 'exists'>): RepoKind {
  if (!repo.exists) return 'missing';
  return repo.isGit ? 'git' : 'plain';
}

export const repoKindLabels: Record<RepoKind, string> = {
  git: 'Git',
  plain: 'Không phải git',
  missing: 'Thiếu thư mục',
};

export type IsGitFilter = 'all' | 'git' | 'plain';

export function parseIsGitFilter(value: string): IsGitFilter {
  return value === 'git' || value === 'plain' ? value : 'all';
}

/** Query of `GET /repos` for the list state. `page` is 1-based. */
export function repoListParams(input: {
  search: string;
  isGit: IsGitFilter;
  tag: string;
  page: number;
  pageSize: number;
}): RepoListParams {
  const params: RepoListParams = {
    limit: input.pageSize,
    offset: Math.max(0, input.page - 1) * input.pageSize,
  };
  if (input.search.trim()) params.query = input.search.trim();
  if (input.isGit !== 'all') params.isGit = input.isGit === 'git';
  if (input.tag.trim()) params.tag = input.tag.trim();
  return params;
}

export function lastPageOf(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}

export { projectFromSearch } from './repositories-page';

export function repoPath(id: string, tab?: string): string {
  const base = `/repositories/${encodeURIComponent(id)}`;
  return tab && tab !== 'changes' ? `${base}?tab=${encodeURIComponent(tab)}` : base;
}

/** Id in `/repositories/:id`, or `null` for the list. */
export function repoIdFromPath(pathname: string): string | null {
  const prefix = '/repositories/';
  if (!pathname.startsWith(prefix)) return null;
  const id = pathname.slice(prefix.length).split('/')[0] ?? '';
  if (id === '') return null;
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

// --- Fetch, pull and push: the remote and branch are always chosen ----------------------------

export type SyncKind = 'fetch' | 'pull' | 'push';

export type SyncSelection = {
  remote: string | null;
  branch: string | null;
  pullMode: GitPullMode;
  setUpstream: boolean;
  tags: boolean;
  prune: boolean;
};

export const emptySyncSelection: SyncSelection = {
  remote: null,
  branch: null,
  pullMode: 'ff-only',
  setUpstream: false,
  tags: false,
  prune: false,
};

/** Why the operation cannot run yet; `null` when it can. There is no default remote or branch. */
export function syncBlocker(kind: SyncKind, selection: SyncSelection): string | null {
  if (!selection.remote) return 'Chọn remote.';
  if (kind !== 'fetch' && !selection.branch) return 'Chọn nhánh.';
  return null;
}

export type SyncRequest =
  | { kind: 'fetch'; input: { remote: string; branch?: string; tags: boolean; prune: boolean } }
  | { kind: 'pull'; input: { remote: string; branch: string; mode: GitPullMode } }
  | {
      kind: 'push';
      input: { remote: string; branch: string; setUpstream: boolean; tags: boolean };
    };

/** The request to send, or `null` while a remote or branch is missing. Rebase needs a token. */
export function buildSyncRequest(kind: SyncKind, selection: SyncSelection): SyncRequest | null {
  if (syncBlocker(kind, selection) !== null || !selection.remote) return null;
  const remote = selection.remote;
  if (kind === 'fetch') {
    return {
      kind,
      input: {
        remote,
        ...(selection.branch ? { branch: selection.branch } : {}),
        tags: selection.tags,
        prune: selection.prune,
      },
    };
  }
  if (!selection.branch) return null;
  if (kind === 'pull') {
    return { kind, input: { remote, branch: selection.branch, mode: selection.pullMode } };
  }
  return {
    kind,
    input: {
      remote,
      branch: selection.branch,
      setUpstream: selection.setUpstream,
      tags: selection.tags,
    },
  };
}

export const pullModeLabels: Record<GitPullMode, string> = {
  'ff-only': 'Chỉ fast-forward (an toàn, không tạo commit)',
  merge: 'Merge (có thể tạo merge commit hoặc xung đột)',
  rebase: 'Rebase (viết lại commit local, cần xác nhận)',
};

/** Branch names of one remote as the remote knows them (`origin/main` -> `main`). */
export function remoteBranchNames(branches: readonly GitBranch[], remote: string | null): string[] {
  if (!remote) return [];
  const prefix = `${remote}/`;
  const names = branches
    .filter((branch) => branch.kind === 'remote' && branch.name.startsWith(prefix))
    .map((branch) => branch.name.slice(prefix.length))
    .filter((name) => name !== '' && name !== 'HEAD');
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

export function localBranchNames(branches: readonly GitBranch[]): string[] {
  return branches
    .filter((branch) => branch.kind === 'local')
    .map((branch) => branch.name)
    .sort((a, b) => a.localeCompare(b));
}

/** Options of a branch Select, plus the typed text as a choice when it is not listed. */
export function branchOptions(
  known: readonly string[],
  typed: string,
): Array<{ value: string; label: string }> {
  const options = known.map((name) => ({ value: name, label: name }));
  const text = typed.trim();
  if (text !== '' && !known.includes(text) && validateRefName(text, 'Tên nhánh').ok) {
    options.push({ value: text, label: `Dùng nhánh "${text}"` });
  }
  return options;
}

/** ahead/behind of a local branch against its upstream, as one sentence. */
export function branchSyncLabel(branch: Pick<GitBranch, 'upstream' | 'ahead' | 'behind' | 'gone'>) {
  if (branch.gone) return 'upstream đã mất trên remote';
  if (!branch.upstream) return 'chưa có upstream';
  if (branch.ahead === 0 && branch.behind === 0) return `đồng bộ với ${branch.upstream}`;
  const parts: string[] = [];
  if (branch.ahead > 0) parts.push(`đi trước ${branch.ahead}`);
  if (branch.behind > 0) parts.push(`phía sau ${branch.behind}`);
  return `${parts.join(', ')} so với ${branch.upstream}`;
}

// --- Tags -----------------------------------------------------------------------------------

export type TagForm = { name: string; ref: string; message: string; annotated: boolean };

export function validateTagForm(form: TagForm): { name?: string; ref?: string; message?: string } {
  const errors: { name?: string; ref?: string; message?: string } = {};
  const name = validateRefName(form.name, 'Tên tag');
  if (!name.ok) errors.name = name.reason;
  if (form.ref.trim() !== '') {
    const ref = validateRefName(form.ref, 'Tham chiếu');
    if (!ref.ok) errors.ref = ref.reason;
  }
  if (form.annotated && form.message.trim() === '') {
    errors.message = 'Tag annotated cần thông điệp.';
  }
  return errors;
}

/** Annotated when it has a message, lightweight otherwise (the server decides by `message`). */
export function buildTagRequest(form: TagForm): { name: string; ref?: string; message?: string } {
  return {
    name: form.name.trim(),
    ...(form.ref.trim() ? { ref: form.ref.trim() } : {}),
    ...(form.annotated && form.message.trim() ? { message: form.message.trim() } : {}),
  };
}

export const tagKindLabel = (tag: Pick<GitTag, 'annotated'>): string =>
  tag.annotated ? 'Annotated' : 'Nhẹ (lightweight)';

export function formatTagTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDate(date);
}

// --- Clone jobs on the list screen -------------------------------------------------------------

/** How long a finished job stays on the list screen unless the user dismisses it. */
export const FINISHED_JOB_VISIBLE_MS = 10 * 60_000;

/** Running jobs always; finished ones for a while and until dismissed. Newest first. */
export function visibleCloneJobs(
  jobs: readonly CloneJobDto[],
  now: number,
  dismissed: ReadonlySet<string>,
): CloneJobDto[] {
  return jobs
    .filter((job) => {
      if (job.state === 'running') return true;
      if (dismissed.has(job.id)) return false;
      return job.finishedAt !== null && now - job.finishedAt <= FINISHED_JOB_VISIBLE_MS;
    })
    .sort((a, b) => b.startedAt - a.startedAt);
}

/** The Git target of an independent repository. */
export const repoTarget = (id: string): { kind: 'repo'; id: string } => ({ kind: 'repo', id });

// --- Repository state (merge, rebase... in progress) --------------------------------------------

export type InProgressView = {
  title: string;
  description: string;
  /** Whether unresolved conflicts remain (the conflicts tab is the way out). */
  conflicted: boolean;
};

const stateNames: Record<string, string> = {
  merging: 'merge',
  rebasing: 'rebase',
  'cherry-picking': 'cherry-pick',
  reverting: 'revert',
  bisecting: 'bisect',
};

/** What the repository is in the middle of, or `null` when it is idle (or the state is unknown). */
export function describeRepoState(
  state: Pick<GitRepoState, 'state' | 'conflicted' | 'step' | 'total'> | null | undefined,
): InProgressView | null {
  if (!state || state.state === 'idle') return null;
  const name = stateNames[state.state] ?? state.state;
  const progress =
    state.step !== null && state.total !== null ? ` (bước ${state.step}/${state.total})` : '';
  return {
    title: `Repository đang ${name} dở${progress}`,
    description: state.conflicted
      ? 'Còn file xung đột. Giải quyết xung đột rồi tiếp tục, bỏ qua hoặc hủy thao tác. Các thao tác ghi làm đổi lịch sử bị chặn cho tới lúc đó.'
      : 'Thao tác chưa kết thúc: tiếp tục, bỏ qua hoặc hủy thao tác. Các thao tác ghi làm đổi lịch sử bị chặn cho tới lúc đó.',
    conflicted: state.conflicted,
  };
}
