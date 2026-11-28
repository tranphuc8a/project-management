import type {
  AppProfileDto,
  EditorCheckDto,
  EditorConfigDto,
  ProfileActivationDto,
} from '@dwp/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiFixture, type ApiFixture } from '../helpers/api-fixture';
import { expectApiError } from '../helpers/orchestration';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const MISSING_EDITOR = '/definitely/not/an/editor-binary';

describe('profile and editor API routes', () => {
  let fixture: ApiFixture;
  const api = (...args: Parameters<ApiFixture['api']>) => fixture.api(...args);

  beforeEach(async () => {
    fixture = await createApiFixture();
  });

  afterEach(async () => {
    await fixture.close();
  });

  async function createProfile(name: string, settings?: object): Promise<AppProfileDto> {
    const response = await api('POST', '/api/v1/profiles', {
      name,
      ...(settings === undefined ? {} : { settings }),
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json().data as AppProfileDto;
  }

  async function createEditor(name: string, executable: string): Promise<EditorConfigDto> {
    const response = await api('POST', '/api/v1/editors/config', { name, executable });
    expect(response.statusCode, response.body).toBe(201);
    return response.json().data as EditorConfigDto;
  }

  describe('application profiles', () => {
    it('creates, lists, renames and deletes profiles', async () => {
      expect((await api('GET', '/api/v1/profiles')).json().data).toEqual({ profiles: [] });
      const focus = await createProfile('Focus', {
        theme: 'dark',
        density: 'compact',
        shortcuts: { 'open-file': 'ctrl+p' },
        terminal: { theme: 'solarized' },
      });
      expect(focus).toMatchObject({
        name: 'Focus',
        isActive: false,
        settings: { theme: 'dark', density: 'compact', terminal: { theme: 'solarized' } },
      });
      const plain = await createProfile('Plain');
      expect(plain.settings).toEqual({});

      const list = (await api('GET', '/api/v1/profiles')).json().data as {
        profiles: AppProfileDto[];
      };
      expect(list.profiles.map((profile) => profile.name).sort()).toEqual(['Focus', 'Plain']);

      const renamed = await api('PATCH', `/api/v1/profiles/${plain.id}`, {
        name: 'Quiet',
        settings: { language: 'vi' },
      });
      expect(renamed.json().data).toMatchObject({ name: 'Quiet', settings: { language: 'vi' } });

      expect((await api('DELETE', `/api/v1/profiles/${plain.id}`)).statusCode).toBe(204);
      expectApiError(
        await api('DELETE', `/api/v1/profiles/${plain.id}`),
        404,
        'NOT_FOUND',
        'PROFILE_NOT_FOUND',
      );
    });

    it('validates names, settings and duplicates', async () => {
      await createProfile('Taken');
      expectApiError(
        await api('POST', '/api/v1/profiles', { name: '   ' }),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('POST', '/api/v1/profiles', { name: 'x', settings: { theme: 'neon' } }),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('POST', '/api/v1/profiles', { name: 'x', settings: { unknownSetting: 1 } }),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('POST', '/api/v1/profiles', { name: 'Taken' }),
        409,
        'CONFLICT',
        'PROFILE_NAME_CONFLICT',
      );
      const other = await createProfile('Other');
      expectApiError(
        await api('PATCH', `/api/v1/profiles/${other.id}`, { name: 'Taken' }),
        409,
        'CONFLICT',
        'PROFILE_NAME_CONFLICT',
      );
      expectApiError(
        await api('PATCH', `/api/v1/profiles/${other.id}`, {}),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('PATCH', '/api/v1/profiles/nope', { name: 'x' }),
        404,
        'NOT_FOUND',
        'PROFILE_NOT_FOUND',
      );
    });

    it('keeps exactly one profile active and reports which one', async () => {
      expect((await api('GET', '/api/v1/profiles/active')).json().data).toEqual({ profile: null });
      const first = await createProfile('First', { theme: 'light' });
      const second = await createProfile('Second', { theme: 'dark' });

      const one = await api('POST', `/api/v1/profiles/${first.id}/activate`);
      expect(one.statusCode, one.body).toBe(200);
      const activation = one.json().data as ProfileActivationDto;
      expect(activation).toMatchObject({
        profile: { id: first.id, isActive: true },
        unavailable: [],
      });
      expect(activation.applied).toEqual(['theme']);
      expect((await api('GET', '/api/v1/profiles/active')).json().data.profile.id).toBe(first.id);

      await api('POST', `/api/v1/profiles/${second.id}/activate`);
      const list = (await api('GET', '/api/v1/profiles')).json().data as {
        profiles: AppProfileDto[];
      };
      expect(
        list.profiles.filter((profile) => profile.isActive).map((profile) => profile.id),
      ).toEqual([second.id]);
      expect((await api('GET', '/api/v1/profiles/active')).json().data.profile.id).toBe(second.id);

      // Deleting the active profile leaves no active one (defaults apply).
      expect((await api('DELETE', `/api/v1/profiles/${second.id}`)).statusCode).toBe(204);
      expect((await api('GET', '/api/v1/profiles/active')).json().data).toEqual({ profile: null });
      expectApiError(
        await api('POST', '/api/v1/profiles/nope/activate'),
        404,
        'NOT_FOUND',
        'PROFILE_NOT_FOUND',
      );
    });

    it('activates a profile whose tools are missing and reports them instead of substituting', async () => {
      const available = await createEditor('Available', process.execPath);
      const broken = await createEditor('Broken', MISSING_EDITOR);
      const profile = await createProfile('Tools', {
        theme: 'dark',
        defaultEditorId: broken.id,
        terminal: { shell: '/definitely/not/a/shell', theme: 'mono' },
      });

      const response = await api('POST', `/api/v1/profiles/${profile.id}/activate`);
      expect(response.statusCode, response.body).toBe(200);
      const activation = response.json().data as ProfileActivationDto;
      expect(activation.profile.isActive).toBe(true);
      expect(activation.profile.settings.defaultEditorId).toBe(broken.id);
      expect(activation.applied.sort()).toEqual(['terminal.theme', 'theme']);
      expect(activation.unavailable).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'editor', ref: broken.id, name: 'Broken' }),
          expect.objectContaining({ kind: 'shell', ref: '/definitely/not/a/shell' }),
        ]),
      );
      for (const tool of activation.unavailable) expect(tool.reason).toEqual(expect.any(String));
      // The working editor is not offered as a replacement anywhere.
      expect(JSON.stringify(activation)).not.toContain(available.id);
      expect(
        (await api('GET', '/api/v1/profiles/active')).json().data.profile.settings,
      ).toMatchObject({ defaultEditorId: broken.id });
    });

    it('reports a profile that names an editor that no longer exists', async () => {
      const profile = await createProfile('Ghost', { defaultEditorId: 'deleted-editor' });
      const activation = (await api('POST', `/api/v1/profiles/${profile.id}/activate`)).json()
        .data as ProfileActivationDto;
      expect(activation.unavailable).toEqual([
        expect.objectContaining({
          kind: 'editor',
          ref: 'deleted-editor',
          reason: 'not_configured',
        }),
      ]);
      expect(activation.applied).toEqual([]);
    });
  });

  describe('editor configuration', () => {
    it('creates editors with the default arguments and updates them', async () => {
      const editor = await createEditor('Code', process.execPath);
      expect(editor).toMatchObject({
        name: 'Code',
        executable: process.execPath,
        argsTemplate: ['{file}'],
        available: null,
        availableCheckedAt: null,
      });
      const updated = await api('PATCH', `/api/v1/editors/config/${editor.id}`, {
        name: 'Code 2',
        argsTemplate: ['-g', '{file}:{line}'],
      });
      expect(updated.json().data).toMatchObject({
        name: 'Code 2',
        argsTemplate: ['-g', '{file}:{line}'],
      });
      const list = (await api('GET', '/api/v1/editors/config')).json().data as {
        editors: EditorConfigDto[];
      };
      expect(list.editors.map((entry) => entry.name)).toEqual(['Code 2']);
      expect((await api('DELETE', `/api/v1/editors/config/${editor.id}`)).statusCode).toBe(204);
      expectApiError(
        await api('DELETE', `/api/v1/editors/config/${editor.id}`),
        404,
        'NOT_FOUND',
        'EDITOR_NOT_FOUND',
      );
    });

    it('validates editor definitions: placeholders, duplicates and shell-like input', async () => {
      await createEditor('Dup', process.execPath);
      expectApiError(
        await api('POST', '/api/v1/editors/config', { name: 'Dup', executable: process.execPath }),
        409,
        'CONFLICT',
        'EDITOR_NAME_CONFLICT',
      );
      expectApiError(
        await api('POST', '/api/v1/editors/config', {
          name: 'NoFile',
          executable: process.execPath,
          argsTemplate: ['--wait'],
        }),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('POST', '/api/v1/editors/config', {
          name: 'BadHole',
          executable: process.execPath,
          argsTemplate: ['{file}', '{path}'],
        }),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('POST', '/api/v1/editors/config', { name: 'Newline', executable: 'a\nb' }),
        400,
        'VALIDATION_FAILED',
      );
      expectApiError(
        await api('PATCH', '/api/v1/editors/config/nope', { name: 'x' }),
        404,
        'NOT_FOUND',
        'EDITOR_NOT_FOUND',
      );
    });

    it('checks editors and reports an unavailable one with its reason', async () => {
      const good = await createEditor('Good', process.execPath);
      const missing = await createEditor('Missing', MISSING_EDITOR);

      const all = await api('POST', '/api/v1/editors/check', {});
      expect(all.statusCode, all.body).toBe(200);
      const checks = all.json().data.checks as EditorCheckDto[];
      expect(checks.find((check) => check.editorId === good.id)).toMatchObject({
        available: true,
        resolvedPath: expect.any(String),
        reason: null,
      });
      expect(checks.find((check) => check.editorId === missing.id)).toMatchObject({
        available: false,
        resolvedPath: null,
        reason: 'executable_not_found',
      });

      // The outcome is stored with the editor, and an unavailable one stays unavailable.
      const list = (await api('GET', '/api/v1/editors/config')).json().data as {
        editors: EditorConfigDto[];
      };
      expect(list.editors.find((entry) => entry.id === missing.id)).toMatchObject({
        available: false,
        unavailableReason: expect.any(String),
        availableCheckedAt: expect.any(Number),
      });
      expect(list.editors.find((entry) => entry.id === good.id)?.available).toBe(true);

      const one = (await api('POST', '/api/v1/editors/check', { editorId: missing.id })).json().data
        .checks as EditorCheckDto[];
      expect(one).toHaveLength(1);
      expect(one[0]).toMatchObject({ editorId: missing.id, available: false });
      expectApiError(
        await api('POST', '/api/v1/editors/check', { editorId: 'nope' }),
        404,
        'NOT_FOUND',
        'EDITOR_NOT_FOUND',
      );
    });

    it('checks nothing when no editor is configured', async () => {
      const response = await api('POST', '/api/v1/editors/check', {});
      expect(response.json().data).toEqual({ checks: [] });
    });
  });
});
