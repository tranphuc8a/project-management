import type { DatabaseSync } from 'node:sqlite';

export interface MetricSampleInput {
  ts: number;
  kind: string;
  value: number;
  labels?: Record<string, string>;
}

export interface MetricPoint {
  ts: number;
  value: number;
}

export interface MetricSeriesQuery {
  kind: string;
  from?: number;
  to?: number;
  /** Upper bound on returned points; denser data is averaged into equal time buckets. Default 120. */
  maxPoints?: number;
}

export interface MetricSeries {
  kind: string;
  points: MetricPoint[];
  /** True when the points are bucket averages because the range held more than `maxPoints`. */
  downsampled: boolean;
  /** Number of stored samples in the range, before downsampling. */
  samples: number;
}

export interface MetricsRetention {
  /** Delete samples older than this timestamp. */
  before?: number;
  /** Keep at most this many newest samples overall. */
  keepLatest?: number;
}

export const METRICS_DEFAULT_MAX_POINTS = 120;
export const METRICS_MAX_POINTS_LIMIT = 2000;

function number(row: unknown, key: string): number {
  if (typeof row !== 'object' || row === null) throw new TypeError('Invalid metric row.');
  const value = (row as Record<string, unknown>)[key];
  if (typeof value !== 'number') throw new TypeError(`Metric row: ${key} must be a number.`);
  return value;
}

/** Timestamped numeric samples with bounded retention. Nothing is stored for unreadable metrics. */
export class MetricsRepository {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  insertMany(samples: readonly MetricSampleInput[]): number {
    const valid = samples.filter((sample) => Number.isFinite(sample.value));
    if (valid.length === 0) return 0;
    const statement = this.database.prepare(
      'INSERT INTO metrics_samples (ts, kind, value, labels_json) VALUES (?, ?, ?, ?)',
    );
    this.database.exec('BEGIN');
    try {
      for (const sample of valid) {
        statement.run(sample.ts, sample.kind, sample.value, JSON.stringify(sample.labels ?? {}));
      }
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
    return valid.length;
  }

  latest(kind: string): MetricPoint | null {
    const row = this.database
      .prepare(
        'SELECT ts, value FROM metrics_samples WHERE kind = ? ORDER BY ts DESC, id DESC LIMIT 1',
      )
      .get(kind);
    return row === undefined ? null : { ts: number(row, 'ts'), value: number(row, 'value') };
  }

  kinds(): string[] {
    return this.database
      .prepare('SELECT DISTINCT kind FROM metrics_samples ORDER BY kind')
      .all()
      .map((row) => String((row as Record<string, unknown>).kind));
  }

  count(kind?: string): number {
    const row =
      kind === undefined
        ? this.database.prepare('SELECT COUNT(*) AS total FROM metrics_samples').get()
        : this.database
            .prepare('SELECT COUNT(*) AS total FROM metrics_samples WHERE kind = ?')
            .get(kind);
    return number(row, 'total');
  }

  series(query: MetricSeriesQuery): MetricSeries {
    const maxPoints = Math.min(
      Math.max(Math.trunc(query.maxPoints ?? METRICS_DEFAULT_MAX_POINTS), 1),
      METRICS_MAX_POINTS_LIMIT,
    );
    const from = query.from ?? 0;
    const to = query.to ?? Number.MAX_SAFE_INTEGER;
    const bounds = this.database
      .prepare(
        `SELECT COUNT(*) AS total, MIN(ts) AS first, MAX(ts) AS last FROM metrics_samples
         WHERE kind = ? AND ts >= ? AND ts <= ?`,
      )
      .get(query.kind, from, to);
    const total = number(bounds, 'total');
    if (total === 0) return { kind: query.kind, points: [], downsampled: false, samples: 0 };

    if (total <= maxPoints) {
      const points = this.database
        .prepare(
          `SELECT ts, value FROM metrics_samples WHERE kind = ? AND ts >= ? AND ts <= ?
           ORDER BY ts, id`,
        )
        .all(query.kind, from, to)
        .map((row) => ({ ts: number(row, 'ts'), value: number(row, 'value') }));
      return { kind: query.kind, points, downsampled: false, samples: total };
    }

    const first = number(bounds, 'first');
    const last = number(bounds, 'last');
    const width = Math.max(Math.ceil((last - first + 1) / maxPoints), 1);
    const points = this.database
      .prepare(
        `SELECT CAST(AVG(ts) AS INTEGER) AS ts, AVG(value) AS value FROM metrics_samples
         WHERE kind = ? AND ts >= ? AND ts <= ?
         GROUP BY CAST((ts - ?) / ? AS INTEGER) ORDER BY ts`,
      )
      .all(query.kind, from, to, first, width)
      .map((row) => ({ ts: number(row, 'ts'), value: number(row, 'value') }));
    return { kind: query.kind, points, downsampled: true, samples: total };
  }

  /** Deletes samples past the retention limits; returns how many were removed. */
  prune(retention: MetricsRetention): number {
    let removed = 0;
    if (retention.before !== undefined) {
      removed += Number(
        this.database.prepare('DELETE FROM metrics_samples WHERE ts < ?').run(retention.before)
          .changes,
      );
    }
    if (retention.keepLatest !== undefined) {
      const keep = Math.max(Math.trunc(retention.keepLatest), 0);
      removed += Number(
        this.database
          .prepare(
            `DELETE FROM metrics_samples WHERE id IN (
               SELECT id FROM metrics_samples ORDER BY ts DESC, id DESC LIMIT -1 OFFSET ?
             )`,
          )
          .run(keep).changes,
      );
    }
    return removed;
  }
}
