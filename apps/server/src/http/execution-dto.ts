import type {
  ExecutionAttemptDto,
  ExecutionDetailDto,
  ExecutionDto,
  OutputEntryDto,
} from '@dwp/contracts';
import type { LogEntry } from '@dwp/modules';
import type { ExecutionAttemptRecord, ExecutionRecord } from '@dwp/storage';

const SECRET_KEY_PATTERN = /(token|secret|password|passwd|credential|api[_-]?key|private[_-]?key)/i;
const SECRET_MASK = '***';

export function toExecutionDto(record: ExecutionRecord): ExecutionDto {
  return {
    id: record.id,
    projectId: record.projectId,
    actionId: record.actionId,
    actionName: record.actionName,
    rerunOf: record.rerunOf,
    state: record.state,
    attempt: record.attempt,
    maxAttempts: record.maxAttempts,
    exitCode: record.exitCode,
    signal: record.signal,
    timeoutMs: record.timeoutMs,
    command: {
      executable: record.command.executable,
      args: [...record.command.args],
      cwd: record.command.cwd,
      useShell: record.command.useShell,
    },
    tty: record.tty === true,
    queuedAt: record.queuedAt,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    durationMs: record.durationMs,
  };
}

export function toExecutionAttemptDto(attempt: ExecutionAttemptRecord): ExecutionAttemptDto {
  return {
    attempt: attempt.attempt,
    state: attempt.state,
    exitCode: attempt.exitCode,
    signal: attempt.signal,
    startedAt: attempt.startedAt,
    endedAt: attempt.endedAt,
  };
}

/** The stored snapshot is already masked; secret-looking keys are masked again defensively. */
function maskedEnvironment(environment: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(environment).map(([key, value]) => [
      key,
      SECRET_KEY_PATTERN.test(key) ? SECRET_MASK : value,
    ]),
  );
}

export function toExecutionDetailDto(
  record: ExecutionRecord,
  attempts: readonly ExecutionAttemptRecord[],
): ExecutionDetailDto {
  return {
    ...toExecutionDto(record),
    attempts: attempts.map(toExecutionAttemptDto),
    environment: maskedEnvironment(record.environment),
  };
}

export function toOutputEntryDto(entry: LogEntry): OutputEntryDto {
  return { seq: entry.seq, at: entry.at, stream: entry.stream, text: entry.text };
}
