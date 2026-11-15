import { asJson, jsonRequest } from "./http";

export type ProcessOwner =
  | {
      kind: "execution";
      executionId: number;
      actionId: number;
      actionName: string;
      projectId: number;
      projectName: string;
    }
  | { kind: "terminal"; sessionId: string; profileName: string; projectId: number | null };

/** A process the portal started, or one started by it (contracts/processes-ports-api.md). */
export interface ManagedProcess {
  pid: number;
  ppid: number;
  name: string;
  commandLine: string | null;
  /** Epoch ms. With `pid`, identifies the process. */
  startedAt: number;
  /** Percent of the whole machine; null until a second sample exists. */
  cpuPercent: number | null;
  memoryBytes: number;
  role: "execution-root" | "terminal-shell" | "descendant";
  status: "running" | "orphaned";
  owner: ProcessOwner;
  children: ManagedProcess[];
}

export interface ProcessTarget {
  pid: number;
  startedAt: number;
}

export async function listProcesses(): Promise<{ sampledAt: number; processes: ManagedProcess[] }> {
  return asJson(await fetch("/api/processes"));
}

/** Stop asks the process to exit first; `force` kills it at once. */
export async function stopProcess(target: ProcessTarget, force: boolean): Promise<{ terminated: number }> {
  return asJson(
    await fetch("/api/processes/stop", jsonRequest("POST", { pid: target.pid, startedAt: target.startedAt, force, confirm: true })),
  );
}

/** The process and everything under it. */
export function flattenProcesses(processes: ManagedProcess[]): ManagedProcess[] {
  return processes.flatMap((p) => [p, ...flattenProcesses(p.children)]);
}

export function processKey(process: ProcessTarget): string {
  return `${process.pid}:${process.startedAt}`;
}
