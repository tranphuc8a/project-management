import type {
  AddWorkspaceMemberRequest,
  ExecutionStateDto,
  RealtimeEnvelope,
  StartWorkspaceRequest,
  UpdateWorkspaceMemberRequest,
  WorkspaceDependencyDto,
  WorkspaceMemberDto,
  WorkspaceMemberLiveStateDto,
  WorkspaceMemberReadiness,
  WorkspaceMemberStateDto,
  WorkspaceReadinessIssueDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
  WorkspaceRunOperationDto,
  WorkspaceRunStatusDto,
  WorkspaceStatusDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import type { StatusKind } from '../../design-system';
import { cycleText, errorDomainCode } from '../environments/env-model';
import { stateLabel } from '../executions/execution-state';

// Pure logic of the Workspaces screens (layers, display states, summaries, run snapshots, member
// form <-> request, error mapping), kept apart from the components for unit tests.

export const MAX_KEPT_RUNS = 50;

// --- Display states -----------------------------------------------------------------------

/** A label (always text) plus the shared `StatusTag` collection/key that supplies icon and color. */
export type StateDisplay = { kind: StatusKind; state: string; label: string };

const memberStates: Record<WorkspaceMemberStateDto, StateDisplay> = {
  pending: { kind: 'execution', state: 'Pending', label: 'Chờ khởi động' },
  starting: { kind: 'execution', state: 'Starting', label: 'Đang khởi động' },
  running: { kind: 'execution', state: 'Running', label: 'Đang chạy' },
  succeeded: { kind: 'execution', state: 'Succeeded', label: 'Đã hoàn tất' },
  failed: { kind: 'execution', state: 'Failed', label: 'Thất bại' },
  blocked: { kind: 'service', state: 'Blocked', label: 'Bị chặn' },
  skipped: { kind: 'service', state: 'Stopped', label: 'Bỏ qua' },
  stopping: { kind: 'process', state: 'Stopping', label: 'Đang dừng' },
  stopped: { kind: 'process', state: 'Stopped', label: 'Đã dừng' },
};

export const MEMBER_STATES = Object.keys(memberStates) as WorkspaceMemberStateDto[];

export function memberStateDisplay(state: WorkspaceMemberStateDto): StateDisplay {
  return memberStates[state] ?? { kind: 'service', state: 'Unknown', label: String(state) };
}

const runStatuses: Record<WorkspaceRunStatusDto, StateDisplay> = {
  in_progress: { kind: 'execution', state: 'Starting', label: 'Đang thực hiện' },
  completed: { kind: 'execution', state: 'Succeeded', label: 'Hoàn tất' },
  partial: { kind: 'service', state: 'Degraded', label: 'Một phần thành công' },
  failed: { kind: 'execution', state: 'Failed', label: 'Thất bại' },
  cancelled: { kind: 'execution', state: 'Cancelled', label: 'Đã hủy' },
};

export function runStatusDisplay(status: WorkspaceRunStatusDto): StateDisplay {
  return runStatuses[status] ?? { kind: 'service', state: 'Unknown', label: String(status) };
}

const liveStates: Record<WorkspaceMemberLiveStateDto, StateDisplay> = {
  unconfigured: { kind: 'service', state: 'Unknown', label: 'Chưa cấu hình' },
  idle: { kind: 'service', state: 'Stopped', label: 'Chưa chạy' },
  starting: { kind: 'execution', state: 'Starting', label: 'Đang khởi động' },
  running: { kind: 'execution', state: 'Running', label: 'Đang chạy' },
};

export function liveStateDisplay(state: WorkspaceMemberLiveStateDto): StateDisplay {
  return liveStates[state] ?? { kind: 'service', state: 'Unknown', label: String(state) };
}

export function operationLabel(operation: WorkspaceRunOperationDto): string {
  return operation === 'start' ? 'Khởi động' : 'Dừng';
}

export function isRunActive(run: Pick<WorkspaceRunDto, 'status'> | undefined | null): boolean {
  return run?.status === 'in_progress';
}

// --- Layers -------------------------------------------------------------------------------

export type LayerGroup<T> = { index: number; items: T[] };

/**
 * Arranges items by start layer (dependencies first). Items the layers do not mention (a member
 * added after the graph was read) form a trailing group so nothing silently disappears.
 */
export function groupByLayer<T>(
  items: readonly T[],
  layers: readonly (readonly string[])[],
  idOf: (item: T) => string,
): LayerGroup<T>[] {
  const byId = new Map(items.map((item) => [idOf(item), item]));
  const placed = new Set<string>();
  const groups: LayerGroup<T>[] = [];
  layers.forEach((layer, index) => {
    const row: T[] = [];
    for (const id of layer) {
      const item = byId.get(id);
      if (item !== undefined && !placed.has(id)) {
        row.push(item);
        placed.add(id);
      }
    }
    if (row.length > 0) groups.push({ index, items: row });
  });
  const rest = items.filter((item) => !placed.has(idOf(item)));
  if (rest.length > 0) groups.push({ index: layers.length, items: rest });
  return groups;
}

/** Run members grouped by the `layer` the server assigned (ascending). */
export function groupRunMembersByLayer(
  members: readonly WorkspaceRunMemberDto[],
): LayerGroup<WorkspaceRunMemberDto>[] {
  const layers = new Map<number, WorkspaceRunMemberDto[]>();
  for (const member of members) {
    const list = layers.get(member.layer) ?? [];
    list.push(member);
    layers.set(member.layer, list);
  }
  return [...layers.entries()]
    .sort(([left], [right]) => left - right)
    .map(([index, items]) => ({ index, items }));
}

export function dependenciesOf(
  memberId: string,
  dependencies: readonly Pick<WorkspaceDependencyDto, 'memberId' | 'dependsOnMemberId'>[],
): string[] {
  return dependencies.filter((edge) => edge.memberId === memberId).map((e) => e.dependsOnMemberId);
}

export function dependentsOf(
  memberId: string,
  dependencies: readonly Pick<WorkspaceDependencyDto, 'memberId' | 'dependsOnMemberId'>[],
): string[] {
  return dependencies.filter((edge) => edge.dependsOnMemberId === memberId).map((e) => e.memberId);
}

/** Edges to add and remove to turn the current dependency set of a member into `next`. */
export function diffDependencies(
  current: readonly string[],
  next: readonly string[],
): { add: string[]; remove: string[] } {
  const before = new Set(current);
  const after = new Set(next);
  return {
    add: [...after].filter((id) => !before.has(id)),
    remove: [...before].filter((id) => !after.has(id)),
  };
}

export function layerTitle(index: number, total: number): string {
  if (total <= 1) return 'Lớp 1 · khởi động cùng lúc';
  if (index === 0) return 'Lớp 1 · khởi động trước';
  return `Lớp ${index + 1} · sau lớp ${index}`;
}

// --- Summaries ----------------------------------------------------------------------------

export type WorkspaceSummaryKey =
  'empty' | 'unconfigured' | 'busy' | 'stopped' | 'starting' | 'partial' | 'running';

export type WorkspaceSummary = StateDisplay & {
  key: WorkspaceSummaryKey;
  running: number;
  total: number;
};

/** Overall state derived from `GET /workspaces/:id/status` (never stored). */
export function summarizeWorkspace(
  status: WorkspaceStatusDto | undefined,
): WorkspaceSummary | null {
  if (!status) return null;
  const total = status.members.length;
  const configured = status.members.filter((member) => member.state !== 'unconfigured');
  const running = configured.filter((member) => member.state === 'running').length;
  const starting = configured.filter((member) => member.state === 'starting').length;
  const make = (key: WorkspaceSummaryKey, display: StateDisplay): WorkspaceSummary => ({
    ...display,
    key,
    running,
    total,
  });
  if (total === 0) {
    return make('empty', { kind: 'service', state: 'Stopped', label: 'Chưa có member' });
  }
  if (status.activeRunId !== null) {
    return make('busy', { kind: 'execution', state: 'Starting', label: 'Đang thực hiện' });
  }
  if (configured.length === 0) {
    return make('unconfigured', { kind: 'service', state: 'Unknown', label: 'Chưa cấu hình' });
  }
  if (running === configured.length) {
    return make('running', { kind: 'execution', state: 'Running', label: 'Đang chạy' });
  }
  if (starting > 0) {
    return make('starting', { kind: 'execution', state: 'Starting', label: 'Đang khởi động' });
  }
  if (running > 0) {
    return make('partial', {
      kind: 'service',
      state: 'Degraded',
      label: `Chạy một phần ${running}/${configured.length}`,
    });
  }
  return make('stopped', { kind: 'service', state: 'Stopped', label: 'Đã dừng' });
}

export function countRunMembers(
  run: Pick<WorkspaceRunDto, 'members'>,
): Partial<Record<WorkspaceMemberStateDto, number>> {
  const counts: Partial<Record<WorkspaceMemberStateDto, number>> = {};
  for (const member of run.members) counts[member.state] = (counts[member.state] ?? 0) + 1;
  return counts;
}

/** "5 member: 3 đang chạy, 1 thất bại, 1 bị chặn" (only states that occur, in lifecycle order). */
export function runSummaryText(run: Pick<WorkspaceRunDto, 'members'>): string {
  const counts = countRunMembers(run);
  const parts = MEMBER_STATES.filter((state) => (counts[state] ?? 0) > 0).map(
    (state) => `${counts[state]} ${memberStateDisplay(state).label.toLowerCase()}`,
  );
  return `${run.members.length} member${parts.length > 0 ? `: ${parts.join(', ')}` : ''}`;
}

// --- Run snapshots ------------------------------------------------------------------------

/** Monotonic-ish version of a snapshot: the newest timestamp it carries. */
export function runVersion(run: WorkspaceRunDto): number {
  return Math.max(
    run.startedAt,
    run.finishedAt ?? 0,
    ...run.members.map((member) => member.updatedAt),
  );
}

/**
 * Replaces a run by id (a snapshot is complete, no delta merge) or adds it; newest first, capped.
 * A snapshot older than the cached one (a slow poll answering after an event) is ignored.
 */
export function upsertRun(
  runs: readonly WorkspaceRunDto[] | undefined,
  run: WorkspaceRunDto,
  limit: number = MAX_KEPT_RUNS,
): WorkspaceRunDto[] {
  const current = runs ?? [];
  const existing = current.find((item) => item.id === run.id);
  if (existing && runVersion(existing) > runVersion(run)) return [...current];
  const others = current.filter((item) => item.id !== run.id);
  return [run, ...others].sort((left, right) => right.startedAt - left.startedAt).slice(0, limit);
}

/** Elapsed time: live clock only while the run is active; a finished run without an end shows none. */
export function runElapsedMs(
  run: Pick<WorkspaceRunDto, 'status' | 'startedAt' | 'finishedAt'>,
  now: number = Date.now(),
): number | null {
  if (isRunActive(run)) return Math.max(0, now - run.startedAt);
  return run.finishedAt === null ? null : Math.max(0, run.finishedAt - run.startedAt);
}

/** The run carried by a `workspace.run` event, or null for any other / malformed event. */
export function runFromEvent(event: RealtimeEnvelope): WorkspaceRunDto | null {
  if (event.type !== 'workspace.run') return null;
  const run = (event.data as { run?: unknown } | null)?.run as Partial<WorkspaceRunDto> | undefined;
  if (!run || typeof run.id !== 'string' || !Array.isArray(run.members)) return null;
  return run as WorkspaceRunDto;
}

/** The run the panel shows: the one the user picked, else the active one, else the newest. */
export function pickRun(
  runs: readonly WorkspaceRunDto[],
  selectedId: string | null,
): WorkspaceRunDto | null {
  return (
    runs.find((run) => run.id === selectedId) ??
    runs.find((run) => isRunActive(run)) ??
    runs[0] ??
    null
  );
}

// --- Members ------------------------------------------------------------------------------

export const READINESS_OPTIONS: { value: WorkspaceMemberReadiness; label: string }[] = [
  { value: 'running', label: 'Sẵn sàng khi đang chạy (service)' },
  { value: 'succeeded', label: 'Sẵn sàng khi kết thúc thành công (bước một lần)' },
];

export function readinessLabel(readiness: WorkspaceMemberReadiness): string {
  return readiness === 'succeeded' ? 'Bước một lần' : 'Service';
}

export function issueText(code: WorkspaceReadinessIssueDto['code']): string {
  return code === 'no_action' ? 'chưa chọn action' : 'action đã bị xóa';
}

/** Override values are write-only; only the key names may ever be shown. */
export function overrideKeysText(keys: readonly string[]): string {
  const unique = [...new Set(keys)].sort((left, right) => left.localeCompare(right));
  return unique.length === 0 ? 'Không có override' : unique.join(', ');
}

export type ParsedOverrides = { values: Record<string, string>; errors: string[] };

/** Parses `KEY=VALUE` lines (blank lines and `#` comments skipped; the first `=` splits). */
export function parseEnvOverrides(text: string): ParsedOverrides {
  const values: Record<string, string> = {};
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const at = line.indexOf('=');
    if (at <= 0) {
      errors.push(`Dòng ${index + 1}: cần dạng KEY=giá trị.`);
      return;
    }
    const key = line.slice(0, at).trim();
    if (key === '' || key.includes('\0')) {
      errors.push(`Dòng ${index + 1}: tên biến không hợp lệ.`);
      return;
    }
    if (Object.hasOwn(values, key)) {
      errors.push(`Dòng ${index + 1}: biến ${key} bị khai báo hai lần.`);
      return;
    }
    values[key] = line.slice(at + 1);
  });
  return { values, errors };
}

export type MemberFormValues = {
  projectId: string | undefined;
  actionId: string | null;
  role: string;
  readiness: WorkspaceMemberReadiness;
  /** New override values, `KEY=VALUE` per line. Existing values are never shown. */
  overridesText: string;
  /** Replace the existing overrides by none. */
  clearOverrides: boolean;
};

export const emptyMemberForm: MemberFormValues = {
  projectId: undefined,
  actionId: null,
  role: '',
  readiness: 'running',
  overridesText: '',
  clearOverrides: false,
};

export function formFromMember(member: WorkspaceMemberDto): MemberFormValues {
  return {
    projectId: member.projectId,
    actionId: member.actionId,
    role: member.role,
    readiness: member.readiness,
    overridesText: '',
    clearOverrides: false,
  };
}

export type MemberFormErrors = Partial<Record<'projectId' | 'role' | 'overridesText', string>>;

export function validateMemberForm(values: MemberFormValues, creating: boolean): MemberFormErrors {
  const errors: MemberFormErrors = {};
  if (creating && !values.projectId) errors.projectId = 'Chọn project.';
  if (values.role.trim().length > 50) errors.role = 'Vai trò tối đa 50 ký tự.';
  const parsed = parseEnvOverrides(values.overridesText);
  if (parsed.errors.length > 0) errors.overridesText = parsed.errors.join(' ');
  return errors;
}

export function memberCreateRequest(values: MemberFormValues): AddWorkspaceMemberRequest {
  const request: AddWorkspaceMemberRequest = { projectId: values.projectId ?? '' };
  if (values.actionId) request.actionId = values.actionId;
  if (values.role.trim()) request.role = values.role.trim();
  request.readiness = values.readiness;
  const { values: overrides } = parseEnvOverrides(values.overridesText);
  if (Object.keys(overrides).length > 0) request.envOverrides = overrides;
  return request;
}

/** Only what changed; `null` when nothing did. New override text replaces all existing ones. */
export function memberUpdateRequest(
  member: WorkspaceMemberDto,
  values: MemberFormValues,
): UpdateWorkspaceMemberRequest | null {
  const patch: UpdateWorkspaceMemberRequest = {};
  if (values.actionId !== member.actionId) patch.actionId = values.actionId;
  if (values.role.trim() && values.role.trim() !== member.role) patch.role = values.role.trim();
  if (values.readiness !== member.readiness) patch.readiness = values.readiness;
  const { values: overrides } = parseEnvOverrides(values.overridesText);
  if (Object.keys(overrides).length > 0) patch.envOverrides = overrides;
  else if (values.clearOverrides && member.envOverrideKeys.length > 0) patch.envOverrides = {};
  return Object.keys(patch).length > 0 ? patch : null;
}

export function buildStartRequest(skipUnconfigured: boolean): StartWorkspaceRequest | undefined {
  return skipUnconfigured ? { skipUnconfigured: true } : undefined;
}

export function stopOrderText(order: readonly string[], nameOf: (id: string) => string): string {
  return order.map(nameOf).join(' → ');
}

// --- Errors -------------------------------------------------------------------------------

export type WorkspaceFailure = {
  code: string | null;
  title: string;
  description: string;
  /** Member ids of a dependency cycle, first id repeated at the end. */
  cycle?: string[];
};

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/** Turns any failure of the Workspaces endpoints into text a user can act on. */
export function describeWorkspaceError(
  error: unknown,
  nameOf: (id: string) => string = (id) => id,
): WorkspaceFailure {
  const code = errorDomainCode(error) ?? null;
  const message = error instanceof Error ? error.message : 'Không rõ nguyên nhân.';
  const details = error instanceof ApiClientError ? error.details : undefined;
  switch (code) {
    case 'WORKSPACE_GRAPH_INVALID': {
      const reason = details?.reason;
      if (reason === 'cycle') {
        const cycle = stringList(details?.cycle);
        return {
          code,
          cycle,
          title: 'Phụ thuộc tạo chu trình',
          description: `Chu trình: ${cycleText(cycle, nameOf)}. Bỏ một phụ thuộc trong chuỗi này.`,
        };
      }
      if (reason === 'self_dependency') {
        return {
          code,
          title: 'Member không thể phụ thuộc vào chính nó',
          description: 'Chọn member khác làm phụ thuộc.',
        };
      }
      if (reason === 'unknown_member') {
        return {
          code,
          title: 'Phụ thuộc trỏ tới member không thuộc workspace',
          description: 'Làm mới trang để xem danh sách member mới nhất.',
        };
      }
      return {
        code,
        title: 'Đồ thị phụ thuộc không hợp lệ',
        description: 'Member hoặc phụ thuộc bị khai báo hai lần.',
      };
    }
    case 'WORKSPACE_NAME_CONFLICT':
      return {
        code,
        title: 'Tên workspace đã tồn tại',
        description: 'Đã có workspace cùng tên. Chọn tên khác.',
      };
    case 'WORKSPACE_MEMBER_CONFLICT':
      return {
        code,
        title: 'Project và action này đã là member',
        description: 'Mỗi cặp project + action chỉ xuất hiện một lần trong workspace.',
      };
    case 'WORKSPACE_REFERENCE_INVALID':
      return {
        code,
        title: 'Project hoặc action không còn hợp lệ',
        description: 'Project không tồn tại hoặc action không thuộc project. Chọn lại.',
      };
    case 'WORKSPACE_BUSY': {
      const operation = details?.operation === 'stop' ? 'dừng' : 'khởi động';
      return {
        code,
        title: `Workspace đang ${operation}`,
        description:
          'Đợi lần chạy hiện tại kết thúc (xem bảng trạng thái) rồi thử lại. Không thể xóa hoặc chạy chồng.',
      };
    }
    case 'WORKSPACE_NOT_READY': {
      const issues = Array.isArray(details?.issues)
        ? (details.issues as { memberId?: string; code?: WorkspaceReadinessIssueDto['code'] }[])
        : [];
      const list = issues
        .map(
          (issue) =>
            `${nameOf(issue.memberId ?? '')}${issue.code ? ` (${issueText(issue.code)})` : ''}`,
        )
        .join(', ');
      return {
        code,
        title: 'Có member chưa chạy được',
        description: `${list ? `${list}. ` : ''}Chưa có service nào được khởi động. Chọn action cho member, hoặc bật “Bỏ qua member chưa cấu hình”.`,
      };
    }
    case 'WORKSPACE_NOT_FOUND':
      return {
        code,
        title: 'Workspace không còn tồn tại',
        description: 'Workspace đã bị xóa. Quay lại danh sách để xem trạng thái mới nhất.',
      };
    case 'WORKSPACE_MEMBER_NOT_FOUND':
      return {
        code,
        title: 'Member không còn tồn tại',
        description: 'Member đã bị xóa. Làm mới trang để xem danh sách mới nhất.',
      };
    case 'WORKSPACE_RUN_NOT_FOUND':
      return {
        code,
        title: 'Lần chạy không còn',
        description: 'Lịch sử run nằm trong bộ nhớ và mất khi backend khởi động lại.',
      };
    case 'SHUTTING_DOWN':
      return { code, title: 'Backend đang tắt', description: 'Thử lại sau khi backend khởi động.' };
    default:
      if (error instanceof ApiClientError && error.status === 404) {
        return {
          code,
          title: 'Không còn tồn tại',
          description: 'Mục này đã bị xóa. Làm mới để xem trạng thái mới nhất.',
        };
      }
      return { code, title: 'Thao tác thất bại', description: message };
  }
}

export function workspacePath(id: string): string {
  return `/workspaces/${encodeURIComponent(id)}`;
}

// --- Labels and rows ----------------------------------------------------------------------

/** "alpha-web · Run"; an unset action reads as "chưa chọn action" (never an empty label). */
export function memberLabel(parts: {
  projectId: string;
  projectName?: string | null | undefined;
  actionId?: string | null | undefined;
  actionName?: string | null | undefined;
}): string {
  const project = parts.projectName || parts.projectId;
  const action = parts.actionName || (parts.actionId ? parts.actionId : 'chưa chọn action');
  return `${project} · ${action}`;
}

/** One line of the state table, from a run snapshot or from the live status. */
export type StateRow = {
  memberId: string;
  label: string;
  layer: number | null;
  display: StateDisplay;
  blockedBy: string[];
  reason: string | null;
  executionId: string | null;
};

/** Server reasons (English, docs/17 + packages/modules workspaces) with their Vietnamese text. */
const EXACT_REASONS: Record<string, string> = {
  'The start was cancelled.': 'Lần khởi động đã bị hủy trước khi member này chạy.',
  'No start action is configured.': 'Member chưa có action khởi động.',
  'It was not running.': 'Không đang chạy nên không cần dừng.',
  'It is still running after the stop.': 'Vẫn còn chạy sau khi dừng.',
  'The process failed to start.': 'Tiến trình không khởi động được.',
  'The process timed out.': 'Tiến trình quá thời gian.',
  'The execution was cancelled before it became ready.': 'Execution bị hủy trước khi sẵn sàng.',
  'The execution record disappeared.': 'Bản ghi execution đã biến mất.',
};

const PATTERN_REASONS: [RegExp, (match: RegExpExecArray) => string][] = [
  [
    /^Blocked because a dependency did not start: (.*)\.$/,
    (m) => `Bị chặn vì phụ thuộc không khởi động được: ${m[1]}.`,
  ],
  [/^Could not stop it: (.*)$/s, (m) => `Không dừng được: ${m[1]}`],
  [/^The process exited with code (-?\d+)\.$/, (m) => `Tiến trình thoát với mã ${m[1]}.`],
  [/^Did not finish within (\d+) ms\.$/, (m) => `Không kết thúc trong ${m[1]} ms.`],
  [/^Did not become ready within (\d+) ms\.$/, (m) => `Không sẵn sàng trong ${m[1]} ms.`],
];

/** Vietnamese text for a known server reason; an unknown one is kept as is, empty becomes null. */
export function translateMemberReason(reason: string | null | undefined): string | null {
  if (!reason) return null;
  const exact = EXACT_REASONS[reason];
  if (exact) return exact;
  for (const [pattern, build] of PATTERN_REASONS) {
    const match = pattern.exec(reason);
    if (match) return build(match);
  }
  return reason;
}

/** Last execution state of a member, in words ("thất bại"), for the live status. */
export function lastStateText(lastState: string | null): string | null {
  return lastState ? `Lần chạy gần nhất: ${stateLabel(lastState as ExecutionStateDto)}` : null;
}

/** The sentence for a blocked member, built from who blocked it (server text is not shown). */
export function blockedReason(blockers: readonly string[]): string {
  return `Bị chặn vì ${blockers.join(', ')} thất bại hoặc không khởi động được; member này sẽ không được chạy.`;
}

/** Rows of a run, ordered by layer (dependencies first), then in the order the server sent. */
export function rowsFromRun(run: Pick<WorkspaceRunDto, 'members'>): StateRow[] {
  const labels = new Map(run.members.map((member) => [member.memberId, memberLabel(member)]));
  return groupRunMembersByLayer(run.members).flatMap((group) =>
    group.items.map((member) => ({
      memberId: member.memberId,
      label: memberLabel(member),
      layer: member.layer,
      display: memberStateDisplay(member.state),
      blockedBy: member.blockedBy,
      reason:
        member.blockedBy.length > 0
          ? blockedReason(member.blockedBy.map((id) => labels.get(id) ?? id))
          : translateMemberReason(member.reason),
      executionId: member.executionId,
    })),
  );
}

export function rowsFromStatus(
  status: WorkspaceStatusDto,
  labelOf: (memberId: string, projectId: string) => string,
): StateRow[] {
  return status.members.map((member) => ({
    memberId: member.memberId,
    label: labelOf(member.memberId, member.projectId),
    layer: null,
    display: liveStateDisplay(member.state),
    blockedBy: [],
    reason: lastStateText(member.lastState),
    executionId: member.executionId,
  }));
}

/** Names of the members that keep a blocked member from starting. */
export function blockerNames(
  row: Pick<StateRow, 'blockedBy'>,
  rows: readonly Pick<StateRow, 'memberId' | 'label'>[],
): string[] {
  const names = new Map(rows.map((item) => [item.memberId, item.label]));
  return row.blockedBy.map((id) => names.get(id) ?? id);
}

// --- Workspace form -----------------------------------------------------------------------

export type WorkspaceFormValues = {
  name: string;
  description: string;
  sharedEnvProfileId: string | null;
};

export const emptyWorkspaceForm: WorkspaceFormValues = {
  name: '',
  description: '',
  sharedEnvProfileId: null,
};

export function validateWorkspaceForm(
  values: WorkspaceFormValues,
): Partial<Record<'name' | 'description', string>> {
  const errors: Partial<Record<'name' | 'description', string>> = {};
  if (values.name.trim() === '') errors.name = 'Nhập tên workspace.';
  else if (values.name.trim().length > 200) errors.name = 'Tên tối đa 200 ký tự.';
  if (values.description.length > 4000) errors.description = 'Mô tả tối đa 4000 ký tự.';
  return errors;
}

export function workspaceCreateRequest(values: WorkspaceFormValues) {
  return {
    name: values.name.trim(),
    ...(values.description.trim() ? { description: values.description.trim() } : {}),
    ...(values.sharedEnvProfileId ? { sharedEnvProfileId: values.sharedEnvProfileId } : {}),
  };
}

/** Only the changed fields; `null` when nothing changed. */
export function workspacePatch(
  values: WorkspaceFormValues,
  current: { name: string; description: string; sharedEnvProfileId: string | null },
) {
  const patch: { name?: string; description?: string; sharedEnvProfileId?: string | null } = {};
  if (values.name.trim() !== current.name) patch.name = values.name.trim();
  if (values.description.trim() !== current.description)
    patch.description = values.description.trim();
  if (values.sharedEnvProfileId !== current.sharedEnvProfileId) {
    patch.sharedEnvProfileId = values.sharedEnvProfileId;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}
