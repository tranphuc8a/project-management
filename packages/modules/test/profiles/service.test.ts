import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AppProfileNotFoundError,
  ExternalEditorsRepository,
  InvalidProfileInputError,
  openDatabase,
  ProfilesRepository,
} from '@dwp/storage';
import { createExecutableProbe, renderEditorArgs } from '../../src/profiles/editors';
import { ProfilesService } from '../../src/profiles/service';

const posix = process.platform !== 'win32';

describe('ProfilesService', () => {
  let database: ReturnType<typeof openDatabase>;
  let directory: string;
  let service: ProfilesService;

  function script(name: string, mode = 0o755): string {
    const path = join(directory, name);
    writeFileSync(path, '#!/bin/sh\nexit 0\n');
    chmodSync(path, mode);
    return path;
  }

  beforeEach(() => {
    database = openDatabase(':memory:');
    directory = mkdtempSync(join(tmpdir(), 'dwp-profiles-'));
    service = new ProfilesService({
      profiles: new ProfilesRepository(database),
      editors: new ExternalEditorsRepository(database),
      probe: createExecutableProbe({ pathEnv: directory }),
      now: () => 1000,
    });
  });
  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  describe('application profiles', () => {
    it('creates, updates, lists and deletes profiles with validated settings', () => {
      const profile = service.createProfile({
        name: 'Work',
        settings: { theme: 'dark', density: 'compact', shortcuts: { run: 'Ctrl+R' } },
      });
      expect(profile).toMatchObject({ name: 'Work', isActive: false, createdAt: 1000 });
      const updated = service.updateProfile(profile.id, { settings: { theme: 'light' } });
      expect(updated.settings).toEqual({ theme: 'light' });
      expect(service.listProfiles().map((p) => p.name)).toEqual(['Work']);
      expect(service.deleteProfile(profile.id)).toBe(true);
      expect(() => service.getProfile(profile.id)).toThrow(AppProfileNotFoundError);
    });

    it('rejects invalid settings without echoing values', () => {
      expect(() =>
        service.createProfile({ name: 'x', settings: { theme: 'neon' } as never }),
      ).toThrow(InvalidProfileInputError);
      try {
        service.createProfile({ name: 'x', settings: { unknownKey: 'super-secret' } as never });
      } catch (error) {
        expect((error as Error).message).not.toContain('super-secret');
      }
    });

    it('switching leaves exactly one profile active', async () => {
      const a = service.createProfile({ name: 'A', settings: { theme: 'dark' } });
      const b = service.createProfile({ name: 'B', settings: { theme: 'light' } });
      expect(service.getActiveProfile()).toBeNull();

      const first = await service.activateProfile(a.id);
      expect(first.profile.isActive).toBe(true);
      expect(first.applied).toEqual(['theme']);
      expect(first.unavailable).toEqual([]);

      await service.activateProfile(b.id);
      expect(service.getActiveProfile()?.id).toBe(b.id);
      expect(
        service
          .listProfiles()
          .filter((p) => p.isActive)
          .map((p) => p.id),
      ).toEqual([b.id]);
      await expect(service.activateProfile('missing')).rejects.toBeInstanceOf(
        AppProfileNotFoundError,
      );
      expect(service.getActiveProfile()?.id).toBe(b.id);
    });

    it('applies available settings and names unavailable tools without substituting them', async () => {
      // A usable editor exists, but the profile asks for another one that is not installed.
      service.createEditor({ name: 'Available', executable: script('available-editor') });
      const missing = service.createEditor({
        name: 'Missing',
        executable: join(directory, 'nope'),
      });
      const profile = service.createProfile({
        name: 'Dev',
        settings: {
          theme: 'dark',
          defaultEditorId: missing.id,
          terminal: { shell: join(directory, 'no-such-shell'), theme: 'solarized' },
        },
      });

      const result = await service.activateProfile(profile.id);

      expect(result.profile.isActive).toBe(true);
      expect(service.getActiveProfile()?.settings).toMatchObject({ defaultEditorId: missing.id });
      expect(result.applied).toEqual(['terminal.theme', 'theme']);
      expect(result.unavailable).toEqual([
        { kind: 'editor', ref: missing.id, name: 'Missing', reason: 'executable_not_found' },
        {
          kind: 'shell',
          ref: join(directory, 'no-such-shell'),
          name: null,
          reason: 'executable_not_found',
        },
      ]);
    });

    it('reports a default editor that is no longer configured', async () => {
      const profile = service.createProfile({ name: 'Dev', settings: { defaultEditorId: 'gone' } });
      const result = await service.activateProfile(profile.id);
      expect(result.unavailable).toEqual([
        { kind: 'editor', ref: 'gone', name: null, reason: 'not_configured' },
      ]);
      expect(result.applied).toEqual([]);
    });

    it('reports nothing when every referenced tool is available', async () => {
      const editor = service.createEditor({ name: 'Ed', executable: script('ed') });
      const profile = service.createProfile({
        name: 'Ok',
        settings: { defaultEditorId: editor.id, terminal: { shell: script('sh2') } },
      });
      const result = await service.activateProfile(profile.id);
      expect(result.unavailable).toEqual([]);
      expect(result.applied).toEqual(['defaultEditorId', 'terminal.shell']);
    });
  });

  describe('external editors', () => {
    it('reports each editor as available or unavailable, with the reason', async () => {
      const ok = service.createEditor({ name: 'ok', executable: script('ok-editor') });
      const missing = service.createEditor({
        name: 'missing',
        executable: join(directory, 'absent'),
      });
      const folder = join(directory, 'a-folder');
      mkdirSync(folder);
      const dir = service.createEditor({ name: 'dir', executable: folder });
      const viaPath = service.createEditor({ name: 'viaPath', executable: 'path-editor' });
      script('path-editor');
      const notFoundOnPath = service.createEditor({ name: 'notOnPath', executable: 'not-on-path' });

      const checks = Object.fromEntries((await service.checkEditors()).map((c) => [c.name, c]));

      expect(checks['ok']).toMatchObject({
        available: true,
        reason: null,
        resolvedPath: join(directory, 'ok-editor'),
      });
      expect(checks['missing']).toMatchObject({
        available: false,
        reason: 'executable_not_found',
        resolvedPath: null,
      });
      expect(checks['dir']).toMatchObject({ available: false, reason: 'not_a_file' });
      expect(checks['viaPath']).toMatchObject({
        available: true,
        resolvedPath: join(directory, 'path-editor'),
      });
      expect(checks['notOnPath']).toMatchObject({
        available: false,
        reason: 'executable_not_found',
      });
      // Results are persisted on the editor records.
      expect(service.getEditor(ok.id)).toMatchObject({ available: true, availableCheckedAt: 1000 });
      expect(service.getEditor(missing.id)).toMatchObject({
        available: false,
        unavailableReason: 'executable_not_found',
      });
      expect(service.getEditor(dir.id)?.available).toBe(false);
      expect(service.getEditor(viaPath.id)?.available).toBe(true);
      expect(service.getEditor(notFoundOnPath.id)?.available).toBe(false);
    });

    it.skipIf(!posix)(
      'a file without execute permission is unavailable, not silently skipped',
      async () => {
        service.createEditor({ name: 'noexec', executable: script('noexec', 0o644) });
        const [check] = await service.checkEditors();
        expect(check).toMatchObject({ available: false, reason: 'executable_not_runnable' });
      },
    );

    it('never offers a replacement for an unavailable editor', async () => {
      service.createEditor({ name: 'good', executable: script('good') });
      const bad = service.createEditor({ name: 'bad', executable: join(directory, 'bad') });
      const check = await service.checkEditor(bad.id);
      expect(check).toMatchObject({
        editorId: bad.id,
        executable: join(directory, 'bad'),
        available: false,
      });
      expect(Object.keys(check ?? {})).not.toContain('fallback');
      expect(await service.checkEditor('missing')).toBeNull();
    });

    it('survives a probe that throws', async () => {
      const throwing = new ProfilesService({
        profiles: new ProfilesRepository(database),
        editors: new ExternalEditorsRepository(database),
        probe: async () => {
          throw new Error('boom');
        },
      });
      throwing.createEditor({ name: 'x', executable: 'x' });
      expect((await throwing.checkEditors())[0]).toMatchObject({ available: false });
    });

    it('exposes the editors through a catalog the file launcher can use', () => {
      const editor = service.createEditor({
        name: 'VS Code',
        executable: 'code',
        argsTemplate: ['--goto', '{file}:{line}'],
      });
      expect(service.catalog.list()).toEqual([
        {
          id: editor.id,
          name: 'VS Code',
          executable: 'code',
          args: ['--goto', '{file}:{line}'],
          enabled: true,
        },
      ]);
      expect(service.catalog.get(editor.id)?.executable).toBe('code');
      expect(service.catalog.get('missing')).toBeNull();
      service.deleteEditor(editor.id);
      expect(service.catalog.list()).toEqual([]);
    });
  });

  describe('renderEditorArgs', () => {
    it('substitutes {file} and {line}', () => {
      expect(
        renderEditorArgs(['--goto', '{file}:{line}'], { file: '/p/a b.ts', line: 12 }),
      ).toEqual(['--goto', '/p/a b.ts:12']);
      expect(renderEditorArgs(['{file}', '{line}', '{file}'], { file: 'f' })).toEqual([
        'f',
        '1',
        'f',
      ]);
      expect(renderEditorArgs(['{file}'], { file: '{line}', line: 3 })).toEqual(['{line}']);
    });
  });
});
