import { ApiError, asJson, jsonRequest } from "./http";
import type { ProcessOwner, ProcessTarget } from "./processes";

export interface PortSocket {
  family: 4 | 6;
  address: string;
  /** null when the OS does not reveal who holds it. */
  pid: number | null;
}

export interface PortHolder {
  pid: number;
  /** null when the process is not visible to this user. */
  name: string | null;
  startedAt: number | null;
  managed: boolean;
  owner: ProcessOwner | null;
}

export interface PortExpectation {
  actionId: number;
  actionName: string;
  projectId: number;
  projectName: string;
}

/** One port number and everything listening on it (contracts/processes-ports-api.md). */
export interface PortEntry {
  port: number;
  protocol: "tcp";
  sockets: PortSocket[];
  holders: PortHolder[];
  expectedBy: PortExpectation[];
  /** For ports on a loopback or wildcard address. */
  url: string | null;
}

export interface PortCheck {
  port: number;
  free: boolean;
  entry: PortEntry | null;
  suggestions: number[];
}

/** The body of a `409 port-conflict` from starting an action (FR-017). */
export interface PortConflictReport {
  error: string;
  conflicts: Array<{ port: number; entry: PortEntry }>;
  suggestions: Record<string, number[]>;
}

export async function checkPort(port: number): Promise<PortCheck> {
  return asJson(await fetch(`/api/ports/${port}`));
}

/**
 * Stops the process holding `port`. A process the portal did not start is only
 * terminated with `authorizeUnmanaged` — the developer's explicit go-ahead.
 */
export async function terminatePortHolder(
  port: number,
  holder: ProcessTarget,
  authorizeUnmanaged = false,
): Promise<{ terminated: number }> {
  return asJson(
    await fetch(
      `/api/ports/${port}/terminate`,
      jsonRequest("POST", { pid: holder.pid, startedAt: holder.startedAt, confirm: true, authorizeUnmanaged }),
    ),
  );
}

export function portConflictOf(error: unknown): PortConflictReport | null {
  if (error instanceof ApiError && error.status === 409 && error.body.code === "port-conflict") {
    return error.body as unknown as PortConflictReport;
  }
  return null;
}
