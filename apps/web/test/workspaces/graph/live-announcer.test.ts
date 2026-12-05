import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  POLITE_INTERVAL_MS,
  TransitionAnnouncer,
  type Announcement,
} from '../../../src/screens/workspaces/graph/live-announcer';

const names: Record<string, string> = { a: 'api', b: 'web', c: 'db' };
const t = (memberId: string, to: never, extra: object = {}) => ({
  memberId,
  from: 'pending' as const,
  to,
  tolerated: false,
  ...extra,
});

function setup() {
  vi.useFakeTimers();
  const out: Announcement[] = [];
  const announcer = new TransitionAnnouncer({
    nameOf: (id) => names[id] ?? id,
    emit: (a) => out.push(a),
  });
  return { out, announcer };
}

afterEach(() => vi.useRealTimers());

describe('TransitionAnnouncer', () => {
  it('gathers state changes into one polite message after the interval', () => {
    const { out, announcer } = setup();
    announcer.push([t('a', 'running' as never)]);
    announcer.push([t('b', 'succeeded' as never)]);
    expect(out).toEqual([]);
    vi.advanceTimersByTime(POLITE_INTERVAL_MS);
    expect(out).toHaveLength(1);
    expect(out[0]?.assertive).toBeNull();
    expect(out[0]?.polite).toContain('api');
    expect(out[0]?.polite).toContain('web');
    expect(out[0]?.polite).toContain('2');
  });

  it('keeps only the newest state of a node inside one message', () => {
    const { out, announcer } = setup();
    announcer.push([t('a', 'running' as never)]);
    announcer.push([t('a', 'succeeded' as never)]);
    vi.advanceTimersByTime(POLITE_INTERVAL_MS);
    expect(out[0]?.polite).toContain('1');
    expect(out[0]?.polite?.match(/api/g)).toHaveLength(1);
  });

  it('announces a failure at once and assertively, not twice', () => {
    const { out, announcer } = setup();
    announcer.push([t('a', 'running' as never)]);
    announcer.push([t('a', 'failed' as never)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ polite: null });
    expect(out[0]?.assertive).toContain('api');
    vi.advanceTimersByTime(POLITE_INTERVAL_MS * 2);
    expect(out).toHaveLength(1);
  });

  it('treats a tolerated failure as an ordinary change', () => {
    const { out, announcer } = setup();
    announcer.push([t('a', 'failed' as never, { tolerated: true })]);
    expect(out).toEqual([]);
    vi.advanceTimersByTime(POLITE_INTERVAL_MS);
    expect(out[0]?.polite).toContain('api');
  });

  it('lists at most five nodes and says how many more', () => {
    const { out, announcer } = setup();
    announcer.push(Array.from({ length: 8 }, (_, i) => t(`n${i}`, 'running' as never)));
    vi.advanceTimersByTime(POLITE_INTERVAL_MS);
    expect(out[0]?.polite).toContain('n4');
    expect(out[0]?.polite).not.toContain('n5');
    expect(out[0]?.polite).toContain('3');
  });

  it('announces the end of a run assertively', () => {
    const { out, announcer } = setup();
    announcer.runEnded({ runId: 'r1', status: 'completed' }, 'done');
    expect(out[0]?.assertive).toContain('done');
  });

  it('dispose cancels what was waiting', () => {
    const { out, announcer } = setup();
    announcer.push([t('a', 'running' as never)]);
    announcer.dispose();
    vi.advanceTimersByTime(POLITE_INTERVAL_MS * 3);
    expect(out).toEqual([]);
  });
});
