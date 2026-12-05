// Keyboard commands of the edit mode (docs/design/15-workspace-dag.md §5.5/§5.6). Pure: the key
// event goes in, a command comes out, so every shortcut is covered by a unit test.

export type KeyLike = {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
};

export type StageContext = {
  /** A keyboard connection is in progress (the source node is chosen). */
  connecting: boolean;
  /** An edge is selected (Escape clears it, Delete removes it). */
  edgeSelected: boolean;
};

export type StageCommand =
  | { kind: 'move'; dx: number; dy: number }
  | { kind: 'delete' }
  | { kind: 'connect' }
  | { kind: 'confirmConnect' }
  | { kind: 'cancel' }
  | { kind: 'add' }
  | { kind: 'arrange' }
  | { kind: 'inspect' }
  /** Keys of the Run mode (retry, action menu) that do nothing while editing. */
  | { kind: 'ignore' };

export type RootCommand = 'undo' | 'redo' | 'save';

/** Grid the nodes snap to; the arrow keys move by one cell, with Shift by four. */
export const MOVE_STEP = 16;
export const MOVE_STEP_BIG = 64;

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Keys of the canvas itself (the focused node is what they act on). Null = not an edit key. */
export function stageCommand(event: KeyLike, context: StageContext): StageCommand | null {
  const arrow = ARROWS[event.key];
  if (event.altKey && arrow && !event.ctrlKey && !event.metaKey) {
    const step = event.shiftKey ? MOVE_STEP_BIG : MOVE_STEP;
    return { kind: 'move', dx: arrow[0] * step, dy: arrow[1] * step };
  }
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  switch (event.key) {
    case 'r':
    case 'R':
    case '.':
    case 'ContextMenu':
      return { kind: 'ignore' };
    case 'Delete':
    case 'Backspace':
      return { kind: 'delete' };
    case 'c':
    case 'C':
      return context.connecting ? { kind: 'cancel' } : { kind: 'connect' };
    case 'Enter':
    case ' ':
      return context.connecting ? { kind: 'confirmConnect' } : { kind: 'inspect' };
    case 'Escape':
      return context.connecting || context.edgeSelected ? { kind: 'cancel' } : null;
    case 'n':
    case 'N':
      return { kind: 'add' };
    case 'l':
    case 'L':
      return { kind: 'arrange' };
    default:
      return null;
  }
}

/** Shortcuts that work anywhere in the editor except inside a text field. */
export function rootCommand(event: KeyLike): RootCommand | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';
  if (key === 's' && !event.shiftKey) return 'save';
  return null;
}

/** Whether a key event comes from a field where Ctrl+Z means "undo the typing". */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}
