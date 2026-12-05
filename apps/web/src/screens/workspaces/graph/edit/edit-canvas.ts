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
};
