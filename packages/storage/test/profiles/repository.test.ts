import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database';
import {
  EditorNameConflictError,
  EditorNotFoundError,
  ExternalEditorsRepository,
  InvalidEditorInputError,
} from '../../src/repositories/editors';
import {
  AppProfileNameConflictError,
  AppProfileNotFoundError,
  InvalidProfileInputError,
  ProfilesRepository,
} from '../../src/repositories/profiles';

describe('ProfilesRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: ProfilesRepository;

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new ProfilesRepository(database);
  });
  afterEach(() => database.close());

  it('creates, lists, updates and deletes profiles', () => {
    const work = repository.createProfile({ name: 'Work', settings: { theme: 'dark' }, now: 10 });
    expect(work).toMatchObject({
      name: 'Work',
      settings: { theme: 'dark' },
      isActive: false,
      createdAt: 10,
    });
    repository.createProfile({ name: 'alpha' });
    expect(repository.listProfiles().map((p) => p.name)).toEqual(['alpha', 'Work']);

    const updated = repository.updateProfile(work.id, {
      name: 'Office',
      settings: { density: 'compact' },
    });
    expect(updated).toMatchObject({ name: 'Office', settings: { density: 'compact' } });

    expect(repository.deleteProfile(work.id)).toBe(true);
    expect(repository.deleteProfile(work.id)).toBe(false);
    expect(repository.getProfile(work.id)).toBeNull();
  });

  it('rejects blank names, non-object settings and duplicate names (case-insensitive)', () => {
    expect(() => repository.createProfile({ name: '   ' })).toThrow(InvalidProfileInputError);
    expect(() =>
      repository.createProfile({ name: 'x', settings: [] as unknown as Record<string, unknown> }),
    ).toThrow(InvalidProfileInputError);
    repository.createProfile({ name: 'Home' });
    expect(() => repository.createProfile({ name: 'home' })).toThrow(AppProfileNameConflictError);
    const other = repository.createProfile({ name: 'Other' });
    expect(() => repository.updateProfile(other.id, { name: 'HOME' })).toThrow(
      AppProfileNameConflictError,
    );
  });

  it('keeps exactly one active profile when switching', () => {
    const a = repository.createProfile({ name: 'A' });
    const b = repository.createProfile({ name: 'B' });
    expect(repository.getActiveProfile()).toBeNull();

    repository.activateProfile(a.id);
    expect(repository.getActiveProfile()?.id).toBe(a.id);
    repository.activateProfile(b.id);
    expect(repository.getActiveProfile()?.id).toBe(b.id);
    expect(repository.listProfiles().filter((p) => p.isActive)).toHaveLength(1);
    // Activating the active profile again is a no-op.
    repository.activateProfile(b.id);
    expect(
      repository
        .listProfiles()
        .filter((p) => p.isActive)
        .map((p) => p.id),
    ).toEqual([b.id]);
  });

  it('an unknown id leaves the active profile unchanged', () => {
    const a = repository.createProfile({ name: 'A' });
    repository.activateProfile(a.id);
    expect(() => repository.activateProfile('missing')).toThrow(AppProfileNotFoundError);
    expect(repository.getActiveProfile()?.id).toBe(a.id);
  });

  it('the database itself refuses two active profiles', () => {
    const a = repository.createProfile({ name: 'A' });
    const b = repository.createProfile({ name: 'B' });
    database.prepare('UPDATE app_profiles SET is_active = 1 WHERE id = ?').run(a.id);
    expect(() =>
      database.prepare('UPDATE app_profiles SET is_active = 1 WHERE id = ?').run(b.id),
    ).toThrow(/UNIQUE/);
  });
});

describe('ExternalEditorsRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: ExternalEditorsRepository;

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new ExternalEditorsRepository(database);
  });
  afterEach(() => database.close());

  it('creates editors with a default {file} template and lists them by name', () => {
    const code = repository.createEditor({ name: 'VS Code', executable: 'code' });
    expect(code).toMatchObject({
      name: 'VS Code',
      executable: 'code',
      argsTemplate: ['{file}'],
      available: null,
      availableCheckedAt: null,
    });
    repository.createEditor({
      name: 'Idea',
      executable: '/opt/idea/bin/idea.sh',
      argsTemplate: ['--line', '{line}', '{file}'],
    });
    expect(repository.listEditors().map((e) => e.name)).toEqual(['Idea', 'VS Code']);
  });

  it('validates executable and argument template', () => {
    expect(() => repository.createEditor({ name: 'x', executable: '  ' })).toThrow(
      InvalidEditorInputError,
    );
    expect(() => repository.createEditor({ name: 'x', executable: 'a\nb' })).toThrow(
      InvalidEditorInputError,
    );
    expect(() =>
      repository.createEditor({ name: 'x', executable: 'code', argsTemplate: ['--wait'] }),
    ).toThrow(/\{file\}/);
    expect(() =>
      repository.createEditor({ name: 'x', executable: 'code', argsTemplate: ['{path}'] }),
    ).toThrow(/Unknown placeholder/);
    expect(() =>
      repository.createEditor({
        name: 'x',
        executable: 'code',
        argsTemplate: 'file' as unknown as string[],
      }),
    ).toThrow(InvalidEditorInputError);
    expect(() =>
      repository.createEditor({ name: 'x', executable: 'code', argsTemplate: ['{file}\0'] }),
    ).toThrow(InvalidEditorInputError);
  });

  it('rejects duplicate names and unknown ids', () => {
    const editor = repository.createEditor({ name: 'Code', executable: 'code' });
    expect(() => repository.createEditor({ name: 'CODE', executable: 'other' })).toThrow(
      EditorNameConflictError,
    );
    expect(() => repository.updateEditor('missing', { name: 'n' })).toThrow(EditorNotFoundError);
    expect(repository.deleteEditor(editor.id)).toBe(true);
    expect(repository.deleteEditor(editor.id)).toBe(false);
  });

  it('records availability and clears it when the executable changes', () => {
    const editor = repository.createEditor({ name: 'Code', executable: 'code' });
    const checked = repository.recordAvailability(editor.id, {
      available: false,
      reason: 'not_found',
      checkedAt: 50,
    });
    expect(checked).toMatchObject({
      available: false,
      unavailableReason: 'not_found',
      availableCheckedAt: 50,
    });

    const renamed = repository.updateEditor(editor.id, { name: 'Code 2' });
    expect(renamed.available).toBe(false);

    const changed = repository.updateEditor(editor.id, { executable: 'codium' });
    expect(changed).toMatchObject({
      available: null,
      unavailableReason: null,
      availableCheckedAt: null,
    });

    expect(
      repository.recordAvailability(editor.id, { available: true, checkedAt: 60 }),
    ).toMatchObject({ available: true, unavailableReason: null });
  });
});
