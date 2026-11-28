import { describe, expect, it } from 'vitest';
import { parsePaneVisibility } from '../../src/screens/repositories/panes/pane-prefs';

describe('parsePaneVisibility', () => {
  it('reads booleans and drops everything else', () => {
    expect(
      parsePaneVisibility('{"changes.files":false,"history.lanes":true,"x":1,"y":"no"}'),
    ).toEqual({
      'changes.files': false,
      'history.lanes': true,
    });
  });

  it('survives garbage', () => {
    expect(parsePaneVisibility(null)).toEqual({});
    expect(parsePaneVisibility('{nope')).toEqual({});
    expect(parsePaneVisibility('[1,2]')).toEqual({});
    expect(parsePaneVisibility('"text"')).toEqual({});
  });
});
