import type {
  ProcessDto,
  ProcessScope,
  ProcessStatusDto,
  StopProcessRequest,
  StopProcessResultDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';

// Pure logic of the Processes screen (labels, grouping, stop decisions) so it can be unit-tested.

export const PROCESS_STATUSES: readonly ProcessStatusDto[] = [
  'managed',
  'orphan',
  'lost',
  'unmanaged',
];

/** Status is always shown as text plus an icon, never as color alone (NFR-007). */
export const processStatusLabels: Record<ProcessStatusDto, string> = {
  managed: 'Managed',
  orphan: 'Orphan',
  lost: 'Lost',
  unmanaged: 'Unmanaged',
};

export const processStatusDescriptions: Record<ProcessStatusDto, string> = {
  managed: 'Do portal khởi chạy và đang được portal điều khiển.',
  orphan: 'Do portal khởi chạy, còn sống nhưng không còn execution nào của portal điều khiển nó.',
  lost: 'Portal từng ghi nhận process này đang chạy nhưng nó đã thoát hoặc pid đã bị tái sử dụng.',
  unmanaged: 'Không do portal quản lý. Dừng nó có thể làm mất dữ liệu của chương trình khác.',
};

export function processStatusLabel(status: ProcessStatusDto): string {
  return processStatusLabels[status] ?? status;
}

export function processStatusDescription(status: ProcessStatusDto): string {
  return processStatusDescriptions[status] ?? '';
}

export const PROTECTED_REASON =
  'Process được bảo vệ: chính backend của portal, tiến trình cha của nó hoặc tiến trình hệ thống (pid ≤ 2). Portal không bao giờ dừng các process này.';

export const LOST_REASON =
  'Process này không còn tồn tại hoặc pid đã bị tái sử dụng, nên không có gì để dừng.';

/** Why a process cannot be stopped from the UI, or `null` when it can. */
export function stopBlockReason(process: ProcessDto): string | null {
  if (process.protected) return PROTECTED_REASON;
  if (process.status === 'lost') return LOST_REASON;
  return null;
}

export function canStop(process: ProcessDto): boolean {
  return stopBlockReason(process) === null;
}

/** Only processes the portal does not manage need the explicit consequence acknowledgement. */
export function needsAcknowledgement(process: Pick<ProcessDto, 'managed'>): boolean {
  return !process.managed;
}

/**
 * Body of `POST /processes/:pid/stop`. It always carries the `startTicks` the user saw (pid reuse
 * guard) and sets `acknowledged: true` only for a process the portal does not manage.
 */
export function stopRequestFor(
  process: Pick<ProcessDto, 'managed' | 'startTicks'>,
  acknowledged: boolean,
): StopProcessRequest {
  const request: StopProcessRequest = {};
  if (process.startTicks !== null) request.expectedStartTicks = process.startTicks;
  if (needsAcknowledgement(process) && acknowledged) request.acknowledged = true;
  return request;
}

/** Whether the confirmation dialog may submit: unmanaged processes need the typed/checked ack. */
export function canSubmitStop(
  process: Pick<ProcessDto, 'managed'>,
  acknowledged: boolean,
): boolean {
  return !needsAcknowledgement(process) || acknowledged;
}

/** The command line as one string; arguments with whitespace are quoted. */
export function commandLine(process: Pick<ProcessDto, 'command' | 'args'>): string {
  const quote = (value: string) => (/[\s"']/.test(value) ? JSON.stringify(value) : value);
  return [process.command, ...process.args].map(quote).join(' ');
}

export function processTitle(process: Pick<ProcessDto, 'name' | 'command'>): string {
  return process.name || process.command || '(không tên)';
}

/** Case-insensitive match on pid, name, command line, user and the related project name. */
export function matchesProcessQuery(
  process: ProcessDto,
  query: string,
  projectName?: (id: string) => string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    String(process.pid),
    process.name,
    commandLine(process),
    process.user ?? '',
    process.projectId && projectName ? projectName(process.projectId) : '',
  ]
    .join('\n')
    .toLowerCase();
  return haystack.includes(needle);
}

export type StatusFilter = ProcessStatusDto | 'all';

export function filterByStatus(processes: readonly ProcessDto[], filter: StatusFilter) {
  return filter === 'all' ? [...processes] : processes.filter((item) => item.status === filter);
}

export function countByStatus(
  processes: readonly ProcessDto[],
): Record<ProcessStatusDto | 'all', number> {
  const counts = { all: processes.length, managed: 0, orphan: 0, lost: 0, unmanaged: 0 };
  for (const item of processes) counts[item.status] += 1;
  return counts;
}

/**
 * Pre-order arrangement for display: every process followed by its descendants (siblings by pid).
 * A process whose parent is not in the list is a root, so a filtered list never drops rows.
 */
export function arrangeProcesses(processes: readonly ProcessDto[]): ProcessDto[] {
  const present = new Set(processes.map((item) => item.pid));
  const children = new Map<number, ProcessDto[]>();
  const roots: ProcessDto[] = [];
  for (const item of processes) {
    const parent = item.ppid;
    if (parent !== null && parent !== item.pid && present.has(parent)) {
      const siblings = children.get(parent) ?? [];
      siblings.push(item);
      children.set(parent, siblings);
    } else {
      roots.push(item);
    }
  }
  const byPid = (a: ProcessDto, b: ProcessDto) => a.pid - b.pid;
  const result: ProcessDto[] = [];
  const seen = new Set<number>();
  const visit = (item: ProcessDto) => {
    if (seen.has(item.pid)) return;
    seen.add(item.pid);
    result.push(item);
    for (const child of (children.get(item.pid) ?? []).sort(byPid)) visit(child);
  };
  for (const root of roots.sort(byPid)) visit(root);
  // A cycle in malformed data would leave rows unvisited; keep them rather than hide them.
  for (const item of [...processes].sort(byPid)) visit(item);
  return result;
}

export function scopeLabel(scope: ProcessScope): string {
  return scope === 'all' ? 'Tất cả process' : 'Của portal';
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/** What the confirmation dialog tells the user about the consequence of stopping. */
export function stopConsequence(process: Pick<ProcessDto, 'managed' | 'status'>): string {
  if (needsAcknowledgement(process)) {
    return 'Process này không do portal quản lý. Dừng nó và các process con có thể làm mất dữ liệu chưa lưu của chương trình khác.';
  }
  return process.status === 'orphan'
    ? 'Process mồ côi do portal khởi chạy sẽ được dừng cùng các process con.'
    : 'Execution tương ứng sẽ được hủy: process và các process con bị kết thúc, không thử lại.';
}

export function stopSuccessMessage(pid: number, result: StopProcessResultDto): string {
  if (result.outcome === 'already_exited') return `Process ${pid} đã thoát trước đó.`;
  if (result.survivors.length > 0) {
    return `Đã gửi tín hiệu dừng tới process ${pid}, nhưng còn ${result.survivors.length} process con chưa thoát (${result.survivors.join(', ')}).`;
  }
  return result.method === 'execution_cancel'
    ? `Đã hủy execution và dừng process ${pid}.`
    : `Đã dừng process ${pid}.`;
}

export type StopFailureKind =
  'identity_mismatch' | 'protected' | 'not_found' | 'acknowledgement' | 'other';

export type StopFailure = { kind: StopFailureKind; title: string; description: string };

/** Maps the stop endpoint's errors (409/403/404/412) onto an explicit, actionable message. */
export function describeStopFailure(error: unknown, pid: number): StopFailure {
  const status = error instanceof ApiClientError ? error.status : 0;
  const fallback = error instanceof Error ? error.message : 'Không rõ nguyên nhân.';
  if (status === 409) {
    return {
      kind: 'identity_mismatch',
      title: `Pid ${pid} đã thuộc về một process khác`,
      description:
        'Process bạn đã thấy đã thoát và pid được cấp cho process mới, nên portal từ chối dừng để không kết thúc nhầm. Danh sách đã được làm mới.',
    };
  }
  if (status === 403) {
    return {
      kind: 'protected',
      title: 'Process được bảo vệ',
      description: PROTECTED_REASON,
    };
  }
  if (status === 404) {
    return {
      kind: 'not_found',
      title: `Không tìm thấy process ${pid}`,
      description: 'Process đã thoát. Danh sách đã được làm mới.',
    };
  }
  if (status === 412) {
    return {
      kind: 'acknowledgement',
      title: 'Cần xác nhận trước khi dừng',
      description:
        'Process này không do portal quản lý; hãy xác nhận hậu quả trong hộp thoại rồi thử lại.',
    };
  }
  return { kind: 'other', title: `Không dừng được process ${pid}`, description: fallback };
}
