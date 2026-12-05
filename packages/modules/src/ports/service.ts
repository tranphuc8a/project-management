import type {
  CreatePortBindingRequest,
  PortBindingDto,
  PortCheckDto,
  PortErrorCode,
  PortListDto,
  PortListenerDto,
  PortOwnerDto,
  PortPreflightDto,
  PortSuggestionsDto,
  ProcessDto,
  UpdatePortBindingRequest,
} from '@dwp/contracts';
import type { ListenerSnapshot, PortInspector, TcpListener } from '@dwp/host';
import {
  PortBindingConflictError as StoragePortBindingConflictError,
  type PortBindingRecord,
  type PortBindingsRepository,
  type ProjectsRepository,
} from '@dwp/storage';

export class PortServiceError extends Error {
  readonly code: PortErrorCode;

  constructor(code: PortErrorCode, message: string) {
    super(message);
    this.name = 'PortServiceError';
    this.code = code;
  }
}

/** The subset of `ProcessesService` this service needs to turn pids into owners. */
export interface ProcessLookup {
  lookup(pids: readonly number[]): Promise<Map<number, ProcessDto>>;
}

export interface PortsServiceDeps {
  ports: PortInspector;
  processes: ProcessLookup;
  bindings: PortBindingsRepository;
  projects: ProjectsRepository;
}

/** First port offered as an alternative; below it privileged and well-known ports live. */
const MIN_SUGGESTED_PORT = 1024;
const MAX_PORT = 65_535;
/** How far from the requested port suggestions are searched. */
const SUGGESTION_RADIUS = 200;
const DEFAULT_SUGGESTIONS = 3;

function assertPort(port: number): void {
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new PortServiceError(
      'INVALID_PORT',
      `Port must be an integer between 1 and ${MAX_PORT}.`,
    );
  }
}

function toBindingDto(record: PortBindingRecord): PortBindingDto {
  return { ...record };
}

function toOwnerDto(process: ProcessDto): PortOwnerDto {
  return {
    pid: process.pid,
    command: process.command,
    args: process.args,
    startTicks: process.startTicks,
    user: process.user,
    status: process.status,
    managed: process.managed,
    executionId: process.executionId,
    projectId: process.projectId,
    actionId: process.actionId,
  };
}

/**
 * TCP port checks, project/action bindings, and conflict preflight. It only ever observes: a busy
 * port is reported with its owner and alternatives, the owner is never stopped from here.
 */
export class PortsService {
  private readonly deps: PortsServiceDeps;

  constructor(deps: PortsServiceDeps) {
    this.deps = deps;
  }

  /** Listening TCP sockets with resolved owners and the bindings configured for each port. */
  async list(options: { query?: string } = {}): Promise<PortListDto> {
    const snapshot = await this.deps.ports.listListeners();
    const owners = await this.resolveOwners(snapshot);
    const bindings = this.deps.bindings.list();
    const query = options.query?.trim().toLowerCase();
    const listeners = snapshot.listeners
      .map((listener): PortListenerDto => ({
        port: listener.port,
        address: listener.address,
        family: listener.family,
        pid: listener.pid,
        owner: listener.pid === null ? null : (owners.get(listener.pid) ?? null),
        bindings: bindings.filter((binding) => binding.port === listener.port).map(toBindingDto),
      }))
      .filter(
        (listener) =>
          !query ||
          String(listener.port) === query ||
          (listener.owner?.command.toLowerCase().includes(query) ?? false) ||
          (listener.owner?.args.some((arg) => arg.toLowerCase().includes(query)) ?? false),
      );
    return { listeners, unreadableProcesses: snapshot.unreadableProcesses };
  }

  async check(port: number): Promise<PortCheckDto> {
    return (await this.inspect(port)).check;
  }

  /**
   * Up to `count` free ports closest to `port` (upwards first, then downwards), skipping ports
   * with a listener or bound to any project/action binding.
   */
  async suggest(port: number, count = DEFAULT_SUGGESTIONS): Promise<PortSuggestionsDto> {
    assertPort(port);
    const snapshot = await this.deps.ports.listListeners();
    return { port, suggestions: await this.findSuggestions(port, count, snapshot) };
  }

  /**
   * Conflict detection before an action starts. The port comes from the request, else the action's
   * own port, else its binding. A conflict never stops the owner; it explains it and proposes ports.
   */
  async preflight(request: { actionId: string; port?: number }): Promise<PortPreflightDto> {
    const action = this.deps.projects.getAction(request.actionId);
    if (!action) {
      throw new PortServiceError(
        'BINDING_TARGET_NOT_FOUND',
        `Action not found: ${request.actionId}`,
      );
    }
    const resolved = this.resolveActionPort(request, action.port);
    if (resolved.port === null) {
      return {
        actionId: action.id,
        port: null,
        source: 'none',
        conflict: false,
        owner: null,
        ownerUnknown: false,
        suggestions: [],
      };
    }
    const { check, snapshot } = await this.inspect(resolved.port);
    if (check.available) {
      return {
        actionId: action.id,
        port: resolved.port,
        source: resolved.source,
        conflict: false,
        owner: null,
        ownerUnknown: false,
        suggestions: [],
      };
    }
    return {
      actionId: action.id,
      port: resolved.port,
      source: resolved.source,
      conflict: true,
      owner: check.owner,
      ownerUnknown: check.ownerUnknown,
      suggestions: await this.findSuggestions(resolved.port, DEFAULT_SUGGESTIONS, snapshot),
    };
  }

  // ---- Bindings ----------------------------------------------------------------------------

  listBindings(filter: { projectId?: string; actionId?: string; port?: number } = {}) {
    return this.deps.bindings.list(filter).map(toBindingDto);
  }

  getBinding(id: string): PortBindingDto {
    return toBindingDto(this.requireBinding(id));
  }

  createBinding(request: CreatePortBindingRequest): PortBindingDto {
    assertPort(request.port);
    if (!this.deps.projects.getProject(request.projectId)) {
      throw new PortServiceError(
        'BINDING_TARGET_NOT_FOUND',
        `Project not found: ${request.projectId}`,
      );
    }
    if (request.actionId !== undefined && request.actionId !== null) {
      const action = this.deps.projects.getAction(request.actionId);
      if (!action || action.projectId !== request.projectId) {
        throw new PortServiceError(
          'BINDING_TARGET_NOT_FOUND',
          `Action ${request.actionId} does not belong to project ${request.projectId}.`,
        );
      }
    }
    try {
      return toBindingDto(
        this.deps.bindings.create({
          projectId: request.projectId,
          port: request.port,
          ...(request.actionId === undefined ? {} : { actionId: request.actionId }),
          ...(request.label === undefined ? {} : { label: request.label }),
        }),
      );
    } catch (error) {
      throw this.translate(error);
    }
  }

  updateBinding(id: string, request: UpdatePortBindingRequest): PortBindingDto {
    this.requireBinding(id);
    if (request.port !== undefined) assertPort(request.port);
    try {
      return toBindingDto(
        this.deps.bindings.update(id, {
          ...(request.port === undefined ? {} : { port: request.port }),
          ...(request.label === undefined ? {} : { label: request.label }),
        }),
      );
    } catch (error) {
      throw this.translate(error);
    }
  }

  deleteBinding(id: string): void {
    if (!this.deps.bindings.delete(id)) {
      throw new PortServiceError('BINDING_NOT_FOUND', `Port binding not found: ${id}`);
    }
  }

  // ---- Internals ---------------------------------------------------------------------------

  /** One availability check plus the listener snapshot it was based on (reused for suggestions). */
  private async inspect(
    port: number,
  ): Promise<{ check: PortCheckDto; snapshot: ListenerSnapshot }> {
    assertPort(port);
    let snapshot = await this.deps.ports.listListeners();
    let holders = snapshot.listeners.filter((listener) => listener.port === port);
    const bindings = this.deps.bindings.list({ port }).map(toBindingDto);
    if (holders.length === 0) {
      if (await this.deps.ports.isAvailable(port)) {
        return {
          check: { port, available: true, owner: null, ownerUnknown: false, bindings },
          snapshot,
        };
      }
      // The bind test failed although the first listing saw no listener: someone bound the port
      // in between, or its owner is not visible. Look once more before giving up on the owner.
      snapshot = await this.deps.ports.listListeners();
      holders = snapshot.listeners.filter((listener) => listener.port === port);
    }
    const owner = holders.length === 0 ? null : await this.resolveOwner(holders);
    return {
      check: { port, available: false, owner, ownerUnknown: owner === null, bindings },
      snapshot,
    };
  }

  private resolveActionPort(
    request: { actionId: string; port?: number },
    actionPort: number | null,
  ): {
    port: number | null;
    source: 'request' | 'action' | 'binding';
  } {
    if (request.port !== undefined) {
      assertPort(request.port);
      return { port: request.port, source: 'request' };
    }
    if (actionPort !== null) return { port: actionPort, source: 'action' };
    const binding = this.deps.bindings.list({ actionId: request.actionId })[0];
    if (binding) return { port: binding.port, source: 'binding' };
    return { port: null, source: 'binding' };
  }

  private async findSuggestions(
    port: number,
    count: number,
    snapshot: ListenerSnapshot,
  ): Promise<number[]> {
    const wanted = Math.max(0, Math.min(count, 10));
    const taken = new Set<number>(snapshot.listeners.map((listener) => listener.port));
    for (const binding of this.deps.bindings.list()) taken.add(binding.port);
    taken.add(port);

    const suggestions: number[] = [];
    for (
      let distance = 1;
      distance <= SUGGESTION_RADIUS && suggestions.length < wanted;
      distance++
    ) {
      for (const candidate of [port + distance, port - distance]) {
        if (suggestions.length >= wanted) break;
        if (candidate < MIN_SUGGESTED_PORT || candidate > MAX_PORT || taken.has(candidate))
          continue;
        if (await this.deps.ports.isAvailable(candidate)) suggestions.push(candidate);
      }
    }
    return suggestions;
  }

  private async resolveOwner(holders: readonly TcpListener[]): Promise<PortOwnerDto | null> {
    const pids = [...new Set(holders.flatMap((listener) => listener.pids))].sort((a, b) => a - b);
    if (pids.length === 0) return null;
    const resolved = await this.deps.processes.lookup(pids);
    // Prefer a portal-managed holder so the UI can offer the safe stop path.
    const candidates = pids
      .map((pid) => resolved.get(pid))
      .filter((process): process is ProcessDto => process !== undefined);
    const chosen = candidates.find((process) => process.managed) ?? candidates[0];
    return chosen ? toOwnerDto(chosen) : null;
  }

  private async resolveOwners(snapshot: ListenerSnapshot): Promise<Map<number, PortOwnerDto>> {
    const pids = [...new Set(snapshot.listeners.flatMap((listener) => listener.pids))];
    const resolved = await this.deps.processes.lookup(pids);
    return new Map([...resolved.entries()].map(([pid, process]) => [pid, toOwnerDto(process)]));
  }

  private requireBinding(id: string): PortBindingRecord {
    const binding = this.deps.bindings.get(id);
    if (!binding) throw new PortServiceError('BINDING_NOT_FOUND', `Port binding not found: ${id}`);
    return binding;
  }

  private translate(error: unknown): unknown {
    if (error instanceof StoragePortBindingConflictError) {
      return new PortServiceError('BINDING_CONFLICT', error.message);
    }
    if (error instanceof RangeError) return new PortServiceError('INVALID_PORT', error.message);
    return error;
  }
}
