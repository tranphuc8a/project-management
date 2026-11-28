import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database';
import { ProjectsRepository } from '../../src/repositories/projects';
import {
  InvalidTerminalInputError,
  TerminalProfileNameConflictError,
  TerminalProfileNotFoundError,
  TerminalSessionNotFoundError,
  TerminalsRepository,
} from '../../src/repositories/terminals';

describe('TerminalsRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: TerminalsRepository;

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new TerminalsRepository(database);
  });
  afterEach(() => database.close());

  describe('profiles', () => {
    it('creates, reads, lists, updates and deletes profiles', () => {
      const bash = repository.createProfile({
        name: 'Bash',
        executable: '/bin/bash',
        args: ['-l'],
        env: { EDITOR: 'vim' },
        cwdDefault: '/work',
        startupCommand: 'nvm use',
        now: 10,
      });
      expect(bash).toMatchObject({
        name: 'Bash',
        executable: '/bin/bash',
        args: ['-l'],
        env: { EDITOR: 'vim' },
        cwdDefault: '/work',
        startupCommand: 'nvm use',
        projectId: null,
        isDefault: false,
        createdAt: 10,
        updatedAt: 10,
      });
      repository.createProfile({ name: 'alpha', executable: 'sh' });
      expect(repository.listProfiles().map((p) => p.name)).toEqual(['alpha', 'Bash']);
      expect(repository.getProfileByName('BASH')?.id).toBe(bash.id);

      const updated = repository.updateProfile(bash.id, {
        name: 'Login bash',
        args: [],
        env: {},
        cwdDefault: null,
        startupCommand: null,
        now: 20,
      });
      expect(updated).toMatchObject({
        name: 'Login bash',
        executable: '/bin/bash',
        args: [],
        env: {},
        cwdDefault: null,
        startupCommand: null,
        updatedAt: 20,
      });
      // omitted fields keep their value
      expect(repository.updateProfile(bash.id, { executable: '/usr/bin/bash' })).toMatchObject({
        name: 'Login bash',
        executable: '/usr/bin/bash',
      });

      expect(repository.deleteProfile(bash.id)).toBe(true);
      expect(repository.deleteProfile(bash.id)).toBe(false);
      expect(repository.getProfile(bash.id)).toBeNull();
      expect(() => repository.updateProfile(bash.id, { name: 'x' })).toThrow(
        TerminalProfileNotFoundError,
      );
    });

    it('rejects invalid input and duplicate names (case-insensitive)', () => {
      expect(() => repository.createProfile({ name: '  ', executable: 'sh' })).toThrow(
        InvalidTerminalInputError,
      );
      expect(() => repository.createProfile({ name: 'x', executable: '' })).toThrow(
        InvalidTerminalInputError,
      );
      expect(() => repository.createProfile({ name: 'x', executable: 'a\nb' })).toThrow(
        InvalidTerminalInputError,
      );
      expect(() =>
        repository.createProfile({ name: 'x', executable: 'sh', args: ['a\0b'] }),
      ).toThrow(InvalidTerminalInputError);
      expect(() =>
        repository.createProfile({ name: 'x', executable: 'sh', env: { 'BAD NAME': '1' } }),
      ).toThrow(InvalidTerminalInputError);
      expect(() =>
        repository.createProfile({ name: 'x', executable: 'sh', startupCommand: 'a\nb' }),
      ).toThrow(InvalidTerminalInputError);
      repository.createProfile({ name: 'Home', executable: 'sh' });
      expect(() => repository.createProfile({ name: 'home', executable: 'sh' })).toThrow(
        TerminalProfileNameConflictError,
      );
      const other = repository.createProfile({ name: 'Other', executable: 'sh' });
      expect(() => repository.updateProfile(other.id, { name: 'HOME' })).toThrow(
        TerminalProfileNameConflictError,
      );
    });

    it('keeps exactly one default profile', () => {
      const a = repository.createProfile({ name: 'A', executable: 'sh', isDefault: true });
      const b = repository.createProfile({ name: 'B', executable: 'sh' });
      expect(repository.getDefaultProfile()?.id).toBe(a.id);
      repository.setDefaultProfile(b.id);
      expect(repository.getDefaultProfile()?.id).toBe(b.id);
      const c = repository.createProfile({ name: 'C', executable: 'sh', isDefault: true });
      expect(
        repository
          .listProfiles()
          .filter((p) => p.isDefault)
          .map((p) => p.id),
      ).toEqual([c.id]);
      expect(() => repository.setDefaultProfile('missing')).toThrow(TerminalProfileNotFoundError);
      expect(repository.getDefaultProfile()?.id).toBe(c.id);
      // the database itself refuses two defaults
      expect(() =>
        database.prepare('UPDATE terminal_profiles SET is_default = 1 WHERE id = ?').run(a.id),
      ).toThrow(/UNIQUE/);
    });

    it('associates a profile with a project and detaches it when the project is deleted', () => {
      const projects = new ProjectsRepository(database);
      const project = projects.createProject({ name: 'p', path: '/tmp/p' });
      const profile = repository.createProfile({
        name: 'P',
        executable: 'sh',
        projectId: project.id,
      });
      expect(profile.projectId).toBe(project.id);
      database.prepare('DELETE FROM projects WHERE id = ?').run(project.id);
      expect(repository.getProfile(profile.id)?.projectId).toBeNull();
    });
  });

  describe('sessions', () => {
    it('stores, renames and finishes session metadata', () => {
      const profile = repository.createProfile({ name: 'P', executable: 'sh' });
      const session = repository.insertSession({
        profileId: profile.id,
        projectId: null,
        name: 'build',
        cwd: '/work',
        now: 5,
      });
      expect(session).toMatchObject({
        name: 'build',
        cwd: '/work',
        state: 'running',
        profileId: profile.id,
        closedAt: null,
        createdAt: 5,
      });
      expect(repository.renameSession(session.id, 'server', 6)).toMatchObject({
        name: 'server',
        updatedAt: 6,
      });
      expect(() => repository.renameSession('missing', 'x')).toThrow(TerminalSessionNotFoundError);
      expect(() => repository.renameSession(session.id, ' ')).toThrow(InvalidTerminalInputError);

      const done = repository.finishSession(session.id, 'exited', { exitCode: 3, now: 9 });
      expect(done).toMatchObject({ state: 'exited', exitCode: 3, closedAt: 9 });
      // finishing a session that is no longer running changes nothing
      expect(repository.finishSession(session.id, 'closed', { now: 99 })).toMatchObject({
        state: 'exited',
        closedAt: 9,
      });
      expect(() => repository.finishSession('missing', 'closed')).toThrow(
        TerminalSessionNotFoundError,
      );
    });

    it('keeps the session when its profile is deleted', () => {
      const profile = repository.createProfile({ name: 'P', executable: 'sh' });
      const session = repository.insertSession({
        profileId: profile.id,
        projectId: null,
        name: 's',
        cwd: '/w',
      });
      repository.deleteProfile(profile.id);
      expect(repository.getSession(session.id)?.profileId).toBeNull();
    });

    it('marks running sessions as lost and leaves finished ones alone', () => {
      const a = repository.insertSession({
        profileId: null,
        projectId: null,
        name: 'a',
        cwd: '/w',
      });
      const b = repository.insertSession({
        profileId: null,
        projectId: null,
        name: 'b',
        cwd: '/w',
      });
      repository.finishSession(b.id, 'closed', { now: 7 });

      const lost = repository.markRunningAsLost(50);
      expect(lost.map((s) => s.id)).toEqual([a.id]);
      expect(lost[0]).toMatchObject({ state: 'lost', closedAt: 50 });
      expect(repository.getSession(b.id)).toMatchObject({ state: 'closed', closedAt: 7 });
      expect(repository.markRunningAsLost()).toEqual([]);
    });

    it('lists sessions by state and project, and prunes old finished ones', () => {
      const projects = new ProjectsRepository(database);
      const project = projects.createProject({ name: 'p', path: '/tmp/p' });
      const ids: string[] = [];
      for (let index = 0; index < 5; index += 1) {
        const session = repository.insertSession({
          profileId: null,
          projectId: index < 2 ? project.id : null,
          name: `s${index}`,
          cwd: '/w',
          now: index,
        });
        ids.push(session.id);
      }
      for (const id of ids.slice(0, 4)) {
        repository.finishSession(id, 'closed', { now: 100 + ids.indexOf(id) });
      }
      expect(repository.listSessions({ states: ['running'] }).map((s) => s.name)).toEqual(['s4']);
      expect(repository.listSessions({ projectId: project.id }).map((s) => s.name)).toEqual([
        's0',
        's1',
      ]);
      expect(repository.listSessions({ states: [] })).toEqual([]);

      expect(repository.pruneFinishedSessions(2)).toBe(2);
      expect(repository.listSessions().map((s) => s.name)).toEqual(['s2', 's3', 's4']);
      expect(repository.deleteSession(ids[4] as string)).toBe(true);
      expect(repository.deleteSession(ids[4] as string)).toBe(false);
    });

    it('refuses an unknown session state at the database level', () => {
      expect(() =>
        database
          .prepare(
            `INSERT INTO terminal_sessions (id, name, cwd, state, created_at, updated_at)
             VALUES ('x', 'n', '/w', 'bogus', 1, 1)`,
          )
          .run(),
      ).toThrow();
    });
  });
});
