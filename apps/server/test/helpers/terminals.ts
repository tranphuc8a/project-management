import { readFileSync } from 'node:fs';
import type { TerminalSessionDto, TerminalSnapshotDto } from '@dwp/contracts';
import type { ApiFixture } from './api-fixture';

/** Real PTY tests need a POSIX shell; Windows is covered by the host-level tests. */
export const PTY_TESTS_SUPPORTED = process.platform !== 'win32';

export const BASH = '/bin/bash';

export async function waitUntil<T>(
  description: string,
  probe: () => T | undefined | false | Promise<T | undefined | false>,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${description}.`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** A deterministic bash profile (no rc files, short prompt) used as the default one. */
export async function addBashProfile(
  api: ApiFixture['api'],
  extra: Record<string, unknown> = {},
): Promise<string> {
  const response = await api('POST', '/api/v1/terminal-profiles', {
    name: 'test-bash',
    executable: BASH,
    args: ['--norc', '--noprofile'],
    env: { PS1: 'READY> ', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    isDefault: true,
    ...extra,
  });
  if (response.statusCode !== 201) throw new Error(`Profile setup failed: ${response.body}`);
  return response.json().data.id as string;
}

export async function openTerminal(
  fixture: ApiFixture,
  body: Record<string, unknown> = {},
): Promise<TerminalSessionDto> {
  const response = await fixture.api('POST', '/api/v1/terminals', {
    projectId: fixture.projectId,
    cols: 100,
    rows: 30,
    ...body,
  });
  if (response.statusCode !== 201) throw new Error(`Open failed: ${response.body}`);
  return response.json().data as TerminalSessionDto;
}

export async function snapshotOf(
  fixture: ApiFixture,
  sessionId: string,
  afterSeq?: number,
): Promise<{ session: TerminalSessionDto; snapshot: TerminalSnapshotDto }> {
  const query = afterSeq === undefined ? '' : `?afterSeq=${afterSeq}`;
  const response = await fixture.api('GET', `/api/v1/terminals/${sessionId}/snapshot${query}`);
  if (response.statusCode !== 200) throw new Error(`Snapshot failed: ${response.body}`);
  return response.json().data;
}

/** Types into the session through the service (the REST API has no input route by design). */
export function type(fixture: ApiFixture, sessionId: string, text: string): void {
  fixture.server.projectsRuntime.terminals.input(sessionId, text);
}

/** Polls the session's scrollback until `matcher` finds something in it. */
export async function waitForOutput(
  fixture: ApiFixture,
  sessionId: string,
  matcher: RegExp | string,
  timeoutMs = 10_000,
): Promise<string> {
  return waitUntil(
    `terminal output ${String(matcher)}`,
    async () => {
      const { snapshot } = await snapshotOf(fixture, sessionId);
      const found =
        typeof matcher === 'string' ? snapshot.data.includes(matcher) : matcher.test(snapshot.data);
      return found ? snapshot.data : undefined;
    },
    timeoutMs,
  );
}

/** True while the process runs (a zombie waiting to be reaped does not count). */
export function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return !stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z');
  } catch {
    return true;
  }
}
