import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database';
import { NotificationPreferencesRepository } from '../../src/repositories/notifications';

describe('NotificationPreferencesRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: NotificationPreferencesRepository;

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new NotificationPreferencesRepository(database);
  });
  afterEach(() => database.close());

  it('falls back to defaults when nothing was saved', () => {
    expect(repository.get(null)).toBeNull();
    expect(repository.resolve('p1')).toEqual({
      source: 'default',
      preference: {
        projectId: 'p1',
        enabled: true,
        minSeverity: 'info',
        browser: false,
        updatedAt: null,
      },
    });
  });

  it('lets a project override the global preference and fall back when removed', () => {
    repository.set(null, { minSeverity: 'warning', browser: true }, 10);
    expect(repository.resolve('p1')).toMatchObject({
      source: 'global',
      preference: { enabled: true, minSeverity: 'warning', browser: true },
    });

    repository.set('p1', { enabled: false }, 20);
    expect(repository.resolve('p1')).toMatchObject({
      source: 'project',
      // a project row starts from what applied to it, then changes only what was asked
      preference: { projectId: 'p1', enabled: false, minSeverity: 'warning', browser: true },
    });
    expect(repository.resolve('p2').source).toBe('global');

    expect(repository.delete('p1')).toBe(true);
    expect(repository.delete('p1')).toBe(false);
    expect(repository.resolve('p1').source).toBe('global');
  });

  it('updates in place: one row per scope', () => {
    repository.set('p1', { enabled: false }, 1);
    const saved = repository.set('p1', { minSeverity: 'error' }, 2);
    expect(saved).toMatchObject({ enabled: false, minSeverity: 'error', updatedAt: 2 });
    repository.set(null, { enabled: false }, 3);
    repository.set(null, { enabled: true }, 4);
    expect(repository.list().map((preference) => preference.projectId)).toEqual([null, 'p1']);
  });

  it('rejects an unknown severity', () => {
    expect(() => repository.set(null, { minSeverity: 'fatal' as never })).toThrow();
  });
});
