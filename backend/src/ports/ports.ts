import type { ListeningSocket, PortHost } from "../host/types.js";
import type { ActionRepository, PortExpectation } from "../actions/repository.js";
import type { ProcessService, ProcessView } from "../processes/service.js";
import { identityKey, type ProcessOwner } from "../processes/tree.js";

/** contracts/processes-ports-api.md "Ports". */
export interface PortSocket {
  family: 4 | 6;
  address: string;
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

export interface PortEntry {
  port: number;
  protocol: "tcp";
  sockets: PortSocket[];
  holders: PortHolder[];
  expectedBy: Array<Omit<PortExpectation, "port">>;
  url: string | null;
}

export interface PortConflictReport {
  conflicts: Array<{ port: number; entry: PortEntry }>;
  suggestions: Record<number, number[]>;
}

const SUGGESTION_COUNT = 3;
const LOWEST_SUGGESTED_PORT = 1024;

/**
 * Groups listening sockets by port and says who holds each — managed (with the
 * execution or terminal it belongs to) or not (FR-014, FR-015, FR-018). Without
 * a process view, holders are reported by PID only.
 */
export function buildPortEntries(
  sockets: ListeningSocket[],
  view: Pick<ProcessView, "snapshot" | "managed"> | null,
  expectations: PortExpectation[],
): PortEntry[] {
  const byPort = new Map<number, ListeningSocket[]>();
  for (const socket of sockets) {
    const list = byPort.get(socket.port);
    if (list) list.push(socket);
    else byPort.set(socket.port, [socket]);
  }
  const infoByPid = new Map((view?.snapshot ?? []).map((info) => [info.pid, info]));

  return [...byPort.entries()]
    .sort(([a], [b]) => a - b)
    .map(([port, listening]) => {
      const holders: PortHolder[] = [];
      for (const pid of new Set(listening.map((s) => s.pid))) {
        if (pid === null) continue;
        const info = infoByPid.get(pid);
        const node = info ? view?.managed.get(identityKey(info)) : undefined;
        holders.push({
          pid,
          name: info?.name ?? null,
          startedAt: info?.startedAt ?? null,
          managed: node !== undefined,
          owner: node?.owner ?? null,
        });
      }
      return {
        port,
        protocol: "tcp" as const,
        sockets: listening.map(({ family, address, pid }) => ({ family, address, pid })),
        holders,
        expectedBy: expectations.filter((e) => e.port === port).map(({ port: _port, ...rest }) => rest),
        url: localUrl(port, listening),
      };
    });
}

/** Where a browser on this machine reaches the port. */
function localUrl(port: number, sockets: ListeningSocket[]): string | null {
  const reachableLocally = sockets.some((s) =>
    ["0.0.0.0", "::", "::1"].includes(s.address) || s.address.startsWith("127."),
  );
  if (reachableLocally) return `http://localhost:${port}`;
  const ipv4 = sockets.find((s) => s.family === 4);
  return ipv4 ? `http://${ipv4.address}:${port}` : null;
}

/** A port counts as taken if anything listens on it, on any address (research.md "Ports"). */
export function isPortFree(port: number, sockets: ListeningSocket[]): boolean {
  return !sockets.some((s) => s.port === port);
}

/** The next free ports above `port`, never below 1024. */
export function suggestPorts(port: number, sockets: ListeningSocket[], count = SUGGESTION_COUNT): number[] {
  const taken = new Set(sockets.map((s) => s.port));
  const suggestions: number[] = [];
  for (let candidate = Math.max(port + 1, LOWEST_SUGGESTED_PORT); candidate <= 65_535; candidate++) {
    if (!taken.has(candidate)) suggestions.push(candidate);
    if (suggestions.length === count) break;
  }
  return suggestions;
}

export interface PortServiceDependencies {
  portHost: PortHost;
  processes: Pick<ProcessService, "inspect">;
  actions: Pick<ActionRepository, "listPortExpectations">;
}

export class PortService {
  constructor(private readonly deps: PortServiceDependencies) {}

  /** Built from a process view the caller already has (the sampler shares one per tick). */
  async entries(view: ProcessView | null): Promise<PortEntry[]> {
    return buildPortEntries(await this.deps.portHost.listListening(), view, this.deps.actions.listPortExpectations());
  }

  async list(): Promise<{ sampledAt: number; ports: PortEntry[] }> {
    const [sockets, view] = await Promise.all([this.deps.portHost.listListening(), this.inspectOrNull()]);
    return {
      sampledAt: Date.now(),
      ports: buildPortEntries(sockets, view, this.deps.actions.listPortExpectations()),
    };
  }

  async check(port: number): Promise<{ port: number; free: boolean; entry: PortEntry | null; suggestions: number[] }> {
    const sockets = await this.deps.portHost.listListening();
    if (isPortFree(port, sockets)) return { port, free: true, entry: null, suggestions: [] };
    const entry = await this.describe(port, sockets);
    return { port, free: false, entry, suggestions: suggestPorts(port, sockets) };
  }

  /**
   * The pre-start check (FR-017): which of `ports` are taken, by whom, and what
   * is free instead. null when all are free. Reads the socket table first and
   * looks up holders only when something is actually taken.
   */
  async conflicts(ports: number[]): Promise<PortConflictReport | null> {
    if (ports.length === 0) return null;
    const sockets = await this.deps.portHost.listListening();
    const taken = ports.filter((port) => !isPortFree(port, sockets));
    if (taken.length === 0) return null;
    const view = await this.inspectOrNull();
    const entries = buildPortEntries(
      sockets.filter((s) => taken.includes(s.port)),
      view,
      this.deps.actions.listPortExpectations(),
    );
    return {
      conflicts: entries.map((entry) => ({ port: entry.port, entry })),
      suggestions: Object.fromEntries(taken.map((port) => [port, suggestPorts(port, sockets)])),
    };
  }

  private async describe(port: number, sockets: ListeningSocket[]): Promise<PortEntry | null> {
    const view = await this.inspectOrNull();
    const holders = sockets.filter((s) => s.port === port);
    return buildPortEntries(holders, view, this.deps.actions.listPortExpectations())[0] ?? null;
  }

  /** Holder names are a nicety: without process information, ports are still reported by PID. */
  private async inspectOrNull(): Promise<ProcessView | null> {
    try {
      return await this.deps.processes.inspect();
    } catch {
      return null;
    }
  }
}

/** "Port 3000 is in use by node.exe (PID 1234)" — the conflict's one-line summary. */
export function describeConflict(report: PortConflictReport): string {
  return report.conflicts
    .map(({ port, entry }) => {
      const holder = entry.holders[0];
      if (!holder) return `Port ${port} is in use`;
      return `Port ${port} is in use by ${holder.name ?? "a process"} (PID ${holder.pid})`;
    })
    .join("; ");
}
