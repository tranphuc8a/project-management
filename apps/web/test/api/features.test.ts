import { describe, expect, it } from 'vitest';
import { parseFeatures } from '../../src/api/features';

describe('parseFeatures', () => {
  it('reads the announced capabilities from the health payload', () => {
    const features = parseFeatures({
      data: { status: 'ok', features: ['projects.duplicate', 'repos.clone'] },
    });
    expect(features.has('projects.duplicate')).toBe(true);
    expect(features.has('repos.clone')).toBe(true);
  });

  it('treats a server that announces nothing as supporting nothing', () => {
    expect(parseFeatures({ data: { status: 'ok' } }).size).toBe(0);
    expect(parseFeatures(null).size).toBe(0);
    expect(parseFeatures({ data: { features: 'repos.clone' } }).size).toBe(0);
  });

  it('ignores entries that are not strings', () => {
    expect([...parseFeatures({ data: { features: ['a', 1, null, 'b'] } })]).toEqual(['a', 'b']);
  });
});
