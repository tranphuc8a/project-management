import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EnvironmentsRepository,
  EnvProfileCycleError,
  EnvProfileNameConflictError,
  EnvProfileNotFoundError,
  openDatabase,
  ProjectsRepository,
  SecretBox,
  SecretDecryptionError,
} from '../../src';

const PLAINTEXT = 'hunter2-super-secret-value';

describe('SecretBox', () => {
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'dwp-secretbox-'));
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('round-trips and never repeats a ciphertext', () => {
    const box = SecretBox.fromKeyFile(join(directory, 'secret.key'));
    const a = box.encrypt(PLAINTEXT);
    const b = box.encrypt(PLAINTEXT);
    expect(a).not.toBe(b);
    expect(a).not.toContain(PLAINTEXT);
    expect(box.decrypt(a)).toBe(PLAINTEXT);
    expect(box.decrypt(box.encrypt(''))).toBe('');
    expect(box.decrypt(box.encrypt('tiếng Việt ✓'))).toBe('tiếng Việt ✓');
  });

  it('creates the key file once with 32 bytes and mode 0600, and reuses it', () => {
    const path = join(directory, 'nested', 'secret.key');
    const first = SecretBox.fromKeyFile(path);
    const bytes = readFileSync(path);
    expect(bytes.length).toBe(32);
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
    const second = SecretBox.fromKeyFile(path);
    expect(readFileSync(path).equals(bytes)).toBe(true);
    expect(second.decrypt(first.encrypt(PLAINTEXT))).toBe(PLAINTEXT);
  });

  it('refuses a key file of the wrong size instead of replacing it', () => {
    const path = join(directory, 'secret.key');
    writeFileSync(path, 'short');
    expect(() => SecretBox.fromKeyFile(path)).toThrow(/32 bytes/);
    expect(readFileSync(path, 'utf8')).toBe('short');
  });

  it('cannot decrypt with another key, tampered data or another context', () => {
    const box = new SecretBox(Buffer.alloc(32, 1));
    const other = new SecretBox(Buffer.alloc(32, 2));
    const payload = box.encrypt(PLAINTEXT, 'p:K');
    expect(() => other.decrypt(payload, 'p:K')).toThrow(SecretDecryptionError);
    expect(() => box.decrypt(payload, 'p:OTHER')).toThrow(SecretDecryptionError);
    expect(() => box.decrypt(`${payload.slice(0, -4)}AAAA`, 'p:K')).toThrow(SecretDecryptionError);
    expect(() => box.decrypt('plain', 'p:K')).toThrow(SecretDecryptionError);
    try {
      other.decrypt(payload, 'p:K');
    } catch (error) {
      expect((error as Error).message).not.toContain(PLAINTEXT);
    }
  });

  it('rejects keys that are not 32 bytes', () => {
    expect(() => new SecretBox(Buffer.alloc(16))).toThrow();
  });
});

describe('EnvironmentsRepository', () => {
  let directory: string;
  let dbPath: string;
  let database: ReturnType<typeof openDatabase>;
  let box: SecretBox;
  let repo: EnvironmentsRepository;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'dwp-env-repo-'));
    dbPath = join(directory, 'app.db');
    database = openDatabase(dbPath);
    box = SecretBox.fromKeyFile(join(directory, 'secret.key'));
    repo = new EnvironmentsRepository(database, box);
  });
  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('creates, lists, updates and deletes profiles with unique names', () => {
    const dev = repo.createProfile({ name: 'Dev', kind: 'dev', envFiles: ['.env'] });
    expect(dev).toMatchObject({ name: 'Dev', kind: 'dev', parentId: null, scope: 'global' });
    expect(dev.envFiles).toEqual(['.env']);
    expect(() => repo.createProfile({ name: 'dev' })).toThrow(EnvProfileNameConflictError);
    repo.createProfile({ name: 'Test' });
    expect(repo.listProfiles().map((p) => p.name)).toEqual(['Dev', 'Test']);
    expect(repo.updateProfile(dev.id, { name: 'Development', description: 'd' })).toMatchObject({
      name: 'Development',
      description: 'd',
    });
    expect(repo.deleteProfile(dev.id)).toBe(true);
    expect(repo.deleteProfile(dev.id)).toBe(false);
    expect(repo.getProfile(dev.id)).toBeNull();
  });

  it('stores secrets encrypted: the database file never contains the plaintext', () => {
    const profile = repo.createProfile({ name: 'Prod' });
    repo.setVariable(profile.id, { key: 'API_TOKEN', value: PLAINTEXT, secret: true });
    repo.setVariable(profile.id, { key: 'MODE', value: 'production' });
    database.exec('PRAGMA wal_checkpoint(TRUNCATE)');

    const raw = database
      .prepare('SELECT key, value, is_secret FROM env_variables ORDER BY key')
      .all() as { key: string; value: string; is_secret: number }[];
    expect(raw[0]).toMatchObject({ key: 'API_TOKEN', is_secret: 1 });
    expect(raw[0]?.value.startsWith('v1:')).toBe(true);
    expect(raw[0]?.value).not.toContain(PLAINTEXT);
    expect(raw[1]?.value).toBe('production');

    for (const file of [dbPath, `${dbPath}-wal`]) {
      try {
        expect(readFileSync(file).includes(Buffer.from(PLAINTEXT))).toBe(false);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  });

  it('reads masked by default; only revealSecret and readVariablesUnmasked return plaintext', () => {
    const profile = repo.createProfile({ name: 'Prod' });
    repo.setVariable(profile.id, { key: 'API_TOKEN', value: PLAINTEXT, secret: true });
    const listed = repo.listVariables(profile.id);
    expect(listed).toEqual([
      expect.objectContaining({ key: 'API_TOKEN', value: null, secret: true, hasValue: true }),
    ]);
    expect(JSON.stringify(listed)).not.toContain(PLAINTEXT);
    expect(repo.revealSecret(profile.id, 'API_TOKEN')).toBe(PLAINTEXT);
    expect(repo.readVariablesUnmasked(profile.id)[0]?.value).toBe(PLAINTEXT);
  });

  it('refuses to turn a stored secret into a plain variable without a new value', () => {
    const profile = repo.createProfile({ name: 'demote' });
    repo.setVariable(profile.id, { key: 'API_TOKEN', value: PLAINTEXT, secret: true });
    expect(() => repo.setVariable(profile.id, { key: 'API_TOKEN', secret: false })).toThrow(
      /secret/,
    );
    expect(() => repo.replaceVariables(profile.id, [{ key: 'API_TOKEN', secret: false }])).toThrow(
      /secret/,
    );
    // Nothing leaked: it is still encrypted and unchanged.
    expect(repo.revealSecret(profile.id, 'API_TOKEN')).toBe(PLAINTEXT);
    expect(readFileSync(dbPath).includes(PLAINTEXT)).toBe(false);
    // An explicit new value may demote it deliberately.
    repo.setVariable(profile.id, { key: 'API_TOKEN', value: 'public-now', secret: false });
    expect(repo.listVariables(profile.id)[0]).toMatchObject({ secret: false, value: 'public-now' });
  });

  it('revealSecret fails for plain variables and unknown keys', () => {
    const profile = repo.createProfile({ name: 'P' });
    repo.setVariable(profile.id, { key: 'A', value: '1' });
    expect(() => repo.revealSecret(profile.id, 'A')).toThrow(/not a secret/);
    expect(() => repo.revealSecret(profile.id, 'NOPE')).toThrow(/not found/);
    expect(() => repo.revealSecret('missing', 'A')).toThrow(EnvProfileNotFoundError);
  });

  it('cannot decrypt a stored secret with another key', () => {
    const profile = repo.createProfile({ name: 'P' });
    repo.setVariable(profile.id, { key: 'S', value: PLAINTEXT, secret: true });
    const wrong = new EnvironmentsRepository(database, new SecretBox(Buffer.alloc(32, 9)));
    expect(() => wrong.revealSecret(profile.id, 'S')).toThrow(SecretDecryptionError);
    expect(() => wrong.readVariablesUnmasked(profile.id)).toThrow(SecretDecryptionError);
  });

  it('binds a ciphertext to its variable: a copied ciphertext does not decrypt elsewhere', () => {
    const profile = repo.createProfile({ name: 'P' });
    repo.setVariable(profile.id, { key: 'A', value: PLAINTEXT, secret: true });
    repo.setVariable(profile.id, { key: 'B', value: 'x', secret: true });
    database
      .prepare(
        `UPDATE env_variables SET value = (SELECT value FROM env_variables WHERE key = 'A') WHERE key = 'B'`,
      )
      .run();
    expect(() => repo.revealSecret(profile.id, 'B')).toThrow(SecretDecryptionError);
  });

  it('keeps the value when only flags change and converts when secret toggles', () => {
    const profile = repo.createProfile({ name: 'P' });
    repo.setVariable(profile.id, { key: 'K', value: 'v' });
    repo.setVariable(profile.id, { key: 'K', secret: true });
    expect(repo.revealSecret(profile.id, 'K')).toBe('v');
    expect(
      (
        database.prepare("SELECT value FROM env_variables WHERE key = 'K'").get() as {
          value: string;
        }
      ).value,
    ).not.toBe('v');
    // Demoting a secret needs an explicit new value (see the dedicated test above).
    expect(() => repo.setVariable(profile.id, { key: 'K', secret: false })).toThrow(/secret/);
    repo.setVariable(profile.id, { key: 'K', value: 'v', secret: false });
    expect(repo.listVariables(profile.id)[0]).toMatchObject({ value: 'v', secret: false });
    repo.setVariable(profile.id, { key: 'K', required: true });
    expect(repo.listVariables(profile.id)[0]).toMatchObject({ value: 'v', required: true });
  });

  it('upserts one row per key and validates keys and values', () => {
    const profile = repo.createProfile({ name: 'P' });
    repo.setVariable(profile.id, { key: 'A', value: '1' });
    repo.setVariable(profile.id, { key: 'A', value: '2' });
    expect(repo.listVariables(profile.id)).toHaveLength(1);
    expect(repo.listVariables(profile.id)[0]?.value).toBe('2');
    for (const key of ['', ' ', 'A=B', 'A\0']) {
      expect(() => repo.setVariable(profile.id, { key, value: 'x' })).toThrow();
    }
    expect(() => repo.setVariable(profile.id, { key: 'A', value: 'a\0b' })).toThrow();
    expect(repo.removeVariable(profile.id, 'A')).toBe(true);
    expect(repo.removeVariable(profile.id, 'A')).toBe(false);
  });

  it('replaceVariables is atomic: invalid input leaves the profile untouched', () => {
    const profile = repo.createProfile({ name: 'P' });
    repo.setVariable(profile.id, { key: 'KEEP', value: '1' });
    expect(() =>
      repo.replaceVariables(profile.id, [
        { key: 'A', value: '1' },
        { key: 'A', value: '2' },
      ]),
    ).toThrow(/Duplicate/);
    expect(repo.listVariables(profile.id).map((v) => v.key)).toEqual(['KEEP']);
    repo.replaceVariables(profile.id, [{ key: 'N', value: 'x' }]);
    expect(repo.listVariables(profile.id).map((v) => v.key)).toEqual(['N']);
  });

  it('cascades: deleting a profile removes its variables and action selections, children lose the parent', () => {
    const projects = new ProjectsRepository(database);
    const project = projects.createProject({ name: 'p', path: directory });
    const action = projects.createAction({
      projectId: project.id,
      category: 'run',
      name: 'a',
      executable: 'node',
      args: [],
      workingDirectory: directory,
    });
    const parent = repo.createProfile({ name: 'parent' });
    const child = repo.createProfile({ name: 'child', parentId: parent.id });
    repo.setVariable(parent.id, { key: 'A', value: '1' });
    repo.selectProfileForAction(action.id, parent.id);
    expect(repo.getSelectedProfileId(action.id)).toBe(parent.id);

    repo.deleteProfile(parent.id);
    expect(database.prepare('SELECT * FROM env_variables').all()).toEqual([]);
    expect(repo.getSelectedProfileId(action.id)).toBeNull();
    expect(repo.getProfile(child.id)?.parentId).toBeNull();
  });

  it('deleting a project or action removes its scoped profiles and their variables', () => {
    const projects = new ProjectsRepository(database);
    const project = projects.createProject({ name: 'p', path: directory });
    const action = projects.createAction({
      projectId: project.id,
      category: 'run',
      name: 'a',
      executable: 'node',
      args: [],
      workingDirectory: directory,
    });
    const scopedProject = repo.ensureScopedProfile('project', project.id);
    expect(repo.ensureScopedProfile('project', project.id).id).toBe(scopedProject.id);
    const scopedAction = repo.ensureScopedProfile('action', action.id);
    repo.setVariable(scopedAction.id, { key: 'A', value: '1' });
    expect(repo.listProfiles()).toEqual([]);

    projects.deleteProject(project.id);
    expect(repo.getProfile(scopedProject.id)).toBeNull();
    expect(repo.getProfile(scopedAction.id)).toBeNull();
    expect(database.prepare('SELECT * FROM env_variables').all()).toEqual([]);
  });

  describe('inheritance', () => {
    it('returns the chain parent first', () => {
      const a = repo.createProfile({ name: 'a' });
      const b = repo.createProfile({ name: 'b', parentId: a.id });
      const c = repo.createProfile({ name: 'c', parentId: b.id });
      expect(repo.getChain(c.id).map((p) => p.name)).toEqual(['a', 'b', 'c']);
    });

    it('rejects a parent change that creates a cycle and leaves data unchanged', () => {
      const a = repo.createProfile({ name: 'a' });
      const b = repo.createProfile({ name: 'b', parentId: a.id });
      const c = repo.createProfile({ name: 'c', parentId: b.id });
      try {
        repo.updateProfile(a.id, { parentId: c.id, name: 'renamed' });
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(EnvProfileCycleError);
        expect((error as EnvProfileCycleError).cycle).toEqual([a.id, c.id, b.id, a.id]);
      }
      expect(repo.getProfile(a.id)).toMatchObject({ name: 'a', parentId: null });
      expect(() => repo.updateProfile(a.id, { parentId: a.id })).toThrow(EnvProfileCycleError);
    });

    it('accepts reparenting that stays acyclic and requires an existing global parent', () => {
      const a = repo.createProfile({ name: 'a' });
      const b = repo.createProfile({ name: 'b', parentId: a.id });
      const c = repo.createProfile({ name: 'c' });
      expect(repo.updateProfile(b.id, { parentId: c.id }).parentId).toBe(c.id);
      expect(repo.updateProfile(b.id, { parentId: null }).parentId).toBeNull();
      expect(() => repo.createProfile({ name: 'x', parentId: 'nope' })).toThrow(
        EnvProfileNotFoundError,
      );
      const scoped = repo.ensureScopedProfile('workspace', 'w1');
      expect(() => repo.updateProfile(a.id, { parentId: scoped.id })).toThrow(/global/);
    });

    it('a scoped profile can inherit from a global one', () => {
      const base = repo.createProfile({ name: 'base' });
      const scoped = repo.ensureScopedProfile('project', 'p1');
      repo.updateProfile(scoped.id, { parentId: base.id });
      expect(repo.getChain(scoped.id).map((p) => p.id)).toEqual([base.id, scoped.id]);
    });
  });

  it('records masked history: secret values never appear', () => {
    const profile = repo.createProfile({ name: 'P' });
    repo.setVariable(profile.id, { key: 'S', value: PLAINTEXT, secret: true });
    repo.setVariable(profile.id, { key: 'A', value: 'visible' });
    repo.removeVariable(profile.id, 'A');
    const history = repo.listHistory(profile.id);
    expect(history.map((h) => h.reason)).toEqual([
      'variable.removed:A',
      'variable.set:A',
      'variable.set:S',
      'profile.created',
    ]);
    expect(JSON.stringify(history)).not.toContain(PLAINTEXT);
    expect(JSON.stringify(history)).toContain('visible');
    repo.deleteProfile(profile.id);
    expect(repo.listHistory(profile.id)[0]?.reason).toBe('profile.deleted');
  });

  it('keeps an audit trail without any value column', () => {
    const profile = repo.createProfile({ name: 'P' });
    repo.recordSecretAudit({ profileId: profile.id, key: 'S', action: 'reveal', actor: 'local' });
    const [entry] = repo.listSecretAudit(profile.id);
    expect(entry).toMatchObject({
      profileId: profile.id,
      key: 'S',
      action: 'reveal',
      actor: 'local',
    });
    const columns = database.prepare('PRAGMA table_info(env_secret_audit)').all() as {
      name: string;
    }[];
    expect(columns.map((c) => c.name)).not.toContain('value');
  });
});
