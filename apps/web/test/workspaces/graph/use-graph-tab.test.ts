import { describe, expect, it } from 'vitest';
import {
  CANVAS_DEFAULT_MIN_WIDTH,
  DEFAULT_GRAPH_TAB,
  NARROW_GRAPH_TAB,
  initialGraphTab,
  readRunNodeParams,
} from '../../../src/screens/workspaces/graph/use-graph-tab';

describe('initialGraphTab', () => {
  it('prefers the URL, then the remembered choice, then the default', () => {
    expect(initialGraphTab('?tab=canvas', 'list')).toBe('canvas');
    expect(initialGraphTab('?tab=list', 'canvas')).toBe('list');
    expect(initialGraphTab('?x=1', 'canvas')).toBe('canvas');
    expect(initialGraphTab('', null)).toBe(DEFAULT_GRAPH_TAB);
  });

  it('knows the timeline and compare tabs (FB-D7b-1)', () => {
    expect(initialGraphTab('?tab=timeline', null)).toBe('timeline');
    expect(initialGraphTab('', 'compare', 390)).toBe('compare');
  });

  it('ignores values it does not know', () => {
    expect(initialGraphTab('?tab=evil', 'nope')).toBe(DEFAULT_GRAPH_TAB);
    expect(initialGraphTab('?tab=evil', 'canvas')).toBe('canvas');
  });

  it('opens the canvas from 768 px up and the list below', () => {
    expect(DEFAULT_GRAPH_TAB).toBe('canvas');
    expect(NARROW_GRAPH_TAB).toBe('list');
    expect(initialGraphTab('', null, CANVAS_DEFAULT_MIN_WIDTH)).toBe('canvas');
    expect(initialGraphTab('', null, 1280)).toBe('canvas');
    expect(initialGraphTab('', null, CANVAS_DEFAULT_MIN_WIDTH - 1)).toBe('list');
    expect(initialGraphTab('', null, 390)).toBe('list');
  });

  it('lets the URL and the remembered choice win over the width', () => {
    expect(initialGraphTab('?tab=canvas', null, 390)).toBe('canvas');
    expect(initialGraphTab('', 'canvas', 390)).toBe('canvas');
    expect(initialGraphTab('', 'list', 1600)).toBe('list');
  });
});

describe('readRunNodeParams', () => {
  it('reads the run and node a notification link points at', () => {
    expect(readRunNodeParams('?tab=canvas&run=run-1&node=m-2')).toEqual({
      runId: 'run-1',
      nodeId: 'm-2',
    });
  });

  it('gives null for what is absent or empty', () => {
    expect(readRunNodeParams('?tab=canvas')).toEqual({ runId: null, nodeId: null });
    expect(readRunNodeParams('?run=&node=')).toEqual({ runId: null, nodeId: null });
    expect(readRunNodeParams('')).toEqual({ runId: null, nodeId: null });
  });
});
