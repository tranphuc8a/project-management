import { describe, expect, it } from 'vitest';
import {
  PALETTE_MIME,
  hasPaletteItem,
  readPaletteItem,
  writePaletteItem,
} from '../../../../src/screens/workspaces/graph/edit/edit-canvas';

/** Just enough of `DataTransfer` for the palette helpers. */
function transfer(initial: Record<string, string> = {}): DataTransfer {
  const data = new Map(Object.entries(initial));
  return {
    get types() {
      return [...data.keys()];
    },
    setData: (type: string, value: string) => void data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
    effectAllowed: 'uninitialized',
  } as unknown as DataTransfer;
}

describe('palette drag and drop payload', () => {
  it('round-trips a project and an action', () => {
    const t = transfer();
    writePaletteItem(t, { projectId: 'p1', actionId: 'a1', defaultName: 'api · run' });
    expect(hasPaletteItem(t)).toBe(true);
    expect(readPaletteItem(t)).toEqual({
      projectId: 'p1',
      actionId: 'a1',
      defaultName: 'api · run',
    });
    expect(t.effectAllowed).toBe('copy');
  });

  it('accepts a project without an action', () => {
    const t = transfer();
    writePaletteItem(t, { projectId: 'p1', actionId: null, defaultName: 'api' });
    expect(readPaletteItem(t)?.actionId).toBeNull();
  });

  it('ignores drags that do not carry a palette chip', () => {
    expect(hasPaletteItem(transfer({ 'text/plain': 'hello' }))).toBe(false);
    expect(hasPaletteItem(null)).toBe(false);
    expect(readPaletteItem(null)).toBeNull();
  });

  it('refuses malformed payloads instead of adding a broken node', () => {
    for (const bad of ['', 'not json', '[]', '{}', '{"projectId":""}', '{"projectId":3}']) {
      expect(readPaletteItem(transfer({ [PALETTE_MIME]: bad })), bad).toBeNull();
    }
    expect(
      readPaletteItem(transfer({ [PALETTE_MIME]: '{"projectId":"p","actionId":7}' })),
    ).toBeNull();
  });

  it('falls back to the project id for a missing name', () => {
    const t = transfer({ [PALETTE_MIME]: '{"projectId":"p9","actionId":null}' });
    expect(readPaletteItem(t)?.defaultName).toBe('p9');
  });
});
