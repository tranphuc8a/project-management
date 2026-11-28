import type { ExecutionDto, ExecutionStateDto } from '@dwp/contracts';

/** States in which the server may still produce output or change state. */
export const ACTIVE_STATES: readonly ExecutionStateDto[] = ['queued', 'starting', 'running'];
export const TERMINAL_STATES: readonly ExecutionStateDto[] = [
  'succeeded',
  'failed',
  'cancelled',
  'timed_out',
];
/** Every state the history filter can select, in lifecycle order. */
export const ALL_STATES: readonly ExecutionStateDto[] = [
  'pending',
  'queued',
  'starting',
  'running',
  ...TERMINAL_STATES,
];

export function isActiveState(state: ExecutionStateDto | undefined): boolean {
  return state !== undefined && ACTIVE_STATES.includes(state);
}

export function isTerminalState(state: ExecutionStateDto | undefined): boolean {
  return state !== undefined && TERMINAL_STATES.includes(state);
}

/** Cancelling a started execution kills its process tree, so it needs an explicit confirmation. */
export function needsStopConfirmation(state: ExecutionStateDto | undefined): boolean {
  return state === 'starting' || state === 'running';
}

export function stopConfirmTitle(actionName: string): string {
  return `Dừng ${actionName}?`;
}

export const STOP_CONFIRM_DESCRIPTION = 'Tiến trình đang chạy sẽ bị kết thúc, không thử lại.';

/** Key of the shared `StatusTag` execution collection (see `statusTokens.*.execution`). */
export type ExecutionStatusKey =
  | 'Pending'
  | 'Queued'
  | 'Starting'
  | 'Running'
  | 'Succeeded'
  | 'Failed'
  | 'Cancelled'
  | 'TimedOut'
  | 'Unknown';

const statusKeys: Record<ExecutionStateDto, ExecutionStatusKey> = {
  pending: 'Pending',
  queued: 'Queued',
  starting: 'Starting',
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  cancelled: 'Cancelled',
  timed_out: 'TimedOut',
};

export function statusKey(state: ExecutionStateDto | undefined): ExecutionStatusKey {
  return (state && statusKeys[state]) ?? 'Unknown';
}

/** Lower-case Vietnamese label for running text ("Kết thúc: đã hủy"). */
const stateTexts: Record<ExecutionStateDto, string> = {
  pending: 'đang chờ',
  queued: 'trong hàng đợi',
  starting: 'đang khởi động',
  running: 'đang chạy',
  succeeded: 'thành công',
  failed: 'thất bại',
  cancelled: 'đã hủy',
  timed_out: 'quá thời gian',
};

export function stateLabel(state: ExecutionStateDto): string {
  return stateTexts[state] ?? state;
}

/** Label used in filter options and table headers (capitalised). */
export function stateOptionLabel(state: ExecutionStateDto): string {
  const text = stateLabel(state);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms} ms`;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes} phút ${seconds} giây`;
  const hours = Math.floor(minutes / 60);
  return `${hours} giờ ${minutes % 60} phút`;
}

export function formatTimestamp(epochMs: number | null | undefined): string {
  if (epochMs === null || epochMs === undefined) return '—';
  return new Date(epochMs).toLocaleString('vi-VN', { hour12: false });
}

/** Duration shown for a row: the server value, or elapsed time for a started execution. */
export function displayDuration(execution: ExecutionDto, now: number = Date.now()): string {
  if (execution.durationMs !== null) return formatDuration(execution.durationMs);
  if (execution.startedAt !== null && execution.endedAt === null) {
    return formatDuration(Math.max(0, now - execution.startedAt));
  }
  return '—';
}

/** Space-joined command for display; arguments with whitespace are quoted. */
export function describeCommand(command: { executable: string; args: string[] }): string {
  const quote = (value: string) => (/[\s"']/.test(value) ? JSON.stringify(value) : value);
  return [command.executable, ...command.args].map(quote).join(' ');
}
