import { describe, expect, it } from 'vitest';
import { loadServerConfig } from '../../src/config';

describe('metrics interval configuration', () => {
  const load = (value?: string) =>
    loadServerConfig(value === undefined ? {} : { DWP_METRICS_INTERVAL_MS: value })
      .metricsIntervalMs;

  it('defaults to 30 seconds, accepts 0 (off) and values from one second', () => {
    expect(load()).toBe(30_000);
    expect(load('')).toBe(30_000);
    expect(load('0')).toBe(0);
    expect(load('1000')).toBe(1000);
    expect(load(' 60000 ')).toBe(60_000);
  });

  it('rejects intervals that are too short, fractional or not numbers', () => {
    for (const value of ['999', '-1', '1.5', 'fast', '86400001']) {
      expect(() => load(value), value).toThrow('DWP_METRICS_INTERVAL_MS');
    }
  });
});
