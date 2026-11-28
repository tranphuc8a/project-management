import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createLinuxShellDetector,
  createLinuxTerminalDriver,
  TerminalError,
  type DetectedShell,
  type ShellDetector,
} from '@dwp/host';
import {
  openDatabase,
  ProjectsRepository,
  TerminalProfileNotFoundError,
  TerminalsRepository,
  TerminalSessionNotFoundError,
} from '@dwp/storage';
import {
  TerminalCwdNotAllowedError,
  TerminalLimitError,
  TerminalNoShellError,
  TerminalProjectNotFoundError,
  TerminalSecretEnvError,
  TerminalSessionNotRunningError,
  TerminalsService,
  type TerminalServiceEvent,
  type TerminalsServiceDeps,
} from '../../src/terminals';

const describeLinux = process.platform === 'linux' ? describe : describe.skip;

const ENV: Record<string, string> = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: tmpdir(),
  LANG: 'C.UTF-8',
  PS1: '',
};

function isAlive(pid: number): boolean {
  try {
    return !/^\d+ \(.*\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return false;
  }
}

async function waitFor(
  condition: () => boolean,
  message: string,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describeLinux('TerminalsService (real PTYs)', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: TerminalsRepository;
  let projects: ProjectsRepository;
  let directory: string;
  let projectId: string;
  let projectPath: string;
  const services: TerminalsService[] = [];
  let events: TerminalServiceEvent[];

  function makeService(overrides: Partial<TerminalsServiceDeps> = {}): TerminalsService {
    const service = new TerminalsService({
      repository,
      projects,
      driver: createLinuxTerminalDriver({ batchMs: 5 }),
      shells: createLinuxShellDetector(),
      environment: () => ENV,
      publish: (event) => events.push(event),
      ...overrides,
    });
    services.push(service);
    return service;
  }

  /** Text printed by a session so far, from the events the service published. */
  function outputOf(sessionId: string): string {
    return events
      .filter((event) => event.type === 'output' && event.sessionId === sessionId)
      .map((event) => (event.type === 'output' ? event.data : ''))
      .join('');
  }

  async function until(sessionId: string, pattern: RegExp): Promise<RegExpMatchArray> {
    let match: RegExpMatchArray | null = null;
    await waitFor(
      () => (match = outputOf(sessionId).match(pattern)) !== null,
      String(pattern),
      4_000,
    ).catch((error: unknown) => {
      throw new Error(
        `${String(error)}\nOutput: ${JSON.stringify(outputOf(sessionId).slice(-400))}`,
      );
    });
    return match as unknown as RegExpMatchArray;
  }

  async function shProfile(service: TerminalsService, name = 'sh'): Promise<string> {
    return (await service.createProfile({ name, executable: '/bin/sh', isDefault: true })).id;
  }

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new TerminalsRepository(database);
    projects = new ProjectsRepository(database);
    directory = realpathSync(mkdtempSync(join(tmpdir(), 'dwp-terminals-')));
    projectPath = join(directory, 'project');
    mkdirSync(join(projectPath, 'sub', 'deep'), { recursive: true });
    mkdirSync(join(directory, 'outside'));
    projectId = projects.createProject({ name: 'p', path: projectPath }).id;
    events = [];
  });

  afterEach(async () => {
    await Promise.all(services.splice(0).map((service) => service.close()));
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  describe('profiles', () => {
    it('creates, updates, lists with availability, sets the default and deletes', async () => {
      const service = makeService();
      const ok = await service.createProfile({ name: 'Sh', executable: '/bin/sh', args: [] });
      const missing = await service.createProfile({
        name: 'Zsh',
        executable: '/nonexistent/bin/zsh',
        env: { EDITOR: 'vim' },
      });
      expect(ok).toMatchObject({ available: true, unavailableReason: null, isDefault: false });
      expect(missing).toMatchObject({
        available: false,
        unavailableReason: 'executable_not_found',
      });

      const updated = await service.updateProfile(missing.id, { executable: '/bin/sh' });
      expect(updated).toMatchObject({
        available: true,
        executable: '/bin/sh',
        env: { EDITOR: 'vim' },
      });
      expect((await service.setDefaultProfile(ok.id)).isDefault).toBe(true);
      expect((await service.listProfiles()).map((p) => [p.name, p.isDefault, p.available])).toEqual(
        [
          ['Sh', true, true],
          ['Zsh', false, true],
        ],
      );
      expect(service.deleteProfile(ok.id)).toBe(true);
      await expect(service.getProfile(ok.id)).rejects.toBeInstanceOf(TerminalProfileNotFoundError);
    });

    it('refuses secret-looking environment variables', async () => {
      const service = makeService();
      await expect(
        service.createProfile({
          name: 'x',
          executable: 'sh',
          env: { API_TOKEN: 'abc', EDITOR: 'vi' },
        }),
      ).rejects.toThrow(TerminalSecretEnvError);
      const profile = await service.createProfile({ name: 'y', executable: 'sh' });
      await expect(
        service.updateProfile(profile.id, { env: { DB_PASSWORD: 'x' } }),
      ).rejects.toThrow(TerminalSecretEnvError);
      await expect(
        service.createProfile({ name: 'x', executable: 'sh', env: { API_TOKEN: 'abc' } }),
      ).rejects.toThrow(/API_TOKEN/);
    });

    it('detects shells and seeds a default profile from the first available one', async () => {
      const shells: DetectedShell[] = [
        {
          name: 'zsh',
          executable: '/nonexistent/zsh',
          available: false,
          reason: 'executable_not_found',
          source: 'env',
          args: ['-l'],
        },
        {
          name: 'sh',
          executable: '/bin/sh',
          available: true,
          reason: null,
          source: 'etc_shells',
          args: [],
        },
      ];
      const detector: ShellDetector = {
        detect: () => Promise.resolve(shells),
        probe: (executable) =>
          Promise.resolve(
            executable === '/bin/sh'
              ? { available: true, resolvedPath: '/bin/sh', reason: null }
              : { available: false, resolvedPath: null, reason: 'executable_not_found' },
          ),
      };
      const service = makeService({ shells: detector });
      expect(await service.detectShells()).toEqual({ platform: 'linux', shells });
      expect(await service.listProfiles()).toMatchObject([
        { name: 'sh', executable: '/bin/sh', isDefault: true, available: true },
      ]);
      // already seeded: nothing new is created
      expect(await service.listProfiles()).toHaveLength(1);
    });

    it('reports no shell instead of inventing one', async () => {
      const service = makeService({
        shells: {
          detect: () => Promise.resolve([]),
          probe: () =>
            Promise.resolve({
              available: false,
              resolvedPath: null,
              reason: 'executable_not_found',
            }),
        },
      });
      await expect(service.open({ projectId, cols: 80, rows: 24 })).rejects.toBeInstanceOf(
        TerminalNoShellError,
      );
      expect(await service.listProfiles()).toEqual([]);
    });
  });

  describe('sessions', () => {
    it('runs two independent sessions, each keeping its own directory, name and environment', async () => {
      const service = makeService();
      const profileId = await shProfile(service);
      const one = await service.open({ profileId, projectId, name: 'root', cols: 80, rows: 24 });
      const two = await service.open({
        profileId,
        projectId,
        name: 'deep',
        cwd: 'sub/deep',
        cols: 100,
        rows: 30,
      });
      expect(one).toMatchObject({
        name: 'root',
        cwd: projectPath,
        state: 'running',
        cols: 80,
        rows: 24,
      });
      expect(two).toMatchObject({
        name: 'deep',
        cwd: join(projectPath, 'sub', 'deep'),
        cols: 100,
        rows: 30,
      });
      expect(one.id).not.toBe(two.id);

      service.input(one.id, 'pwd; X=one; echo "val=$X"\n');
      service.input(two.id, 'pwd; echo "val=[$X]"\n');
      await until(one.id, /^val=one\r?$/m);
      await until(two.id, /^val=\[\]\r?$/m);
      expect(outputOf(one.id)).toContain(projectPath);
      expect(outputOf(two.id)).toContain(join(projectPath, 'sub', 'deep'));
      expect(outputOf(one.id)).not.toContain('deep');

      const renamed = service.rename(two.id, 'server');
      expect(renamed.name).toBe('server');
      expect(service.list().map((s) => [s.name, s.cwd])).toEqual([
        ['root', projectPath],
        ['server', join(projectPath, 'sub', 'deep')],
      ]);
      expect(events.some((e) => e.type === 'state' && e.session.name === 'server')).toBe(true);
    });

    it('names sessions after their profile and keeps names distinct by default', async () => {
      const service = makeService();
      const profileId = await shProfile(service, 'Shell');
      const a = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      const b = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      expect([a.name, b.name]).toEqual(['Shell', 'Shell 2']);
    });

    it('does not leak the backend environment into the shell', async () => {
      process.env['DWP_BACKEND_PORTAL_TOKEN'] = 'must-not-leak';
      try {
        const service = makeService({ environment: undefined as never });
        const profileId = await shProfile(service);
        const session = await service.open({ profileId, projectId, cols: 80, rows: 24 });
        service.input(session.id, 'echo "[$DWP_BACKEND_PORTAL_TOKEN]" "h=$HOME"\n');
        await until(session.id, /\[\] h=\//);
        expect(outputOf(session.id)).not.toContain('must-not-leak');
      } finally {
        delete process.env['DWP_BACKEND_PORTAL_TOKEN'];
      }
    });

    it('applies profile environment and runs the startup command', async () => {
      const service = makeService();
      const profile = await service.createProfile({
        name: 'dev',
        executable: '/bin/sh',
        env: { GREETING: 'hello' },
        startupCommand: 'echo st""arted-$GREETING',
        isDefault: true,
      });
      const session = await service.open({ projectId, cols: 80, rows: 24 });
      expect(session.profileId).toBe(profile.id);
      await until(session.id, /^started-hello\r?$/m);
    });

    it('uses the profile working directory, resolved inside the project', async () => {
      const service = makeService();
      const profile = await service.createProfile({
        name: 'sub',
        executable: '/bin/sh',
        cwdDefault: 'sub',
      });
      const session = await service.open({ profileId: profile.id, projectId, cols: 80, rows: 24 });
      expect(session.cwd).toBe(join(projectPath, 'sub'));
    });

    it('resizes the terminal and reports the new size', async () => {
      const service = makeService();
      const profileId = await shProfile(service);
      const session = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      service.input(session.id, 'stty size\n');
      await until(session.id, /^24 80\r?$/m);
      expect(service.resize(session.id, 120, 40)).toMatchObject({ cols: 120, rows: 40 });
      service.input(session.id, 'stty size\n');
      await until(session.id, /^40 120\r?$/m);
      expect(() => service.resize(session.id, 0, 10)).toThrowError(TerminalError);
      expect(service.get(session.id)).toMatchObject({ cols: 120, rows: 40 });
    });

    it('delivers Ctrl+C to the foreground program only', async () => {
      const service = makeService();
      const profileId = await shProfile(service);
      const session = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      service.input(session.id, 'echo sta""rted; sleep 60\n');
      await until(session.id, /^started\r?$/m);
      await new Promise((resolve) => setTimeout(resolve, 150));
      service.input(session.id, '\x03');
      service.input(session.id, 'echo ali""ve-$((2+3))\n');
      await until(session.id, /^alive-5\r?$/m);
      expect(service.get(session.id).state).toBe('running');
    });

    it('lets a client detach and re-attach from a sequence number without losing or repeating output', async () => {
      const service = makeService();
      const profileId = await shProfile(service);
      const session = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      service.input(session.id, 'echo one-$((1+0))\n');
      await until(session.id, /^one-1\r?$/m);

      // first connection: receives the retained output, then follows live
      const first = service.attach(session.id);
      const seen: string[] = [first.snapshot.data];
      let lastSeq = first.snapshot.lastSeq;
      const subscription = first.subscribe((event) => {
        if (event.type === 'output') {
          expect(event.seq).toBeGreaterThan(lastSeq);
          lastSeq = event.seq;
          seen.push(event.data);
        }
      });
      service.input(session.id, 'echo two-$((1+1))\n');
      await waitFor(() => seen.join('').includes('two-2'), 'live output');

      // the browser goes away; output keeps coming
      subscription.dispose();
      const stopped = lastSeq;
      service.input(session.id, 'echo three-$((1+2))\n');
      await until(session.id, /^three-3\r?$/m);

      // reconnect from the last sequence number the client holds
      const second = service.attach(session.id, stopped);
      expect(second.snapshot.truncated).toBe(false);
      expect(second.snapshot.reset).toBe(false);
      expect(second.snapshot.data).toContain('three-3');
      expect(second.snapshot.data).not.toContain('two-2');
      seen.push(second.snapshot.data);
      lastSeq = second.snapshot.lastSeq;
      second.subscribe((event) => {
        if (event.type === 'output') {
          seen.push(event.data);
          lastSeq = event.seq;
        }
      });
      service.input(session.id, 'echo four-$((2+2))\n');
      await waitFor(() => seen.join('').includes('four-4'), 'output after reconnect');

      // what the client assembled equals everything the session printed, with no gap or repeat
      expect(seen.join('')).toBe(outputOf(session.id));
      expect(service.get(session.id).lastSeq).toBe(lastSeq);
    });

    it('delivers output produced between attach and subscribe', async () => {
      const service = makeService();
      const profileId = await shProfile(service);
      const session = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      service.input(session.id, 'echo first-$((1+1))\n');
      await until(session.id, /^first-2\r?$/m);
      const attachment = service.attach(session.id);
      service.input(session.id, 'echo gap-$((3+4))\n');
      await until(session.id, /^gap-7\r?$/m);
      const received: string[] = [];
      attachment.subscribe((event) => {
        if (event.type === 'output') received.push(event.data);
      });
      expect(received.join('')).toContain('gap-7');
      expect(attachment.snapshot.data).not.toContain('gap-7');
    });

    it('refuses sessions beyond the limit and allows one again after a close', async () => {
      const service = makeService({ maxSessions: 2 });
      const profileId = await shProfile(service);
      const a = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      await service.open({ profileId, projectId, cols: 80, rows: 24 });
      await expect(
        service.open({ profileId, projectId, cols: 80, rows: 24 }),
      ).rejects.toBeInstanceOf(TerminalLimitError);
      // concurrent opens cannot slip past the limit either
      await service.closeSession(a.id);
      const results = await Promise.allSettled([
        service.open({ profileId, projectId, cols: 80, rows: 24 }),
        service.open({ profileId, projectId, cols: 80, rows: 24 }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(service.list()).toHaveLength(2);
    });

    it('refuses working directories outside the project (also through symlinks) or missing', async () => {
      const service = makeService();
      const profileId = await shProfile(service);
      symlinkSync(join(directory, 'outside'), join(projectPath, 'escape'));
      for (const cwd of [join(directory, 'outside'), '../outside', 'escape', '/']) {
        await expect(
          service.open({ profileId, projectId, cwd, cols: 80, rows: 24 }),
        ).rejects.toBeInstanceOf(TerminalCwdNotAllowedError);
      }
      await expect(
        service.open({ profileId, projectId, cwd: 'missing', cols: 80, rows: 24 }),
      ).rejects.toMatchObject({ code: 'INVALID_CWD' });
      await expect(
        service.open({ profileId, projectId: 'nope', cols: 80, rows: 24 }),
      ).rejects.toBeInstanceOf(TerminalProjectNotFoundError);
      await expect(
        service.open({ profileId: 'nope', projectId, cols: 80, rows: 24 }),
      ).rejects.toBeInstanceOf(TerminalProfileNotFoundError);
      expect(service.list()).toEqual([]);
    });

    it('reports an unavailable shell without starting anything or substituting another', async () => {
      const service = makeService();
      await shProfile(service); // a working default exists, but the chosen profile must be honoured
      const broken = await service.createProfile({
        name: 'zsh',
        executable: '/nonexistent/bin/zsh',
      });
      expect(broken).toMatchObject({ available: false, unavailableReason: 'executable_not_found' });
      await expect(
        service.open({ profileId: broken.id, projectId, cols: 80, rows: 24 }),
      ).rejects.toMatchObject({ code: 'SHELL_UNAVAILABLE', subject: '/nonexistent/bin/zsh' });
      expect(service.list()).toEqual([]);
      expect(repository.listSessions()).toEqual([]);
    });

    it('records a shell that exits by itself and lets the user dismiss it', async () => {
      const service = makeService();
      const profileId = await shProfile(service);
      const session = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      service.input(session.id, 'echo bye; exit 5\n');
      await waitFor(() => service.get(session.id).state === 'exited', 'exited state');
      expect(service.get(session.id)).toMatchObject({
        state: 'exited',
        exitCode: 5,
        recoverable: false,
        cols: null,
      });
      expect(events).toContainEqual({
        type: 'exit',
        sessionId: session.id,
        exitCode: 5,
        signal: null,
      });
      expect(() => service.input(session.id, 'x')).toThrowError(TerminalSessionNotRunningError);
      // output of the finished session can still be read
      expect(service.attach(session.id).snapshot.data).toContain('bye');

      await service.closeSession(session.id);
      expect(service.list()).toEqual([]);
      expect(() => service.get(session.id)).toThrowError(TerminalSessionNotFoundError);
    });

    it('closing a running session stops the shell and everything it started', async () => {
      const service = makeService();
      const profileId = await shProfile(service);
      const session = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      service.input(session.id, 'sleep 305 & echo BG_$!\n');
      const background = Number((await until(session.id, /^BG_(\d+)/m))[1]);
      expect(isAlive(background)).toBe(true);

      const closed = await service.closeSession(session.id);
      expect(closed.state).toBe('closed');
      await waitFor(() => !isAlive(background), 'background job to die');
      expect(service.list()).toEqual([]);
      expect(service.list({ includeClosed: true }).map((s) => s.state)).toEqual(['closed']);
      expect(() => service.input(session.id, 'x')).toThrowError(TerminalSessionNotRunningError);
    });
  });

  describe('backend restart and shutdown', () => {
    it('marks sessions of a previous backend as lost and says they cannot be recovered', async () => {
      const previous = makeService();
      const profileId = await shProfile(previous);
      const session = await previous.open({
        profileId,
        projectId,
        name: 'old',
        cols: 80,
        rows: 24,
      });
      previous.input(session.id, 'echo remembered\n');
      await until(session.id, /^remembered\r?$/m);

      // a new backend process starts on the same database
      events = [];
      const next = makeService();
      const lost = next.recoverOnStartup();
      expect(lost.map((s) => s.id)).toEqual([session.id]);
      expect(lost[0]).toMatchObject({
        state: 'lost',
        recoverable: false,
        lostReason: 'backend_restarted',
        cols: null,
        lastSeq: 0,
      });
      expect(events.filter((e) => e.type === 'state')).toHaveLength(1);
      expect(next.list().map((s) => [s.name, s.state])).toEqual([['old', 'lost']]);

      expect(() => next.input(session.id, 'x')).toThrowError(TerminalSessionNotRunningError);
      expect(() => next.resize(session.id, 80, 24)).toThrowError(TerminalSessionNotRunningError);
      const attachment = next.attach(session.id, 7);
      expect(attachment.session.state).toBe('lost');
      expect(attachment.snapshot).toMatchObject({ data: '', reset: true, truncated: true });
      expect(next.recoverOnStartup()).toEqual([]);

      // a lost session can be dismissed
      await next.closeSession(session.id);
      expect(next.list()).toEqual([]);
    });

    it('close() kills every shell, background job and the driver; nothing is left behind', async () => {
      const service = makeService();
      const profileId = await shProfile(service);
      const a = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      const b = await service.open({ profileId, projectId, cols: 80, rows: 24 });
      service.input(a.id, 'sleep 306 & echo BG_$!\n');
      service.input(b.id, 'echo PID_$$\n');
      const background = Number((await until(a.id, /^BG_(\d+)/m))[1]);
      const shell = Number((await until(b.id, /^PID_(\d+)/m))[1]);
      expect(isAlive(background) && isAlive(shell)).toBe(true);

      await service.close();

      await waitFor(() => !isAlive(background) && !isAlive(shell), 'all processes to die');
      await expect(
        service.open({ profileId, projectId, cols: 80, rows: 24 }),
      ).rejects.toMatchObject({
        code: 'DRIVER_DISPOSED',
      });
      // a later backend finds the records `running` and reports them as lost
      const later = makeService();
      expect(later.recoverOnStartup().map((s) => s.state)).toEqual(['lost', 'lost']);
    });
  });
});
