import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRAPH_TAB,
  initialGraphTab,
} from '../../../src/screens/workspaces/graph/use-graph-tab';

describe('initialGraphTab', () => {
  it('prefers the URL, then the remembered choice, then the default', () => {
    expect(initialGraphTab('?tab=canvas', 'list')).toBe('canvas');
    expect(initialGraphTab('?x=1', 'canvas')).toBe('canvas');
    expect(initialGraphTab('', null)).toBe(DEFAULT_GRAPH_TAB);
  });

  it('ignores values it does not know', () => {
    expect(initialGraphTab('?tab=evil', 'nope')).toBe(DEFAULT_GRAPH_TAB);
    expect(initialGraphTab('?tab=evil', 'canvas')).toBe('canvas');
  });
});
