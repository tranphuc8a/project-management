import type {
  ProcessDto,
  ProcessScope,
  ProcessStatusDto,
  StopProcessRequest,
  StopProcessResultDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import {
  formatBytes as formatBytesShared,
  labelTable,
  errorCodeOf,
  serverContentText,
  translate,
  translateDynamic,
} from '../../i18n';

// Pure logic of the Processes screen (labels, grouping, stop decisions) so it can be unit-tested.

export const PROCESS_STATUSES: readonly ProcessStatusDto[] = [
  'managed',
  'orphan',
  'lost',
  'unmanaged',
];

/** Status is always shown as text plus an icon, never as color alone (NFR-007). */
export const processStatusLabels: Record<ProcessStatusDto, string> = labelTable({
  managed: 'process.status.managed',
  orphan: 'process.status.orphan',
  lost: 'process.status.lost',
  unmanaged: 'process.status.unmanaged',
});

export const processStatusDescriptions: Record<ProcessStatusDto, string> = labelTable({
  managed: 'process.status.managed.description',
  orphan: 'process.status.orphan.description',
  lost: 'process.status.lost.description',
  unmanaged: 'process.status.unmanaged.description',
});

export function processStatusLabel(status: ProcessStatusDto): string {
  return processStatusLabels[status] ?? status;
}

export function processStatusDescription(status: ProcessStatusDto): string {
  return processStatusDescriptions[status] ?? '';
}

export function protectedReason(): string {
  return translate('pp.protectedReason');
}

export function lostReason(): string {
  return translate('pp.lostReason');
}

/** Why a process cannot be stopped from the UI, or `null` when it can. */
export function stopBlockReason(process: ProcessDto): string | null {
  if (process.protected) return protectedReason();
  if (process.status === 'lost') return lostReason();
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
  return process.name || process.command || translate('pp.noName');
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
  return scope === 'all' ? translate('processes.scope.all') : translate('processes.scope.portal');
}

export const formatBytes = formatBytesShared;

/** What the confirmation dialog tells the user about the consequence of stopping. */
export function stopConsequence(process: Pick<ProcessDto, 'managed' | 'status'>): string {
  if (needsAcknowledgement(process)) {
    return translate('pp.consequence.unmanaged');
  }
  return process.status === 'orphan'
    ? translate('pp.consequence.orphan')
    : translate('pp.consequence.managed');
}

export function stopSuccessMessage(pid: number, result: StopProcessResultDto): string {
  if (result.outcome === 'already_exited') return translate('pp.stopOk.exited', { pid });
  if (result.survivors.length > 0) {
    return translate('pp.stopOk.survivors', {
      pid,
      n: result.survivors.length,
      list: result.survivors.join(', '),
    });
  }
  return result.method === 'execution_cancel'
    ? translate('pp.stopOk.cancelled', { pid })
    : translate('pp.stopOk.stopped', { pid });
}

export type StopFailureKind =
  'identity_mismatch' | 'protected' | 'not_found' | 'acknowledgement' | 'other';

export type StopFailure = { kind: StopFailureKind; title: string; description: string };

const STOP_KIND_CODE = {
  identity_mismatch: 'IDENTITY_MISMATCH',
  protected: 'PROTECTED_PROCESS',
  not_found: 'PROCESS_NOT_FOUND',
  acknowledgement: 'ACKNOWLEDGEMENT_REQUIRED',
} as const;

function stopKindOf(error: unknown): StopFailureKind {
  const code = errorCodeOf(error);
  for (const [kind, expected] of Object.entries(STOP_KIND_CODE)) {
    if (code === expected) return kind as StopFailureKind;
  }
  switch (error instanceof ApiClientError ? error.status : 0) {
    case 409:
      return 'identity_mismatch';
    case 403:
      return 'protected';
    case 404:
      return 'not_found';
    case 412:
      return 'acknowledgement';
    default:
      return 'other';
  }
}

/**
 * Maps the stop endpoint's errors (409/403/404/412, or their stable `errorCode`) onto an explicit,
 * actionable message.
 */
export function describeStopFailure(error: unknown, pid: number): StopFailure {
  const kind = stopKindOf(error);
  if (kind === 'other') {
    return {
      kind,
      title: translate('pp.fail.other', { pid }),
      description: serverContentText(error instanceof Error ? error.message : null),
    };
  }
  const code = STOP_KIND_CODE[kind];
  return {
    kind,
    title: translateDynamic(`err.${code}.title`, { pid }),
    description: translateDynamic(`err.${code}.desc`, { pid }),
  };
}
