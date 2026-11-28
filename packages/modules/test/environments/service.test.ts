import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EnvRequiredMissingError, SECRET_MASK } from '@dwp/core';
import {
  EnvironmentsRepository,
  EnvProfileCycleError,
  openDatabase,
  ProjectsRepository,
  SecretBox,
} from '@dwp/storage';
import { EnvImportError, EnvironmentsService } from '../../src/environments/service';

const SECRET = 'top-secret-value-7731';

describe('EnvironmentsService', () => {
  let database: ReturnType<typeof openDatabase>;
  let repo: EnvironmentsRepository;
  let files: Map<string, string>;
  let service: EnvironmentsService;
  let actionId: string;
  let projectId: string;

  const ctx = (extra: Record<string, unknown> = {}) => ({
    actionId,
    projectId,
    workingDirectory: '/work',
    hostEnvironment: { PATH: '/bin', LAYER: 'host' },
    ...extra,
  });

  beforeEach(() => {
    database = openDatabase(':memory:');
    repo = new EnvironmentsRepository(database, new SecretBox(randomBytes(32)));
    files = new Map();
    service = new EnvironmentsService({
      repository: repo,
      readEnvFile: (path) => files.get(path) ?? null,
      actor: () => 'tester',
    });
    const projects = new ProjectsRepository(database);
    projectId = projects.createProject({ name: 'p', path: '/tmp/dwp-env-svc' }).id;
    actionId = projects.createAction({
      projectId,
      category: 'run',
      name: 'a',
      executable: 'node',
      args: [],
      workingDirectory: '/tmp/dwp-env-svc',
    }).id;
  });
  afterEach(() => database.close());

  describe('resolution precedence (docs/01 section 4)', () => {
    it('host < project < profile (parent -> child) < workspace < env file < action < run', () => {
      const base = service.createProfile({ name: 'base' });
      const child = service.createProfile({ name: 'child', parentId: base.id, envFiles: ['.env'] });
      service.setVariable(base.id, { key: 'LAYER', value: 'parent' });
      service.setVariable(base.id, { key: 'ONLY_PARENT', value: 'p' });
      service.setVariable(child.id, { key: 'LAYER', value: 'child' });
      service.selectProfileForAction(actionId, child.id);

      const project = service.scopedProfile('project', projectId);
      service.setVariable(project.id, { key: 'LAYER', value: 'project' });
      service.setVariable(project.id, { key: 'ONLY_PROJECT', value: 'pr' });
      const workspace = service.scopedProfile('workspace', 'ws1');
      service.setVariable(workspace.id, { key: 'LAYER', value: 'workspace' });
      files.set('/work/.env', 'LAYER=file\nFROM_FILE=f\n');
      const action = service.scopedProfile('action', actionId);

      const at = (extra: Record<string, unknown> = {}) =>
        service.resolveForAction(ctx({ workspaceId: 'ws1', ...extra }));

      let resolved = at();
      expect(resolved.env.LAYER).toBe('file');
      expect(resolved.sources.LAYER).toEqual({ layer: 'envFile', label: '.env' });
      expect(resolved.env).toMatchObject({
        PATH: '/bin',
        ONLY_PARENT: 'p',
        ONLY_PROJECT: 'pr',
        FROM_FILE: 'f',
      });

      service.setVariable(action.id, { key: 'LAYER', value: 'action' });
      expect(at().env.LAYER).toBe('action');
      resolved = at({ overrides: { LAYER: 'run' } });
      expect(resolved.env.LAYER).toBe('run');
      expect(resolved.sources.LAYER?.layer).toBe('run');

      files.delete('/work/.env');
      service.removeVariable(action.id, 'LAYER');
      expect(at().env.LAYER).toBe('workspace');
      expect(service.resolveForAction(ctx()).env.LAYER).toBe('child');
      service.selectProfileForAction(actionId, null);
      expect(service.resolveForAction(ctx()).env.LAYER).toBe('project');
      service.removeVariable(project.id, 'LAYER');
      expect(service.resolveForAction(ctx()).env.LAYER).toBe('host');
    });

    it('multi-level inheritance: grandparent < parent < child', () => {
      const a = service.createProfile({ name: 'a' });
      const b = service.createProfile({ name: 'b', parentId: a.id });
      const c = service.createProfile({ name: 'c', parentId: b.id });
      service.setVariable(a.id, { key: 'X', value: 'a' });
      service.setVariable(a.id, { key: 'Y', value: 'a' });
      service.setVariable(a.id, { key: 'Z', value: 'a' });
      service.setVariable(b.id, { key: 'X', value: 'b' });
      service.setVariable(b.id, { key: 'Y', value: 'b' });
      service.setVariable(c.id, { key: 'X', value: 'c' });
      service.selectProfileForAction(actionId, c.id);
      const env = service.resolveForAction(ctx()).env;
      expect([env.X, env.Y, env.Z]).toEqual(['c', 'b', 'a']);
    });

    it('a project can inherit a global profile and still override it', () => {
      const shared = service.createProfile({ name: 'shared' });
      service.setVariable(shared.id, { key: 'A', value: 'shared' });
      service.setVariable(shared.id, { key: 'B', value: 'shared' });
      const project = service.scopedProfile('project', projectId);
      service.updateProfile(project.id, { parentId: shared.id });
      service.setVariable(project.id, { key: 'B', value: 'project' });
      const env = service.resolveForAction(ctx()).env;
      expect([env.A, env.B]).toEqual(['shared', 'project']);
    });

    it('masks secrets coming from any layer, including host variables that look like secrets', () => {
      const profile = service.createProfile({ name: 'p' });
      service.setVariable(profile.id, { key: 'DB_PASS', value: SECRET, secret: true });
      service.selectProfileForAction(actionId, profile.id);
      files.set('/work/.env', `GITHUB_TOKEN=${SECRET}-file\n`);
      service.updateProfile(profile.id, { envFiles: ['.env'] });
      const resolved = service.resolveForAction(
        ctx({ hostEnvironment: { PATH: '/bin', NPM_TOKEN: `${SECRET}-host` } }),
      );
      expect(resolved.env.DB_PASS).toBe(SECRET);
      expect(resolved.snapshot.values).toMatchObject({
        PATH: '/bin',
        DB_PASS: SECRET_MASK,
        GITHUB_TOKEN: SECRET_MASK,
        NPM_TOKEN: SECRET_MASK,
      });
      expect(JSON.stringify(resolved)).not.toContain(SECRET);
    });

    it('reports a missing required variable and a cycle introduced behind the API', () => {
      const profile = service.createProfile({ name: 'p' });
      service.setVariable(profile.id, { key: 'DB_URL', required: true });
      service.selectProfileForAction(actionId, profile.id);
      expect(() => service.resolveForAction(ctx())).toThrow(EnvRequiredMissingError);
      expect(() => service.resolveForAction(ctx({ overrides: { DB_URL: 'x' } }))).not.toThrow();

      // The repository refuses cycles; a hand-corrupted database is still detected, not looped on.
      const other = service.createProfile({ name: 'other', parentId: profile.id });
      database
        .prepare('UPDATE env_profiles SET parent_id = ? WHERE id = ?')
        .run(other.id, profile.id);
      expect(() => service.resolveForAction(ctx())).toThrow(EnvProfileCycleError);
    });

    it('rejects a parent change that would create a cycle', () => {
      const a = service.createProfile({ name: 'a' });
      const b = service.createProfile({ name: 'b', parentId: a.id });
      expect(() => service.updateProfile(a.id, { parentId: b.id })).toThrow(EnvProfileCycleError);
    });
  });

  describe('preview', () => {
    it('is masked, shows the winning source and lists missing required keys without throwing', () => {
      const profile = service.createProfile({ name: 'Prod', envFiles: ['missing.env'] });
      service.setVariable(profile.id, {
        key: 'API_KEY',
        value: SECRET,
        secret: true,
        required: true,
      });
      service.setVariable(profile.id, { key: 'MODE', value: 'prod' });
      service.setVariable(profile.id, { key: 'DB_URL', required: true });
      service.selectProfileForAction(actionId, profile.id);

      const preview = service.previewForAction(ctx());
      expect(JSON.stringify(preview)).not.toContain(SECRET);
      expect(preview.missingRequired).toEqual(['DB_URL']);
      expect(preview.warnings).toEqual(['Env file not found: missing.env (profile Prod)']);
      const byKey = Object.fromEntries(preview.variables.map((v) => [v.key, v]));
      expect(byKey.API_KEY).toMatchObject({
        value: SECRET_MASK,
        secret: true,
        required: true,
        source: { layer: 'profile', label: 'Prod' },
      });
      expect(byKey.MODE).toMatchObject({ value: 'prod', secret: false });
      expect(byKey.PATH).toMatchObject({ source: { layer: 'host' } });
      expect(byKey.DB_URL).toBeUndefined();
    });
  });

  describe('secret reveal and audit', () => {
    it('returns the plaintext only through revealSecret and audits who/when/which key, not the value', () => {
      const profile = service.createProfile({ name: 'p' });
      service.setVariable(profile.id, { key: 'API_KEY', value: SECRET, secret: true });
      expect(service.getProfile(profile.id).variables[0]?.value).toBeNull();

      expect(service.revealSecret(profile.id, 'API_KEY')).toBe(SECRET);
      expect(service.revealSecret(profile.id, 'API_KEY', 'alice')).toBe(SECRET);
      const audit = service.auditLog(profile.id);
      expect(audit.map((e) => [e.key, e.action, e.actor])).toEqual([
        ['API_KEY', 'reveal', 'alice'],
        ['API_KEY', 'reveal', 'tester'],
      ]);
      expect(audit[0]?.occurredAt).toBeGreaterThan(0);
      expect(JSON.stringify(audit)).not.toContain(SECRET);
    });

    it('does not audit a failed reveal and never leaks the value into history', () => {
      const profile = service.createProfile({ name: 'p' });
      service.setVariable(profile.id, { key: 'API_KEY', value: SECRET, secret: true });
      service.setVariable(profile.id, { key: 'API_KEY', value: `${SECRET}-2` });
      expect(() => service.revealSecret(profile.id, 'NOPE')).toThrow();
      expect(service.auditLog(profile.id)).toEqual([]);
      const history = JSON.stringify(service.history(profile.id));
      expect(history).not.toContain(SECRET);
      expect(history).toContain('API_KEY');
    });
  });

  describe('export / import', () => {
    function seed() {
      const base = service.createProfile({ name: 'base' });
      const profile = service.createProfile({
        name: 'Prod',
        kind: 'prod',
        description: 'production',
        parentId: base.id,
        envFiles: ['.env.prod'],
      });
      service.setVariable(profile.id, {
        key: 'API_KEY',
        value: SECRET,
        secret: true,
        required: true,
      });
      service.setVariable(profile.id, { key: 'MODE', value: 'prod' });
      return { base, profile };
    }

    it('omits secret values by default: keys and flags only', () => {
      const { profile } = seed();
      const exported = service.exportProfile(profile.id);
      expect(JSON.stringify(exported)).not.toContain(SECRET);
      expect(exported).toMatchObject({
        format: 'dwp-env-profile',
        version: 1,
        name: 'Prod',
        parentName: 'base',
        includesSecrets: false,
        envFiles: ['.env.prod'],
      });
      expect(exported.variables).toEqual([
        { key: 'API_KEY', value: null, secret: true, required: true },
        { key: 'MODE', value: 'prod', secret: false, required: false },
      ]);
      expect(service.auditLog(profile.id)).toEqual([]);
    });

    it('includes secrets only on explicit opt-in, and audits it', () => {
      const { profile } = seed();
      const exported = service.exportProfile(profile.id, { includeSecrets: true });
      expect(exported.includesSecrets).toBe(true);
      expect(exported.variables[0]?.value).toBe(SECRET);
      expect(service.auditLog(profile.id).map((e) => [e.key, e.action])).toEqual([
        ['API_KEY', 'export'],
      ]);
      const falsy = service.exportProfile(profile.id, { includeSecrets: false });
      expect(JSON.stringify(falsy)).not.toContain(SECRET);
    });

    it('round-trips through import, re-encrypting secrets that were exported with opt-in', () => {
      const { profile } = seed();
      const exported = service.exportProfile(profile.id, { includeSecrets: true });
      service.deleteProfile(profile.id);
      const imported = service.importProfile(JSON.parse(JSON.stringify(exported)));
      expect(imported).toMatchObject({ name: 'Prod', kind: 'prod', envFiles: ['.env.prod'] });
      expect(imported.parentId).not.toBeNull();
      expect(service.revealSecret(imported.id, 'API_KEY')).toBe(SECRET);
      expect(service.getProfile(imported.id).variables.map((v) => v.key)).toEqual([
        'API_KEY',
        'MODE',
      ]);
    });

    it('imports a default (secret-less) export as placeholders that fail the required check', () => {
      const { profile } = seed();
      const exported = service.exportProfile(profile.id);
      service.deleteProfile(profile.id);
      const imported = service.importProfile(exported);
      expect(service.getProfile(imported.id).variables[0]).toMatchObject({
        key: 'API_KEY',
        secret: true,
        required: true,
        hasValue: false,
      });
      service.selectProfileForAction(actionId, imported.id);
      expect(() => service.resolveForAction(ctx())).toThrow(EnvRequiredMissingError);
    });

    it('reports name conflicts instead of overwriting; rename picks a free name', () => {
      const { profile } = seed();
      const exported = service.exportProfile(profile.id, { includeSecrets: true });
      expect(() => service.importProfile(exported)).toThrow(EnvImportError);
      const renamed = service.importProfile(exported, { onConflict: 'rename' });
      expect(renamed.name).toBe('Prod (2)');
      expect(service.importProfile(exported, { onConflict: 'rename' }).name).toBe('Prod (3)');
      expect(service.getProfile(profile.id).variables.find((v) => v.key === 'MODE')?.value).toBe(
        'prod',
      );
    });

    it('validates input and never echoes secret values in errors', () => {
      const { profile } = seed();
      const exported = service.exportProfile(profile.id, { includeSecrets: true });
      const bad = { ...exported, name: 'Other', version: 2 };
      try {
        service.importProfile(bad);
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(EnvImportError);
        expect((error as Error).message).not.toContain(SECRET);
      }
      const dup = {
        ...exported,
        name: 'Dup',
        variables: [
          { key: 'A', value: SECRET, secret: true, required: false },
          { key: 'A', value: SECRET, secret: true, required: false },
        ],
      };
      try {
        service.importProfile(dup);
        expect.unreachable();
      } catch (error) {
        expect((error as Error).message).not.toContain(SECRET);
      }
      expect(service.listProfiles().map((p) => p.name)).toEqual(['base', 'Prod']);
      expect(() => service.importProfile({ ...exported, name: 'X', parentName: 'ghost' })).toThrow(
        /ghost/,
      );
      expect(() =>
        service.importProfile({
          ...exported,
          name: 'Y',
          variables: [{ key: 'BAD=KEY', value: SECRET, secret: true, required: false }],
        }),
      ).toThrow(EnvImportError);
      expect(service.listProfiles().map((p) => p.name)).toEqual(['base', 'Prod']);
    });
  });
});
