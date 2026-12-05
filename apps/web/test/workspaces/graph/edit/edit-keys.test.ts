import { describe, expect, it } from 'vitest';
import {
  MOVE_STEP,
  MOVE_STEP_BIG,
  isEditableTarget,
  rootCommand,
  stageCommand,
  type KeyLike,
  type StageContext,
} from '../../../../src/screens/workspaces/graph/edit/edit-keys';

const key = (name: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key: name,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...mods,
});
const idle: StageContext = { connecting: false, edgeSelected: false };

describe('stageCommand', () => {
  it('moves a node with Alt+arrows, by a bigger step with Shift', () => {
    expect(stageCommand(key('ArrowRight', { altKey: true }), idle)).toEqual({
      kind: 'move',
      dx: MOVE_STEP,
      dy: 0,
    });
    expect(stageCommand(key('ArrowUp', { altKey: true, shiftKey: true }), idle)).toEqual({
      kind: 'move',
      dx: 0,
      dy: -MOVE_STEP_BIG,
    });
    // plain arrows belong to the navigation of the canvas
    expect(stageCommand(key('ArrowRight'), idle)).toBeNull();
  });

  it('maps delete, add, arrange and inspect', () => {
    expect(stageCommand(key('Delete'), idle)).toEqual({ kind: 'delete' });
    expect(stageCommand(key('Backspace'), idle)).toEqual({ kind: 'delete' });
    expect(stageCommand(key('n'), idle)).toEqual({ kind: 'add' });
    expect(stageCommand(key('L'), idle)).toEqual({ kind: 'arrange' });
    expect(stageCommand(key('Enter'), idle)).toEqual({ kind: 'inspect' });
  });

  it('C starts a connection; while connecting C cancels, Enter confirms, Escape cancels', () => {
    expect(stageCommand(key('c'), idle)).toEqual({ kind: 'connect' });
    const connecting = { ...idle, connecting: true };
    expect(stageCommand(key('C'), connecting)).toEqual({ kind: 'cancel' });
    expect(stageCommand(key('Enter'), connecting)).toEqual({ kind: 'confirmConnect' });
    expect(stageCommand(key(' '), connecting)).toEqual({ kind: 'confirmConnect' });
    expect(stageCommand(key('Escape'), connecting)).toEqual({ kind: 'cancel' });
  });

  it('Escape only acts when there is something to cancel', () => {
    expect(stageCommand(key('Escape'), idle)).toBeNull();
    expect(stageCommand(key('Escape'), { ...idle, edgeSelected: true })).toEqual({
      kind: 'cancel',
    });
  });

  it('leaves Ctrl and Meta combinations to the root shortcuts', () => {
    expect(stageCommand(key('c', { ctrlKey: true }), idle)).toBeNull();
    expect(stageCommand(key('Delete', { metaKey: true }), idle)).toBeNull();
  });

  it('swallows the Run mode keys', () => {
    expect(stageCommand(key('r'), idle)).toEqual({ kind: 'ignore' });
    expect(stageCommand(key('ContextMenu'), idle)).toEqual({ kind: 'ignore' });
  });
});

describe('rootCommand', () => {
  it('undo, redo (both spellings) and save, with Ctrl or Meta', () => {
    expect(rootCommand(key('z', { ctrlKey: true }))).toBe('undo');
    expect(rootCommand(key('Z', { ctrlKey: true, shiftKey: true }))).toBe('redo');
    expect(rootCommand(key('y', { metaKey: true }))).toBe('redo');
    expect(rootCommand(key('s', { ctrlKey: true }))).toBe('save');
    expect(rootCommand(key('s', { ctrlKey: true, altKey: true }))).toBeNull();
    expect(rootCommand(key('z'))).toBeNull();
  });

  it('does not take the keys of a text field', () => {
    const input = document.createElement('input');
    const div = document.createElement('div');
    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(document.createElement('textarea'))).toBe(true);
    expect(isEditableTarget(div)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});
