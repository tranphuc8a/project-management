import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/database';
import { MetricsRepository } from '../../src/repositories/metrics';

describe('MetricsRepository', () => {
  let database: ReturnType<typeof openDatabase>;
  let repository: MetricsRepository;

  beforeEach(() => {
    database = openDatabase(':memory:');
    repository = new MetricsRepository(database);
  });
  afterEach(() => database.close());

  const fill = (kind: string, count: number, step = 1000) =>
    repository.insertMany(
      Array.from({ length: count }, (_, index) => ({ ts: index * step, kind, value: index })),
    );

  it('stores samples, ignores non-finite values and reports the latest', () => {
    expect(
      repository.insertMany([
        { ts: 1, kind: 'cpu', value: 10, labels: { host: 'a' } },
        { ts: 2, kind: 'cpu', value: Number.NaN },
        { ts: 3, kind: 'cpu', value: 30 },
        { ts: 2, kind: 'mem', value: 50 },
      ]),
    ).toBe(3);
    expect(repository.latest('cpu')).toEqual({ ts: 3, value: 30 });
    expect(repository.latest('nothing')).toBeNull();
    expect(repository.kinds()).toEqual(['cpu', 'mem']);
    expect(repository.count()).toBe(3);
    expect(repository.count('cpu')).toBe(2);
  });

  it('returns raw points within the range when they fit', () => {
    fill('cpu', 10);
    const series = repository.series({ kind: 'cpu', from: 2000, to: 5000 });
    expect(series).toEqual({
      kind: 'cpu',
      points: [
        { ts: 2000, value: 2 },
        { ts: 3000, value: 3 },
        { ts: 4000, value: 4 },
        { ts: 5000, value: 5 },
      ],
      downsampled: false,
      samples: 4,
    });
    expect(repository.series({ kind: 'cpu', from: 99_999 })).toEqual({
      kind: 'cpu',
      points: [],
      downsampled: false,
      samples: 0,
    });
  });

  it('averages dense data into at most maxPoints buckets', () => {
    fill('cpu', 1000);
    const series = repository.series({ kind: 'cpu', maxPoints: 50 });
    expect(series.downsampled).toBe(true);
    expect(series.samples).toBe(1000);
    expect(series.points.length).toBeLessThanOrEqual(50);
    expect(series.points.length).toBeGreaterThan(25);
    for (let index = 1; index < series.points.length; index += 1) {
      expect(series.points[index]!.ts).toBeGreaterThan(series.points[index - 1]!.ts);
    }
    // averaging keeps the shape: a rising series stays rising
    expect(series.points.at(-1)!.value).toBeGreaterThan(series.points[0]!.value);
    expect(Math.max(...series.points.map((point) => point.value))).toBeLessThanOrEqual(999);
  });

  it('prunes by age and by row count', () => {
    fill('cpu', 10);
    fill('mem', 10);
    expect(repository.prune({ before: 3000 })).toBe(6);
    expect(repository.count()).toBe(14);
    expect(repository.prune({ keepLatest: 5 })).toBe(9);
    expect(repository.count()).toBe(5);
    expect(repository.latest('cpu')?.ts).toBe(9000);
  });
});
