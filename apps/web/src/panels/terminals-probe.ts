import type { ApiDataResponse, TerminalSessionStateDto } from '@dwp/contracts';
import { ApiClientError, apiRequest } from '../api/client';
import { labelTable } from '../i18n';

// The Terminals tab only needs to know whether the backend has terminals and which sessions exist.
// The full client (open, attach, input) belongs to the Terminals screen; this is read-only and
// feature-detecting: a backend without `GET /terminals` answers 404/405/501, which is "not ready
// yet", never an error to show in red.

export type TerminalSessionState = TerminalSessionStateDto;

export type PanelTerminalSession = {
  id: string;
  name: string;
  cwd: string;
  projectId: string | null;
  state: TerminalSessionState;
  exitCode: number | null;
  recoverable: boolean;
};

export const panelTerminalKeys = {
  list: ['panels', 'terminals', 'list'] as const,
};

/** `{sessions}` is the contract shape; a bare array is tolerated too. */
export function normalizeSessions(data: unknown): PanelTerminalSession[] {
  const source = Array.isArray(data)
    ? data
    : Array.isArray((data as { sessions?: unknown } | null)?.sessions)
      ? ((data as { sessions: unknown[] }).sessions as unknown[])
      : [];
  return source.filter(
    (item): item is PanelTerminalSession =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as { id?: unknown }).id === 'string' &&
      typeof (item as { state?: unknown }).state === 'string',
  );
}

export async function listTerminalSessions(): Promise<PanelTerminalSession[]> {
  const response = await apiRequest<ApiDataResponse<unknown>>('/terminals');
  return normalizeSessions(response.data);
}

/** True when the backend simply does not offer terminals (yet). */
export function isTerminalsUnavailable(error: unknown): boolean {
  return (
    error instanceof ApiClientError &&
    (error.status === 404 || error.status === 405 || error.status === 501)
  );
}

const STATE_LABELS: Record<TerminalSessionState, string> = labelTable({
  running: 'panel.terminals.state.running',
  exited: 'panel.terminals.state.exited',
  closed: 'panel.terminals.state.closed',
  lost: 'panel.terminals.state.lost',
});

export function terminalStateLabel(state: TerminalSessionState): string {
  return STATE_LABELS[state] ?? String(state);
}

/** Shared `StatusTag` process state for a terminal session state. */
export function terminalStatusKey(
  state: TerminalSessionState,
): 'Running' | 'Exited' | 'Stopped' | 'Orphan' {
  if (state === 'running') return 'Running';
  if (state === 'exited') return 'Exited';
  if (state === 'lost') return 'Orphan';
  return 'Stopped';
}
