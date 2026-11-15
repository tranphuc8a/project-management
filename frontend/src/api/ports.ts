import type { ProcessOwner } from "./processes";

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
