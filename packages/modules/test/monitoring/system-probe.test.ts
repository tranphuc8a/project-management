import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSystemProbe } from '../../src/monitoring/system-probe';

describe('system probe', () => {
  let proc: string;

  beforeEach(async () => {
    proc = await mkdtemp(join(tmpdir(), 'dwp-proc-'));
  });
  afterEach(() => rm(proc, { recursive: true, force: true }));

  /** Atomic replace, so the probe never reads a half-written file. */
  const put = async (name: string, content: string) => {
    await writeFile(join(proc, `${name}.tmp`), content);
    await rename(join(proc, `${name}.tmp`), join(proc, name));
  };

  const stat = (user: number, idle: number) =>
    `cpu  ${user} 0 0 ${idle} 0 0 0 0 0 0\ncpu0 ${user} 0 0 ${idle} 0 0 0 0 0 0\n`;

  it('computes CPU use from two /proc/stat snapshots', async () => {
    await put('stat', stat(100, 900));
    const probe = createSystemProbe({ platform: 'linux', procRoot: proc, warmupMs: 20 });
    const first = probe.cpuPercent();
    // the first call reads once, waits for the warm-up and reads again
    await new Promise((resolve) => setTimeout(resolve, 5));
    await put('stat', stat(150, 950)); // 50 busy of 100 ticks elapsed
    expect(await first).toEqual({ ok: true, value: 50 });

    await put('stat', stat(150, 1050)); // 0 busy of 100
    expect(await probe.cpuPercent()).toEqual({ ok: true, value: 0 });
  });

  it('reports no reading instead of a number when no CPU time elapsed or the file is malformed', async () => {
    await put('stat', stat(10, 90));
    const probe = createSystemProbe({ platform: 'linux', procRoot: proc, warmupMs: 1 });
    const idle = await probe.cpuPercent(); // two identical snapshots
    expect(idle).toMatchObject({ ok: false, reason: expect.stringContaining('No CPU time') });

    await put('stat', 'garbage');
    expect(await probe.cpuPercent()).toMatchObject({ ok: false });
  });

  it('computes memory use from MemAvailable and flags a missing field', async () => {
    const probe = createSystemProbe({ platform: 'linux', procRoot: proc });
    await put('meminfo', 'MemTotal: 1000 kB\nMemFree: 10 kB\nMemAvailable: 250 kB\n');
    expect(await probe.memoryPercent()).toEqual({ ok: true, value: 75 });
    await put('meminfo', 'MemTotal: 1000 kB\nMemFree: 10 kB\n');
    expect(await probe.memoryPercent()).toMatchObject({
      ok: false,
      reason: expect.stringContaining('MemAvailable'),
    });
  });

  it('reports unreadable /proc as unavailable, with a reason', async () => {
    const probe = createSystemProbe({ platform: 'linux', procRoot: join(proc, 'missing') });
    expect(await probe.cpuPercent()).toMatchObject({ ok: false, reason: expect.any(String) });
    expect(await probe.memoryPercent()).toMatchObject({ ok: false, reason: expect.any(String) });
  });

  it('reads the disk of a real directory as a percentage and fails for a missing one', async () => {
    const real = await createSystemProbe({ diskPath: proc }).diskPercent();
    expect(real.ok).toBe(true);
    if (real.ok) {
      expect(real.value).toBeGreaterThanOrEqual(0);
      expect(real.value).toBeLessThanOrEqual(100);
    }
    expect(await createSystemProbe({ diskPath: join(proc, 'nope') }).diskPercent()).toMatchObject({
      ok: false,
    });
  });

  it('reads this machine without inventing values', async () => {
    const probe = createSystemProbe({ warmupMs: 30 });
    for (const reading of [await probe.cpuPercent(), await probe.memoryPercent()]) {
      if (reading.ok) {
        expect(reading.value).toBeGreaterThanOrEqual(0);
        expect(reading.value).toBeLessThanOrEqual(100);
      } else {
        expect(reading.reason).not.toBe('');
      }
    }
  });
});
