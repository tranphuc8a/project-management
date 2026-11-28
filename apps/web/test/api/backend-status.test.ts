import { describe, expect, it } from 'vitest';
import { realtimeIndicatorState } from '../../src/api/useBackendStatus';
import { listSizeLabels, LIST_SIZES } from '../../src/design-system/ListView/list-model';

describe('status bar mapping', () => {
  it('turns the realtime socket status into the indicator vocabulary', () => {
    expect(realtimeIndicatorState('connected')).toBe('connected');
    expect(realtimeIndicatorState('connecting')).toBe('reconnecting');
    expect(realtimeIndicatorState('reconnecting')).toBe('reconnecting');
    expect(realtimeIndicatorState('idle')).toBe('offline');
  });
});

describe('density labels', () => {
  it('are Vietnamese and distinct for every size', () => {
    const labels = LIST_SIZES.map((size) => listSizeLabels[size]);
    expect(labels).toEqual(['Nhỏ', 'Vừa', 'Lớn', 'Rất lớn']);
    expect(new Set(labels).size).toBe(4);
  });
});
