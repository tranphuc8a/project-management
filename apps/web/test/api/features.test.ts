import { describe, expect, it } from 'vitest';
import { parseFeatures, parseWorkspaceDagFlag } from '../../src/api/features';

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

describe('parseWorkspaceDagFlag', () => {
  it('is on unless the server says it is off', () => {
    expect(parseWorkspaceDagFlag({ data: { flags: { workspaceDag: true } } })).toBe(true);
    expect(parseWorkspaceDagFlag({ data: { flags: { workspaceDag: false } } })).toBe(false);
  });

  it('keeps the canvas on for a server or a mock that sends no flags', () => {
    expect(parseWorkspaceDagFlag({ data: { status: 'ok' } })).toBe(true);
    expect(parseWorkspaceDagFlag({ data: { flags: {} } })).toBe(true);
    expect(parseWorkspaceDagFlag({ data: { flags: { workspaceDag: 'no' } } })).toBe(true);
    expect(parseWorkspaceDagFlag(null)).toBe(true);
  });
});
