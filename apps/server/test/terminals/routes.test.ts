import { chmod, mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellDetectResultDto, TerminalProfileDto, TerminalSessionDto } from '@dwp/contracts';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';
import {
  BASH,
  PTY_TESTS_SUPPORTED,
  addBashProfile,
  openTerminal,
  processExists,
  snapshotOf,
  type as typeInto,
  waitForOutput,
  waitUntil,
} from '../helpers/terminals';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

describe.skipIf(!PTY_TESTS_SUPPORTED)('terminal routes (real PTY)', () => {
  let fixture: ApiFixture;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture({ maxTerminalSessions: 3 });
  });

  afterEach(async () => {
    // Closing the server stops every shell the test left behind.
    await fixture.close();
  });

  describe('authentication and validation', () => {
    it('requires the local session on every terminal route', async () => {
      for (const [method, url] of [
        ['GET', '/api/v1/terminals'],
        ['POST', '/api/v1/terminals'],
        ['GET', '/api/v1/terminals/shells'],
        ['GET', '/api/v1/terminal-profiles'],
        ['GET', '/api/v1/terminals/x/log'],
      ] as const) {
        const response = await fixture.server.inject({
          method,
          url,
          headers: { host: '127.0.0.1:7800', origin: 'http://127.0.0.1:5180' },
        });
        expect(response.statusCode, `${method} ${url}`).toBe(401);
      }
    });

    it('rejects malformed bodies and queries with VALIDATION_FAILED', async () => {
      const cases: Array<[string, string, object]> = [
        ['POST', '/api/v1/terminals', { projectId: fixture.projectId, cols: 0, rows: 24 }],
        ['POST', '/api/v1/terminals', { projectId: fixture.projectId, cols: 80, rows: 501 }],
        ['POST', '/api/v1/terminals', { cols: 80, rows: 24 }],
        ['POST', '/api/v1/terminal-profiles', { name: '', executable: BASH }],
        ['POST', '/api/v1/terminal-profiles', { name: 'x', executable: 'a\nb' }],
        ['PATCH', '/api/v1/terminal-profiles/anything', {}],
      ];
      for (const [method, url, payload] of cases) {
        const response = await api(method as 'POST', url, payload);
        expect(response.statusCode, `${method} ${url} ${JSON.stringify(payload)}`).toBe(400);
        expect(response.json().error.code).toBe('VALIDATION_FAILED');
      }
      expect((await api('GET', '/api/v1/terminals?includeClosed=maybe')).statusCode).toBe(400);
      expect((await api('GET', '/api/v1/terminals/x/snapshot?afterSeq=-1')).statusCode).toBe(400);
    });

    it('answers 404 for unknown sessions and profiles', async () => {
      for (const [method, url, payload] of [
        ['GET', '/api/v1/terminals/nope', undefined],
        ['PATCH', '/api/v1/terminals/nope', { name: 'x' }],
        ['DELETE', '/api/v1/terminals/nope', undefined],
        ['POST', '/api/v1/terminals/nope/resize', { cols: 80, rows: 24 }],
        ['GET', '/api/v1/terminals/nope/snapshot', undefined],
        ['GET', '/api/v1/terminals/nope/log', undefined],
      ] as const) {
        const response = await api(method, url, payload);
        expect(response.statusCode, `${method} ${url}`).toBe(404);
        expect(response.json().error.details.errorCode).toBe('TERMINAL_NOT_FOUND');
      }
      for (const [method, url, payload] of [
        ['PATCH', '/api/v1/terminal-profiles/nope', { name: 'x' }],
        ['DELETE', '/api/v1/terminal-profiles/nope', undefined],
        ['POST', '/api/v1/terminal-profiles/nope/default', undefined],
      ] as const) {
        const response = await api(method, url, payload);
        expect(response.statusCode, `${method} ${url}`).toBe(404);
        expect(response.json().error.details.errorCode).toBe('TERMINAL_PROFILE_NOT_FOUND');
      }
    });
  });

  describe('shells and profiles', () => {
    it('detects shells with their availability', async () => {
      const response = await api('GET', '/api/v1/terminals/shells');
      expect(response.statusCode).toBe(200);
      const detected = response.json().data as ShellDetectResultDto;
      expect(detected.platform).toBe('linux');
      const bash = detected.shells.find((shell) => shell.name === 'bash');
      expect(bash).toMatchObject({ available: true, reason: null });
      for (const shell of detected.shells) {
        expect(shell.available === (shell.reason === null)).toBe(true);
      }
    });

    it('seeds a default profile on first use', async () => {
      const response = await api('GET', '/api/v1/terminal-profiles');
      const { profiles } = response.json().data as { profiles: TerminalProfileDto[] };
      expect(profiles).toHaveLength(1);
      expect(profiles[0]).toMatchObject({ isDefault: true, available: true });
    });

    it('creates, lists, updates, defaults and deletes profiles', async () => {
      const first = await api('POST', '/api/v1/terminal-profiles', {
        name: 'Bash plain',
        executable: BASH,
        args: ['--norc'],
        env: { FOO: 'bar' },
        startupCommand: 'echo hi',
        isDefault: true,
      });
      expect(first.statusCode).toBe(201);
      const created = first.json().data as TerminalProfileDto;
      expect(created).toMatchObject({
        name: 'Bash plain',
        args: ['--norc'],
        env: { FOO: 'bar' },
        startupCommand: 'echo hi',
        isDefault: true,
        available: true,
        unavailableReason: null,
      });

      const second = await api('POST', '/api/v1/terminal-profiles', {
        name: 'Other',
        executable: BASH,
      });
      const other = second.json().data as TerminalProfileDto;
      expect(other.isDefault).toBe(false);

      // case-insensitive duplicate name
      const duplicate = await api('POST', '/api/v1/terminal-profiles', {
        name: 'bash PLAIN',
        executable: BASH,
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error).toMatchObject({
        code: 'CONFLICT',
        details: { errorCode: 'TERMINAL_PROFILE_NAME_CONFLICT' },
      });

      const patched = await api('PATCH', `/api/v1/terminal-profiles/${other.id}`, {
        name: 'Renamed',
        args: ['-l'],
        cwdDefault: 'sub',
        startupCommand: null,
      });
      expect(patched.statusCode).toBe(200);
      expect(patched.json().data).toMatchObject({
        name: 'Renamed',
        args: ['-l'],
        cwdDefault: 'sub',
        startupCommand: null,
      });

      const promoted = await api('POST', `/api/v1/terminal-profiles/${other.id}/default`);
      expect(promoted.json().data.isDefault).toBe(true);
      const listed = (await api('GET', '/api/v1/terminal-profiles')).json().data
        .profiles as TerminalProfileDto[];
      expect(listed.filter((profile) => profile.isDefault).map((profile) => profile.id)).toEqual([
        other.id,
      ]);

      expect((await api('DELETE', `/api/v1/terminal-profiles/${created.id}`)).statusCode).toBe(204);
      expect((await api('DELETE', `/api/v1/terminal-profiles/${created.id}`)).statusCode).toBe(404);
    });

    it('refuses secret-looking environment names without echoing values', async () => {
      const response = await api('POST', '/api/v1/terminal-profiles', {
        name: 'Leaky',
        executable: BASH,
        env: { API_TOKEN: 'super-secret-value', FOO: 'ok' },
      });
      expect(response.statusCode).toBe(422);
      expect(response.json().error.details).toMatchObject({
        errorCode: 'TERMINAL_PROFILE_SECRET_ENV',
        names: ['API_TOKEN'],
      });
      expect(response.body).not.toContain('super-secret-value');
      const patch = await api('PATCH', '/api/v1/terminal-profiles/whatever', {
        env: { DB_PASSWORD: 'x' },
      });
      expect(patch.statusCode).toBe(422);
      expect(patch.json().error.details.errorCode).toBe('TERMINAL_PROFILE_SECRET_ENV');
    });

    it('rejects a profile for an unknown project', async () => {
      const response = await api('POST', '/api/v1/terminal-profiles', {
        name: 'Orphan',
        executable: BASH,
        projectId: 'no-such-project',
      });
      expect(response.statusCode).toBe(404);
      expect(response.json().error.details.errorCode).toBe('TERMINAL_PROJECT_NOT_FOUND');
    });

    it('reports a profile whose executable is gone as unavailable', async () => {
      const created = await api('POST', '/api/v1/terminal-profiles', {
        name: 'Ghost',
        executable: '/definitely/not/installed/shell',
      });
      expect(created.statusCode).toBe(201);
      expect(created.json().data).toMatchObject({
        available: false,
        unavailableReason: 'executable_not_found',
      });
    });
  });

  describe('opening sessions', () => {
    it('opens a shell in the project directory and lists it', async () => {
      const profileId = await addBashProfile(api);
      const session = await openTerminal(fixture);
      expect(session).toMatchObject({
        profileId,
        projectId: fixture.projectId,
        name: 'test-bash',
        state: 'running',
        cols: 100,
        rows: 30,
        recoverable: true,
        lostReason: null,
        exitCode: null,
      });
      expect(session.cwd).toBe(await realpath(fixture.projectPath));

      const second = await openTerminal(fixture);
      expect(second.name).toBe('test-bash 2');

      const listed = (await api('GET', '/api/v1/terminals')).json().data
        .sessions as TerminalSessionDto[];
      expect(listed.map((entry) => entry.id).sort()).toEqual([session.id, second.id].sort());
      const filtered = (await api('GET', '/api/v1/terminals?projectId=other')).json().data;
      expect(filtered.sessions).toEqual([]);

      expect((await api('GET', `/api/v1/terminals/${session.id}`)).json().data.id).toBe(session.id);
    });

    it('starts in the requested sub directory and runs the profile startup command', async () => {
      await addBashProfile(api, { startupCommand: 'echo started-$((20+1))' });
      const session = await openTerminal(fixture, { cwd: 'sub' });
      expect(session.cwd).toBe(await realpath(join(fixture.projectPath, 'sub')));
      await waitForOutput(fixture, session.id, 'started-21');
      typeInto(fixture, session.id, 'pwd\n');
      await waitForOutput(fixture, session.id, new RegExp(`${session.cwd}\\r?\\n`));
    });

    it('uses the profile working directory when no cwd is requested', async () => {
      await addBashProfile(api, { cwdDefault: 'sub' });
      const session = await openTerminal(fixture);
      expect(session.cwd).toBe(await realpath(join(fixture.projectPath, 'sub')));
    });

    it('gives the shell a TERM and does not leak backend secrets', async () => {
      const previous = process.env['DWP_TEST_BACKEND_SECRET'];
      process.env['DWP_TEST_BACKEND_SECRET'] = 'must-not-reach-the-shell';
      try {
        await addBashProfile(api);
        const session = await openTerminal(fixture);
        typeInto(fixture, session.id, 'echo T=$TERM S=${DWP_TEST_BACKEND_SECRET:-unset}\n');
        const output = await waitForOutput(fixture, session.id, /\bT=\S+ S=unset\r?\n/);
        expect(output).not.toContain('must-not-reach-the-shell');
      } finally {
        if (previous === undefined) delete process.env['DWP_TEST_BACKEND_SECRET'];
        else process.env['DWP_TEST_BACKEND_SECRET'] = previous;
      }
    });

    it('refuses a working directory outside the project', async () => {
      await addBashProfile(api);
      await mkdir(join(fixture.projectPath, 'inner'), { recursive: true });
      for (const cwd of [
        fixture.outsidePath,
        'linked-outside', // symlink out of the project
        '..',
        '/',
        join(fixture.projectPath, '..'),
      ]) {
        const response = await api('POST', '/api/v1/terminals', {
          projectId: fixture.projectId,
          cols: 80,
          rows: 24,
          cwd,
        });
        expect(response.statusCode, cwd).toBe(403);
        expect(response.json().error, cwd).toMatchObject({
          code: 'PATH_NOT_ALLOWED',
          details: { errorCode: 'TERMINAL_CWD_NOT_ALLOWED' },
        });
      }
      const missing = await api('POST', '/api/v1/terminals', {
        projectId: fixture.projectId,
        cols: 80,
        rows: 24,
        cwd: 'does-not-exist',
      });
      expect(missing.statusCode).toBe(403);
      expect(missing.json().error.details.errorCode).toBe('TERMINAL_CWD_INVALID');
      // nothing was started by the refused attempts
      expect((await api('GET', '/api/v1/terminals')).json().data.sessions).toEqual([]);
    });

    it('refuses a profile working directory that escapes the project', async () => {
      const created = await api('POST', '/api/v1/terminal-profiles', {
        name: 'Escape',
        executable: BASH,
        cwdDefault: fixture.outsidePath,
      });
      const response = await api('POST', '/api/v1/terminals', {
        projectId: fixture.projectId,
        profileId: created.json().data.id,
        cols: 80,
        rows: 24,
      });
      expect(response.statusCode).toBe(403);
      expect(response.json().error.details.errorCode).toBe('TERMINAL_CWD_NOT_ALLOWED');
    });

    it('reports an unavailable shell and never substitutes another one', async () => {
      await addBashProfile(api);
      const notExecutable = join(fixture.projectPath, 'not-executable');
      await writeFile(notExecutable, '#!/bin/sh\n');
      await chmod(notExecutable, 0o644);
      const cases: Array<[string, string]> = [
        ['/definitely/not/installed/shell', 'executable_not_found'],
        [notExecutable, 'not_executable'],
        [fixture.projectPath, 'not_a_file'],
      ];
      for (const [index, [executable, reason]] of cases.entries()) {
        const profile = await api('POST', '/api/v1/terminal-profiles', {
          name: `broken-${index}`,
          executable,
        });
        expect(profile.json().data.unavailableReason, executable).toBe(reason);
        const response = await api('POST', '/api/v1/terminals', {
          projectId: fixture.projectId,
          profileId: profile.json().data.id,
          cols: 80,
          rows: 24,
        });
        expect(response.statusCode, executable).toBe(409);
        expect(response.json().error, executable).toMatchObject({
          code: 'CONFLICT',
          details: { errorCode: 'TERMINAL_SHELL_UNAVAILABLE', executable, reason },
        });
      }
      expect((await api('GET', '/api/v1/terminals')).json().data.sessions).toEqual([]);
    });

    it('answers 404 for an unknown project or profile', async () => {
      await addBashProfile(api);
      const project = await api('POST', '/api/v1/terminals', {
        projectId: 'no-such-project',
        cols: 80,
        rows: 24,
      });
      expect(project.statusCode).toBe(404);
      expect(project.json().error.details.errorCode).toBe('TERMINAL_PROJECT_NOT_FOUND');
      const profile = await api('POST', '/api/v1/terminals', {
        projectId: fixture.projectId,
        profileId: 'no-such-profile',
        cols: 80,
        rows: 24,
      });
      expect(profile.statusCode).toBe(404);
      expect(profile.json().error.details.errorCode).toBe('TERMINAL_PROFILE_NOT_FOUND');
    });

    it('limits the sessions running at once and frees a slot when one closes', async () => {
      await addBashProfile(api);
      const sessions = [
        await openTerminal(fixture),
        await openTerminal(fixture),
        await openTerminal(fixture),
      ];
      const refused = await api('POST', '/api/v1/terminals', {
        projectId: fixture.projectId,
        cols: 80,
        rows: 24,
      });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error).toMatchObject({
        code: 'CONFLICT',
        details: { errorCode: 'TERMINAL_LIMIT_REACHED', limit: 3 },
      });
      const first = sessions[0] as TerminalSessionDto;
      expect((await api('DELETE', `/api/v1/terminals/${first.id}`)).statusCode).toBe(200);
      const reopened = await api('POST', '/api/v1/terminals', {
        projectId: fixture.projectId,
        cols: 80,
        rows: 24,
      });
      expect(reopened.statusCode).toBe(201);
    });
  });

  describe('managing a session', () => {
    it('renames a session', async () => {
      await addBashProfile(api);
      const session = await openTerminal(fixture);
      const renamed = await api('PATCH', `/api/v1/terminals/${session.id}`, { name: '  Build  ' });
      expect(renamed.statusCode).toBe(200);
      expect(renamed.json().data.name).toBe('Build');
      expect((await api('GET', `/api/v1/terminals/${session.id}`)).json().data.name).toBe('Build');
      for (const name of ['', '   ', 'x'.repeat(101)]) {
        const bad = await api('PATCH', `/api/v1/terminals/${session.id}`, { name });
        expect(bad.statusCode).toBe(400);
      }
    });

    it('resizes the pseudo-terminal, as the shell sees it', async () => {
      await addBashProfile(api);
      const session = await openTerminal(fixture);
      const resized = await api('POST', `/api/v1/terminals/${session.id}/resize`, {
        cols: 132,
        rows: 41,
      });
      expect(resized.statusCode).toBe(200);
      expect(resized.json().data).toMatchObject({ cols: 132, rows: 41 });
      typeInto(fixture, session.id, 'echo SIZE=$(stty size)\n');
      await waitForOutput(fixture, session.id, 'SIZE=41 132');
      for (const size of [
        { cols: 0, rows: 10 },
        { cols: 1001, rows: 10 },
        { cols: 10, rows: 501 },
        { cols: 1.5, rows: 10 },
      ]) {
        expect((await api('POST', `/api/v1/terminals/${session.id}/resize`, size)).statusCode).toBe(
          400,
        );
      }
    });

    it('replays output with afterSeq, flags truncation and reset', async () => {
      await addBashProfile(api);
      const session = await openTerminal(fixture);
      typeInto(fixture, session.id, 'echo first-$((1+1))\n');
      const full = await snapshotOf(fixture, session.id);
      // the command's output and the next prompt both arrived: nothing more is pending
      await waitForOutput(fixture, session.id, /first-2\r?\n[^]*READY> /);

      const afterFirst = await snapshotOf(fixture, session.id);
      expect(afterFirst.snapshot).toMatchObject({ truncated: false, reset: false });
      expect(afterFirst.snapshot.lastSeq).toBeGreaterThanOrEqual(full.snapshot.lastSeq);
      expect(afterFirst.session.lastSeq).toBe(afterFirst.snapshot.lastSeq);

      // nothing newer than the newest sequence number
      const none = await snapshotOf(fixture, session.id, afterFirst.snapshot.lastSeq);
      expect(none.snapshot).toMatchObject({ data: '', truncated: false, reset: false });

      // more output: only the new part comes back, exactly once
      typeInto(fixture, session.id, 'echo second-$((2+2))\n');
      await waitForOutput(fixture, session.id, /second-4\r?\n[^]*READY> /);
      const tail = await snapshotOf(fixture, session.id, afterFirst.snapshot.lastSeq);
      expect(tail.snapshot.data).toContain('second-4');
      expect(tail.snapshot.data).not.toContain('first-2');
      expect(tail.snapshot.reset).toBe(false);

      // a sequence number from another session / the future starts over
      const reset = await snapshotOf(fixture, session.id, tail.snapshot.lastSeq + 1000);
      expect(reset.snapshot.reset).toBe(true);
      expect(reset.snapshot.truncated).toBe(true);
      expect(reset.snapshot.data).toContain('second-4');
    });

    it('drops the oldest output beyond the scrollback limit and says so', async () => {
      await addBashProfile(api);
      const session = await openTerminal(fixture);
      typeInto(fixture, session.id, 'seq 1 30000; echo done-$((40+2))\n');
      await waitForOutput(fixture, session.id, 'done-42', 20_000);
      const { snapshot } = await snapshotOf(fixture, session.id);
      expect(snapshot.truncated).toBe(true);
      expect(snapshot.droppedBytes).toBeGreaterThan(0);
      expect(snapshot.data).toContain('30000');
      expect(snapshot.data.split('\n').length).toBeLessThanOrEqual(10_500);
      const lines = snapshot.data.split(/\r?\n/);
      expect(lines).not.toContain('1'); // the head was dropped
      // a client that is behind the retained window is told about the gap
      const behind = await snapshotOf(fixture, session.id, 0);
      expect(behind.snapshot.truncated).toBe(true);
    });

    it('downloads the scrollback as a text file, without escape sequences by default', async () => {
      await addBashProfile(api);
      const session = await openTerminal(fixture);
      typeInto(fixture, session.id, "printf '\\033[31mred\\033[0m-%s\\n' $((6*7))\n");
      await waitForOutput(fixture, session.id, 'red');
      await waitUntil('printf output', async () => {
        const { snapshot } = await snapshotOf(fixture, session.id);
        return snapshot.data.includes('-42');
      });

      const plain = await api('GET', `/api/v1/terminals/${session.id}/log`);
      expect(plain.statusCode).toBe(200);
      expect(plain.headers['content-type']).toBe('text/plain; charset=utf-8');
      expect(plain.headers['content-disposition']).toBe(
        `attachment; filename="terminal-${session.id}.log"`,
      );
      expect(plain.headers['cache-control']).toBe('no-store');
      expect(plain.body).toContain('red-42');
      expect(plain.body).not.toContain('\u001b');
      expect(plain.body).not.toContain('\r');

      const raw = await api('GET', `/api/v1/terminals/${session.id}/log?raw=true`);
      expect(raw.body).toContain('\u001b[31mred\u001b[0m-42');
    });

    it('closes a running session and everything it started', async () => {
      await addBashProfile(api);
      const session = await openTerminal(fixture);
      typeInto(fixture, session.id, 'sleep 300 & echo BG-PID:$!:END\n');
      const output = await waitForOutput(fixture, session.id, /BG-PID:\d+:END/);
      const pid = Number(/BG-PID:(\d+):END/.exec(output)?.[1]);
      expect(processExists(pid)).toBe(true);

      const closed = await api('DELETE', `/api/v1/terminals/${session.id}`);
      expect(closed.statusCode).toBe(200);
      expect(closed.json().data).toMatchObject({
        id: session.id,
        state: 'closed',
        recoverable: false,
      });
      await waitUntil('the background job to stop', () => !processExists(pid));

      // closed sessions are history: hidden from the default list, shown on request
      expect((await api('GET', '/api/v1/terminals')).json().data.sessions).toEqual([]);
      const history = (await api('GET', '/api/v1/terminals?includeClosed=true')).json().data
        .sessions as TerminalSessionDto[];
      expect(history.map((entry) => entry.id)).toEqual([session.id]);

      // nothing can be sent to it any more
      const resize = await api('POST', `/api/v1/terminals/${session.id}/resize`, {
        cols: 80,
        rows: 24,
      });
      expect(resize.statusCode).toBe(409);
      expect(resize.json().error.details).toMatchObject({
        errorCode: 'TERMINAL_NOT_RUNNING',
        state: 'closed',
      });
      // closing history dismisses it
      expect((await api('DELETE', `/api/v1/terminals/${session.id}`)).statusCode).toBe(200);
      expect((await api('GET', `/api/v1/terminals/${session.id}`)).statusCode).toBe(404);
    });

    it('keeps a finished session viewable until it is dismissed', async () => {
      await addBashProfile(api);
      const session = await openTerminal(fixture);
      typeInto(fixture, session.id, 'echo bye-$((3+4)); exit 3\n');
      const exited = await waitUntil('the shell to exit', async () => {
        const current = (await api('GET', `/api/v1/terminals/${session.id}`)).json()
          .data as TerminalSessionDto;
        return current.state === 'exited' ? current : undefined;
      });
      expect(exited).toMatchObject({ exitCode: 3, recoverable: false, cols: null, rows: null });
      const { snapshot } = await snapshotOf(fixture, session.id);
      expect(snapshot.data).toContain('bye-7');
      expect(snapshot.reset).toBe(false);

      const log = await api('GET', `/api/v1/terminals/${session.id}/log`);
      expect(log.statusCode).toBe(200);
      expect(log.body).toContain('bye-7');

      expect((await api('GET', '/api/v1/terminals')).json().data.sessions).toHaveLength(1);
      const dismissed = await api('DELETE', `/api/v1/terminals/${session.id}`);
      expect(dismissed.statusCode).toBe(200);
      expect(dismissed.json().data.state).toBe('exited');
      expect((await api('GET', '/api/v1/terminals')).json().data.sessions).toEqual([]);
      expect((await api('GET', `/api/v1/terminals/${session.id}`)).statusCode).toBe(404);
    });
  });

  describe('backend restart', () => {
    it('reports sessions of the previous backend as lost, never as recoverable', async () => {
      await addBashProfile(api);
      const session = await openTerminal(fixture);
      typeInto(fixture, session.id, 'echo before-restart-$((1+1))\n');
      await waitForOutput(fixture, session.id, 'before-restart-2');

      const restarted = await fixture.reopen();
      const second = (...args: Parameters<ApiFixture['api']>) => restarted.api(...args);

      const listed = (await second('GET', '/api/v1/terminals')).json().data
        .sessions as TerminalSessionDto[];
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({
        id: session.id,
        state: 'lost',
        recoverable: false,
        lostReason: 'backend_restarted',
        cols: null,
        rows: null,
        lastSeq: 0,
      });

      const snapshot = (await second('GET', `/api/v1/terminals/${session.id}/snapshot`)).json()
        .data;
      expect(snapshot.session.state).toBe('lost');
      expect(snapshot.snapshot).toMatchObject({ data: '', reset: true, truncated: true });

      const resize = await second('POST', `/api/v1/terminals/${session.id}/resize`, {
        cols: 80,
        rows: 24,
      });
      expect(resize.statusCode).toBe(409);
      expect(resize.json().error.details.errorCode).toBe('TERMINAL_NOT_RUNNING');
      const log = await second('GET', `/api/v1/terminals/${session.id}/log`);
      expect(log.statusCode).toBe(409);
      expect(log.json().error.details.errorCode).toBe('TERMINAL_OUTPUT_UNAVAILABLE');

      // the new backend starts new sessions normally, and the lost one can be dismissed
      const fresh = await second('POST', '/api/v1/terminals', {
        projectId: fixture.projectId,
        cols: 80,
        rows: 24,
      });
      expect(fresh.statusCode).toBe(201);
      expect((await second('DELETE', `/api/v1/terminals/${session.id}`)).statusCode).toBe(200);
      expect((await second('GET', `/api/v1/terminals/${session.id}`)).statusCode).toBe(404);
    });
  });
});
