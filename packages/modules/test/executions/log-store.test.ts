import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LogStore } from '../../src/executions/log-store';

describe('LogStore', () => {
  const directories: string[] = [];
  const stores: LogStore[] = [];

  async function setup(options?: { maxBytesPerFile?: number; maxFiles?: number }) {
    const dir = await mkdtemp(join(tmpdir(), 'dwp-logstore-'));
    directories.push(dir);
    const store = new LogStore(dir, options);
    stores.push(store);
    return { dir, store };
  }

  afterEach(async () => {
    await Promise.all(stores.splice(0).map((store) => store.close().catch(() => undefined)));
    await Promise.all(
      directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
    );
  });

  it('assigns increasing seq from 1 per execution and keeps stream names', async () => {
    const { store } = await setup();
    const a1 = store.append('exec-a', 'stdout', 'one');
    const a2 = store.append('exec-a', 'stderr', 'two');
    const b1 = store.append('exec-b', 'stdout', 'other');
    expect([a1.seq, a2.seq, b1.seq]).toEqual([1, 2, 1]);
    expect(a2.stream).toBe('stderr');
    expect(Number.isNaN(Date.parse(a1.at))).toBe(false);

    const result = await store.read('exec-a');
    expect(result.entries.map(({ seq, stream, text }) => ({ seq, stream, text }))).toEqual([
      { seq: 1, stream: 'stdout', text: 'one' },
      { seq: 2, stream: 'stderr', text: 'two' },
    ]);
    expect(result.truncated).toBe(false);
    expect(result.lastSeq).toBe(2);
  });

  it('writes JSONL lines with seq, at, stream and text', async () => {
    const { store, dir } = await setup();
    store.append('exec-a', 'stdout', 'hello');
    await store.flush();
    const raw = await readFile(join(dir, 'exec-a.log'), 'utf8');
    const parsed = JSON.parse(raw.trim()) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(['at', 'seq', 'stream', 'text']);
    expect(await store.readRaw('exec-a')).toBe(raw);
  });

  it('is safe under rapid consecutive appends and preserves order', async () => {
    const { store } = await setup();
    for (let index = 0; index < 500; index += 1) {
      store.append('exec-a', index % 2 ? 'stdout' : 'stderr', `line-${index}`);
    }
    const { entries } = await store.read('exec-a');
    expect(entries).toHaveLength(500);
    expect(entries.map((entry) => entry.text)).toEqual(
      Array.from({ length: 500 }, (_, index) => `line-${index}`),
    );
    expect(entries.map((entry) => entry.seq)).toEqual(
      Array.from({ length: 500 }, (_, index) => index + 1),
    );
  });

  it('filters by afterSeq, stream and limit', async () => {
    const { store } = await setup();
    for (let index = 1; index <= 10; index += 1) {
      store.append('exec-a', index % 2 ? 'stdout' : 'stderr', `m${index}`);
    }
    const after = await store.read('exec-a', { afterSeq: 7 });
    expect(after.entries.map((entry) => entry.seq)).toEqual([8, 9, 10]);
    expect(after.truncated).toBe(false);

    const onlyErr = await store.read('exec-a', { stream: 'stderr' });
    expect(onlyErr.entries.map((entry) => entry.seq)).toEqual([2, 4, 6, 8, 10]);

    const limited = await store.read('exec-a', { afterSeq: 2, limit: 3 });
    expect(limited.entries.map((entry) => entry.seq)).toEqual([3, 4, 5]);
    expect(limited.lastSeq).toBe(5);
  });

  it('returns an empty result for an unknown execution', async () => {
    const { store } = await setup();
    expect(await store.read('missing')).toEqual({ entries: [], truncated: false, lastSeq: 0 });
  });

  it('rotates files, bounds total size and reports truncated', async () => {
    const { store, dir } = await setup({ maxBytesPerFile: 400, maxFiles: 3 });
    for (let index = 1; index <= 60; index += 1) {
      store.append('exec-a', 'stdout', `payload-${String(index).padStart(3, '0')}-xxxxxxxxxx`);
    }
    await store.flush();

    const files = (await readdir(dir)).sort();
    expect(files).toEqual(['exec-a.1.log', 'exec-a.2.log', 'exec-a.log']);
    let total = 0;
    for (const file of files) {
      const { size } = await stat(join(dir, file));
      expect(size).toBeLessThanOrEqual(400);
      total += size;
    }
    expect(total).toBeLessThanOrEqual(1200);

    const result = await store.read('exec-a');
    expect(result.truncated).toBe(true);
    expect(result.entries[0]?.seq).toBeGreaterThan(1);
    expect(result.entries.at(-1)?.seq).toBe(60);
    expect(result.lastSeq).toBe(60);
    const seqs = result.entries.map((entry) => entry.seq);
    expect(seqs).toEqual(Array.from({ length: seqs.length }, (_, i) => seqs[0]! + i));

    const tail = await store.read('exec-a', { afterSeq: 58 });
    expect(tail.truncated).toBe(false);
    expect(tail.entries.map((entry) => entry.seq)).toEqual([59, 60]);
  });

  it('keeps files valid when a single chunk exceeds maxBytesPerFile', async () => {
    const { store, dir } = await setup({ maxBytesPerFile: 300, maxFiles: 2 });
    store.append('exec-a', 'stdout', 'before');
    const big = store.append('exec-a', 'stdout', 'y'.repeat(5000));
    store.append('exec-a', 'stdout', 'after');
    await store.flush();

    expect(big.text.length).toBeLessThan(300);
    for (const file of await readdir(dir)) {
      const { size } = await stat(join(dir, file));
      expect(size).toBeLessThanOrEqual(300);
      for (const line of (await readFile(join(dir, file), 'utf8')).trim().split('\n')) {
        expect(() => JSON.parse(line)).not.toThrow();
      }
    }
    const { entries } = await store.read('exec-a');
    expect(entries.at(-1)?.text).toBe('after');
    expect(entries.find((entry) => entry.seq === big.seq)?.text).toBe(big.text);
  });

  it('rejects unsafe execution ids', async () => {
    const { store, dir } = await setup();
    for (const id of ['../evil', 'a/b', '', 'a.b', '..', 'x\\y', 'a b']) {
      expect(() => store.append(id, 'stdout', 'x')).toThrow(/execution id/i);
      await expect(store.read(id)).rejects.toThrow(/execution id/i);
      await expect(store.remove(id)).rejects.toThrow(/execution id/i);
      expect(() => store.path(id)).toThrow(/execution id/i);
    }
    expect(await readdir(dir)).toEqual([]);
  });

  it('stores Vietnamese UTF-8 text intact, including when truncated at a char boundary', async () => {
    const { store } = await setup({ maxBytesPerFile: 600, maxFiles: 2 });
    const text = 'Xin chào thế giới – Tiếng Việt ✓ 🚀';
    store.append('exec-a', 'stdout', text);
    const huge = store.append('exec-a', 'stderr', 'ệ'.repeat(2000));
    const { entries } = await store.read('exec-a');
    expect(entries[0]?.text).toBe(text);
    expect(entries[1]?.text).toBe(huge.text);
    expect(huge.text).not.toContain('�');
  });

  it('continues seq after reopening an existing directory', async () => {
    const { store, dir } = await setup();
    store.append('exec-a', 'stdout', 'one');
    store.append('exec-a', 'stdout', 'two');
    await store.close();
    const reopened = new LogStore(dir);
    stores.push(reopened);
    expect(reopened.append('exec-a', 'stdout', 'three').seq).toBe(3);
    expect((await reopened.read('exec-a')).entries.map((entry) => entry.text)).toEqual([
      'one',
      'two',
      'three',
    ]);
  });

  it('removes all files of an execution and restarts seq', async () => {
    const { store, dir } = await setup({ maxBytesPerFile: 200, maxFiles: 3 });
    for (let index = 0; index < 20; index += 1) store.append('exec-a', 'stdout', `line ${index}`);
    store.append('exec-b', 'stdout', 'keep');
    await store.remove('exec-a');
    expect(await readdir(dir)).toEqual(['exec-b.log']);
    await store.remove('exec-a');
    expect(store.append('exec-a', 'stdout', 'again').seq).toBe(1);
  });

  it('refuses appends after close', async () => {
    const { store } = await setup();
    await store.close();
    expect(() => store.append('exec-a', 'stdout', 'x')).toThrow(/closed/i);
  });
});
