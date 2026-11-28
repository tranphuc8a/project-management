import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileGuardError, type ResolvedPath } from '@dwp/host';
import {
  EditorUnavailableError,
  ExternalEditorLauncher,
  type EditorCatalog,
  type EditorDefinition,
  type EditorSpawner,
} from '../../src/files/editor';

let base: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'dwp-editor-')));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

function catalog(editors: EditorDefinition[]): EditorCatalog {
  return {
    list: () => editors,
    get: (id) => editors.find((editor) => editor.id === id) ?? null,
  };
}

function file(path: string): ResolvedPath {
  return { path, requested: path, root: base, relativePath: 'f', kind: 'file' };
}

function recordingSpawner(): EditorSpawner & {
  calls: { executable: string; args: readonly string[] }[];
} {
  const calls: { executable: string; args: readonly string[] }[] = [];
  return {
    calls,
    spawn: async (executable, args) => {
      calls.push({ executable, args });
      return { pid: 4242 };
    },
  };
}

async function script(name: string, body = '#!/bin/sh\nexit 0\n', mode = 0o755): Promise<string> {
  const path = join(base, name);
  await writeFile(path, body);
  await chmod(path, mode);
  return path;
}

async function waitForFile(path: string): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const content = await readFile(path, 'utf8');
      if (content.endsWith('DONE\n')) return content;
    } catch {
      // Not written yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('The editor script did not finish.');
}

describe('ExternalEditorLauncher', () => {
  it('substitutes {file} and {line} in templates and spawns the absolute executable', async () => {
    const executable = await script('code');
    const spawner = recordingSpawner();
    const launcher = new ExternalEditorLauncher({
      catalog: catalog([{ id: 'code', name: 'Code', executable, args: ['-g', '{file}:{line}'] }]),
      spawner,
    });
    const result = await launcher.launch({ editorId: 'code', file: file('/p/src/a.ts'), line: 12 });
    expect(result).toEqual({ editorId: 'code', pid: 4242 });
    expect(spawner.calls).toEqual([{ executable, args: ['-g', '/p/src/a.ts:12'] }]);
  });

  it('defaults to just the file and to line 1', async () => {
    const executable = await script('ed');
    const spawner = recordingSpawner();
    const launcher = new ExternalEditorLauncher({
      catalog: catalog([
        { id: 'plain', name: 'Plain', executable, args: [] },
        { id: 'liney', name: 'Liney', executable, args: ['+{line}', '{file}'] },
      ]),
      spawner,
    });
    await launcher.launch({ editorId: 'plain', file: file('/p/a.ts') });
    await launcher.launch({ editorId: 'liney', file: file('/p/a.ts') });
    expect(spawner.calls.map((call) => call.args)).toEqual([['/p/a.ts'], ['+1', '/p/a.ts']]);
  });

  it('really starts the program without a shell: odd file names reach it untouched', async () => {
    const out = join(base, 'out.txt');
    const executable = await script(
      'record',
      `#!/bin/sh\nprintf '%s\\n' "$@" > "${out}.tmp"\necho DONE >> "${out}.tmp"\nmv "${out}.tmp" "${out}"\n`,
    );
    const odd = join(base, 'a b; touch pwned $(id) `x`.txt');
    await writeFile(odd, 'x');
    const launcher = new ExternalEditorLauncher({
      catalog: catalog([{ id: 'rec', name: 'Rec', executable, args: ['--goto', '{file}:{line}'] }]),
    });
    const result = await launcher.launch({ editorId: 'rec', file: file(odd), line: 3 });
    expect(result.pid).toBeGreaterThan(0);
    expect(await waitForFile(out)).toBe(`--goto\n${odd}:3\nDONE\n`);
    await expect(readFile(join(base, 'pwned'))).rejects.toThrow();
  });

  it('finds a bare command name on PATH', async () => {
    await mkdir(join(base, 'bin'));
    await script('bin/myed');
    const spawner = recordingSpawner();
    const launcher = new ExternalEditorLauncher({
      catalog: catalog([{ id: 'e', name: 'E', executable: 'myed', args: ['{file}'] }]),
      spawner,
      pathEnv: `/nonexistent:${join(base, 'bin')}`,
    });
    await launcher.launch({ editorId: 'e', file: file('/p/a') });
    expect(spawner.calls[0]?.executable).toBe(join(base, 'bin', 'myed'));
  });

  it('reports an editor that is not configured, without launching anything', async () => {
    const spawner = recordingSpawner();
    const launcher = new ExternalEditorLauncher({ catalog: catalog([]), spawner });
    const error = await launcher
      .launch({ editorId: 'nope', file: file('/p/a') })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EditorUnavailableError);
    expect(error).toMatchObject({
      code: 'EDITOR_UNAVAILABLE',
      editorId: 'nope',
      reason: 'not_configured',
    });
    expect(spawner.calls).toEqual([]);
  });

  it('reports a missing, non-executable, disabled or malformed editor and never falls back to another', async () => {
    const good = await script('good');
    const noexec = await script('noexec', '#!/bin/sh\n', 0o644);
    const spawner = recordingSpawner();
    const launcher = new ExternalEditorLauncher({
      catalog: catalog([
        { id: 'good', name: 'Good', executable: good, args: ['{file}'] },
        { id: 'missing', name: 'Missing', executable: join(base, 'absent'), args: ['{file}'] },
        { id: 'bare', name: 'Bare', executable: 'definitely-not-installed-xyz', args: ['{file}'] },
        { id: 'noexec', name: 'Noexec', executable: noexec, args: ['{file}'] },
        { id: 'off', name: 'Off', executable: good, args: ['{file}'], enabled: false },
        { id: 'nofile', name: 'NoFile', executable: good, args: ['--wait'] },
        { id: 'rel', name: 'Rel', executable: './local/ed', args: ['{file}'] },
        { id: 'dir', name: 'Dir', executable: base, args: ['{file}'] },
      ]),
      spawner,
    });
    const reasons: Record<string, string> = {
      missing: 'executable_not_found',
      bare: 'executable_not_found',
      noexec: 'executable_not_runnable',
      off: 'disabled',
      nofile: 'invalid_definition',
      rel: 'invalid_definition',
      dir: 'executable_not_found',
    };
    for (const [id, reason] of Object.entries(reasons)) {
      const error = await launcher
        .launch({ editorId: id, file: file('/p/a') })
        .catch((e: unknown) => e);
      expect(error, id).toBeInstanceOf(EditorUnavailableError);
      expect((error as EditorUnavailableError).reason, id).toBe(reason);
    }
    expect(spawner.calls).toEqual([]);

    const listed = await launcher.list();
    expect(listed.find((editor) => editor.id === 'good')).toMatchObject({
      available: true,
      unavailableReason: null,
    });
    expect(listed.find((editor) => editor.id === 'missing')).toMatchObject({ available: false });
    expect(listed.find((editor) => editor.id === 'missing')?.unavailableReason).toContain(
      'Missing',
    );
  });

  it('turns a failing spawn into EditorUnavailableError', async () => {
    const executable = await script('boom');
    const launcher = new ExternalEditorLauncher({
      catalog: catalog([{ id: 'boom', name: 'Boom', executable, args: ['{file}'] }]),
      spawner: { spawn: () => Promise.reject(new Error('EACCES')) },
    });
    await expect(launcher.launch({ editorId: 'boom', file: file('/p/a') })).rejects.toMatchObject({
      reason: 'spawn_failed',
    });
  });

  it('cannot be made to pass extra arguments or options through the request', async () => {
    const executable = await script('ed');
    const spawner = recordingSpawner();
    const launcher = new ExternalEditorLauncher({
      catalog: catalog([{ id: 'e', name: 'E', executable, args: ['{file}'] }]),
      spawner,
    });
    // A request carries only editorId, a guarded file and a line: extra fields are ignored.
    const sneaky = { editorId: 'e', file: file('/p/a'), args: ['--exec=evil'], extra: '--x' };
    await launcher.launch(sneaky);
    expect(spawner.calls[0]?.args).toEqual(['/p/a']);

    for (const line of [0, -1, 1.5, Number.NaN, 10_000_001]) {
      await expect(
        launcher.launch({ editorId: 'e', file: file('/p/a'), line }),
      ).rejects.toBeInstanceOf(FileGuardError);
    }
    await expect(
      launcher.launch({
        editorId: 'e',
        file: file('/p/a'),
        line: '1; rm -rf' as unknown as number,
      }),
    ).rejects.toBeInstanceOf(FileGuardError);
    expect(spawner.calls).toHaveLength(1);
  });

  it('blocks a value that would become an option unless the template itself provides the dash', async () => {
    const executable = await script('ed');
    const spawner = recordingSpawner();
    const launcher = new ExternalEditorLauncher({
      catalog: catalog([
        { id: 'plain', name: 'Plain', executable, args: ['{file}'] },
        { id: 'flag', name: 'Flag', executable, args: ['--reuse-window', '{file}'] },
      ]),
      spawner,
    });
    await expect(
      launcher.launch({ editorId: 'plain', file: file('-evil.txt') }),
    ).rejects.toBeInstanceOf(FileGuardError);
    await expect(
      launcher.launch({ editorId: 'flag', file: file('-evil.txt') }),
    ).rejects.toBeInstanceOf(FileGuardError);
    await expect(
      launcher.launch({ editorId: 'plain', file: file('/p/a\nb') }),
    ).rejects.toBeInstanceOf(FileGuardError);
    await launcher.launch({ editorId: 'flag', file: file('/p/a') });
    expect(spawner.calls).toEqual([{ executable, args: ['--reuse-window', '/p/a'] }]);
  });
});
