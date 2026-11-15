import { asJson, jsonRequest } from "./http";
import type { Execution } from "./executions";

export const ACTION_CATEGORIES = [
  { id: "build", label: "Build" },
  { id: "clean", label: "Clean" },
  { id: "compile", label: "Compile" },
  { id: "package", label: "Package" },
  { id: "run", label: "Run" },
  { id: "stop", label: "Stop" },
  { id: "restart", label: "Restart" },
  { id: "test", label: "Test" },
  { id: "checkstyle", label: "Checkstyle" },
  { id: "lint", label: "Lint" },
  { id: "format", label: "Format" },
  { id: "docker-build", label: "Docker Build" },
  { id: "docker-start", label: "Docker Start" },
  { id: "docker-stop", label: "Docker Stop" },
  { id: "custom", label: "Custom" },
] as const;

export type ActionCategory = (typeof ACTION_CATEGORIES)[number]["id"];

export interface Action {
  id: number;
  projectId: number;
  name: string;
  description: string | null;
  category: ActionCategory;
  command: string;
  arguments: string[];
  workingDirectory: string | null;
  environmentProfileId: number | null;
  envOverrides: Record<string, string>;
  timeoutMs: number | null;
  allowConcurrent: boolean;
  preActionIds: number[];
  postActionIds: number[];
  successExitCodes: number[];
  retryCount: number;
  retryDelayMs: number;
  requiresConfirmation: boolean;
  /** Checked before the action starts; a taken port is reported instead of starting. */
  expectedPorts: number[];
  latestExecution: Execution | null;
}

export type ActionInput = Omit<Action, "id" | "projectId" | "latestExecution">;

export async function listActions(projectId: number): Promise<Action[]> {
  return asJson(await fetch(`/api/projects/${projectId}/actions`));
}

export async function createAction(projectId: number, input: ActionInput): Promise<Action> {
  return asJson(await fetch(`/api/projects/${projectId}/actions`, jsonRequest("POST", input)));
}

export async function updateAction(id: number, input: Partial<ActionInput>): Promise<Action> {
  return asJson(await fetch(`/api/actions/${id}`, jsonRequest("PUT", input)));
}

export async function deleteAction(id: number): Promise<void> {
  const res = await fetch(`/api/actions/${id}`, { method: "DELETE" });
  if (!res.ok) await asJson(res);
}

export async function triggerAction(
  id: number,
  options: { ignorePortConflicts?: boolean } = {},
): Promise<{ executionId: number; state: string }> {
  return asJson(await fetch(`/api/actions/${id}/trigger`, jsonRequest("POST", options)));
}
