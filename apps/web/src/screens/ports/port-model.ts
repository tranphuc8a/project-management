import type {
  PortBindingDto,
  PortListenerDto,
  PortOwnerDto,
  PortPreflightDto,
} from '@dwp/contracts';
import { ApiClientError } from '../../api/client';
import { errorCodeOf, labelTable, serverContentText, translate } from '../../i18n';

// Pure logic of the Ports screen and of the run preflight, kept apart for unit tests.

export type OwnerKind = 'managed' | 'unmanaged' | 'unknown';

export const ownerKindLabels: Record<OwnerKind, string> = labelTable({
  managed: 'port.owner.managed',
  unmanaged: 'port.owner.unmanaged',
  unknown: 'port.owner.unknown',
});

export const ownerKindDescriptions: Record<OwnerKind, string> = labelTable({
  managed: 'port.owner.managed.description',
  unmanaged: 'port.owner.unmanaged.description',
  unknown: 'port.owner.unknown.description',
});

/** `managed` follows process identity (never the port), `unknown` when the owner is hidden. */
export function ownerKind(owner: PortOwnerDto | null | undefined): OwnerKind {
  if (!owner) return 'unknown';
  return owner.managed ? 'managed' : 'unmanaged';
}

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * Short name of the program that holds a port: its executable without the directory, plus the
 * script or tool it was started with when the first argument is not an option
 * (`node server.js`, `node vite`, `postgres`).
 */
export function ownerName(owner: Pick<PortOwnerDto, 'command' | 'args'>): string {
  const program = baseName(owner.command);
  const first = owner.args[0];
  return first && !first.startsWith('-') ? `${program} ${baseName(first)}` : program;
}

export function describeOwner(owner: PortOwnerDto | null | undefined): string {
  if (!owner) return translate('pt.ownerUnknown');
  const command = [owner.command, ...owner.args].join(' ');
  return translate('pt.owner.pidCommand', { pid: owner.pid, command });
}

export const PORT_MIN = 1;
export const PORT_MAX = 65_535;

export function isValidPort(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= PORT_MIN && value <= PORT_MAX
  );
}

export type PortParse = { ok: true; port: number } | { ok: false; error: string };

/** Parses a typed port: digits only, 1-65535. */
export function parsePortInput(text: string): PortParse {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: translate('pt.parse.empty') };
  if (!/^\d+$/.test(trimmed)) return { ok: false, error: translate('pt.parse.digits') };
  const port = Number(trimmed);
  if (!isValidPort(port)) return { ok: false, error: translate('pt.parse.range') };
  return { ok: true, port };
}

/** The first suggested port that is valid and differs from the one in conflict. */
export function chooseSuggestion(
  suggestions: readonly number[],
  conflicting: number | null,
): number | null {
  return suggestions.find((port) => isValidPort(port) && port !== conflicting) ?? null;
}

/** Suggestions the UI offers: valid, distinct, not the conflicting port, at most `limit`. */
export function usableSuggestions(
  suggestions: readonly number[],
  conflicting: number | null,
  limit = 3,
): number[] {
  const result: number[] = [];
  for (const port of suggestions) {
    if (isValidPort(port) && port !== conflicting && !result.includes(port)) result.push(port);
    if (result.length >= limit) break;
  }
  return result;
}

export function listenerKey(listener: PortListenerDto): string {
  return `${listener.family}:${listener.address}:${listener.port}`;
}

export type PreflightOutcome =
  | { kind: 'clear' }
  | {
      kind: 'conflict';
      port: number;
      owner: PortOwnerDto | null;
      ownerUnknown: boolean;
      suggestions: number[];
    };

/** Whether the run may proceed silently (`clear`) or the user must decide (`conflict`). */
export function preflightOutcome(result: PortPreflightDto): PreflightOutcome {
  if (!result.conflict || result.port === null) return { kind: 'clear' };
  return {
    kind: 'conflict',
    port: result.port,
    owner: result.owner,
    ownerUnknown: result.ownerUnknown || result.owner === null,
    suggestions: usableSuggestions(result.suggestions, result.port),
  };
}

/** An action needs a preflight only when it has a port configured. */
export function needsPreflight(action: { port?: number | null | undefined }): boolean {
  return isValidPort(action.port);
}

export type BindingFailure = { conflict: boolean; message: string };

/** Binding errors: `BINDING_CONFLICT` (409) is shown as such; the rest keep the server message. */
export function describeBindingError(error: unknown): BindingFailure {
  const code = errorCodeOf(error);
  const status = error instanceof ApiClientError ? error.status : 0;
  if (code === 'BINDING_CONFLICT' || status === 409) {
    return { conflict: true, message: translate('err.BINDING_CONFLICT.desc') };
  }
  if (code === 'BINDING_NOT_FOUND' || code === 'BINDING_TARGET_NOT_FOUND' || status === 404) {
    return { conflict: false, message: translate('err.BINDING_NOT_FOUND.desc') };
  }
  if (code === 'INVALID_PORT') {
    return { conflict: false, message: translate('err.INVALID_PORT.desc') };
  }
  return {
    conflict: false,
    message: serverContentText(error instanceof Error ? error.message : null),
  };
}

export function bindingTargetLabel(
  binding: Pick<PortBindingDto, 'projectId' | 'actionId'>,
  projectName: (id: string) => string,
  actionName: (id: string) => string,
): string {
  const project = projectName(binding.projectId);
  return binding.actionId
    ? `${project} · ${actionName(binding.actionId)}`
    : translate('pt.target.wholeProject', { project });
}
