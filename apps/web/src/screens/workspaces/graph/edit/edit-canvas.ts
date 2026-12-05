import type { KeyboardEvent } from 'react';
import type { CanvasPositionDto } from '@dwp/contracts';

/**
 * What the canvas needs to edit: the editor (`use-graph-editor`) owns the draft, the canvas only
 * reports gestures. `source` is the member depended upon, `target` the one that depends on it
 * (the direction of the arrow on the canvas).
 */
export type EditCanvasApi = {
  /** Member a keyboard connection starts from (drawn as the source of the new edge). */
  connectingFrom: string | null;
  /** Id of the selected edge (`edgeId(source, target)`), drawn emphasised. */
  selectedEdgeId: string | null;
  /** Instant check while dragging: false for a self edge, a duplicate or a cycle. */
  canConnect: (source: string, target: string) => boolean;
  connect: (source: string, target: string) => void;
  /** A drag ended on a node that cannot take the edge: say why. */
  refuse: (source: string, target: string) => void;
  move: (moves: readonly { id: string; position: CanvasPositionDto }[]) => void;
  selectEdge: (edgeId: string | null) => void;
  /** Edit keys of the focused node; true when the key was used. */
  onStageKey: (event: KeyboardEvent<HTMLElement>) => boolean;
  /** Sentence for a screen reader describing a node while editing. */
  nodeLabel: (nodeId: string) => string;
  /** A palette chip was dropped at `position` (canvas coordinates, already snapped). */
  drop: (item: PaletteItem, position: CanvasPositionDto) => void;
  /** The run menu / `R` were used while editing: say they belong to the Run mode. */
  explainRunActions: () => void;
};

/** What the palette hands to the canvas when dragged: a project and, optionally, one of its actions. */
export type PaletteItem = { projectId: string; actionId: string | null; defaultName: string };

export const PALETTE_MIME = 'application/x-dwp-dag-member';

export function writePaletteItem(transfer: DataTransfer, item: PaletteItem): void {
  transfer.setData(PALETTE_MIME, JSON.stringify(item));
  transfer.effectAllowed = 'copy';
}

export function hasPaletteItem(transfer: DataTransfer | null): boolean {
  return transfer !== null && Array.from(transfer.types ?? []).includes(PALETTE_MIME);
}

/** Reads a dropped chip; anything that is not a well-formed palette item gives null. */
export function readPaletteItem(transfer: DataTransfer | null): PaletteItem | null {
  if (!transfer) return null;
  try {
    const value: unknown = JSON.parse(transfer.getData(PALETTE_MIME));
    if (typeof value !== 'object' || value === null) return null;
    const { projectId, actionId, defaultName } = value as Record<string, unknown>;
    if (typeof projectId !== 'string' || projectId === '') return null;
    if (actionId !== null && typeof actionId !== 'string') return null;
    return {
      projectId,
      actionId: actionId ?? null,
      defaultName: typeof defaultName === 'string' && defaultName !== '' ? defaultName : projectId,
    };
  } catch {
    return null;
  }
}
