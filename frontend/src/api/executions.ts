import { asJson, jsonRequest } from "./http";

export type ExecutionState =
  | "pending"
  | "queued"
  | "starting"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "timed_out";

export const ACTIVE_STATES: readonly ExecutionState[] = ["pending", "queued", "starting", "running"];

export function isActive(state: ExecutionState): boolean {
  return ACTIVE_STATES.includes(state);
}

export interface Execution {
  id: number;
  actionId: number;
  parentExecutionId: number | null;
  retryOfExecutionId: number | null;
  attemptNumber: number;
  state: ExecutionState;
  pid: number | null;
  exitCode: number | null;
  queuedAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  cancelRequested: boolean;
}

export interface ExecutionSummary extends Execution {
  actionName: string;
  projectId: number;
  projectName: string;
  requiresConfirmation: boolean;
}

export interface OutputLine {
  seq: number;
  stream: "stdout" | "stderr";
  text: string;
}

export interface ExecutionDetail extends Execution {
  output: OutputLine[];
  outputTruncated: boolean;
}

export async function getExecution(id: number): Promise<ExecutionDetail> {
  return asJson(await fetch(`/api/executions/${id}`));
}

export async function listRecentExecutions(limit = 50): Promise<ExecutionSummary[]> {
  return asJson(await fetch(`/api/executions?limit=${limit}`));
}

export async function listActionExecutions(actionId: number): Promise<Execution[]> {
  return asJson(await fetch(`/api/actions/${actionId}/executions`));
}

export async function cancelExecution(id: number): Promise<{ cancelled: boolean }> {
  return asJson(await fetch(`/api/executions/${id}/cancel`, jsonRequest("POST")));
}

export async function rerunExecution(
  id: number,
  options: { ignorePortConflicts?: boolean } = {},
): Promise<{ executionId: number; state: string }> {
  return asJson(await fetch(`/api/executions/${id}/rerun`, jsonRequest("POST", options)));
}

/** Stops the run if it is still going, then runs the action again. */
export async function restartExecution(
  id: number,
  options: { ignorePortConflicts?: boolean } = {},
): Promise<{ executionId: number; state: string }> {
  return asJson(await fetch(`/api/executions/${id}/restart`, jsonRequest("POST", { confirm: true, ...options })));
}
