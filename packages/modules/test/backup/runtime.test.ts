import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProjectsRuntime } from '../../src/projects/service';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe('createProjectsRuntime backup and profiles wiring', () => {
  it('exposes backup and profiles working on the same database, with backups next to it', () => {
    const dataDirectory = mkdtempSync(join(tmpdir(), 'dwp-runtime-backup-'));
    directories.push(dataDirectory);
    const runtime = createProjectsRuntime(join(dataDirectory, 'app.db'), {
      logDirectory: join(dataDirectory, 'logs'),
    });
    try {
      const profile = runtime.profiles.createProfile({ name: 'Work', settings: { theme: 'dark' } });
      const editor = runtime.profiles.createEditor({ name: 'Code', executable: 'code' });

      const snapshot = runtime.backup.exportConfig();
      expect(snapshot.data['app_profiles']).toHaveLength(1);
      expect(snapshot.data['external_editors']).toHaveLength(1);

      const file = runtime.backup.createBackup();
      expect(runtime.backup.listBackups().map((f) => f.name)).toEqual([file.name]);

      runtime.profiles.deleteProfile(profile.id);
      const text = runtime.backup.readBackup(file.name);
      const preview = runtime.backup.previewRestore(text);
      runtime.backup.restore(text, { confirm: preview.token });
      expect(runtime.profiles.listProfiles().map((p) => p.name)).toEqual(['Work']);
      expect(runtime.profiles.catalog.get(editor.id)).not.toBeNull();
    } finally {
      runtime.database.close();
    }
  });
});
