import { createContext, useContext } from 'react';
import type { WorkspaceMemberDto } from '@dwp/contracts';
import type { ContextInput } from './action-context';
import type { ActionFailure } from './action-errors';
import type { MenuAnchor } from './ActionMenu';
import type { ActionContext, NodeCommand, RunCommand } from './node-actions';

// The contexts of the node actions, apart from the provider (which pulls in the menu, the dialog
// and the API): the canvas chunk imports only this small file.

export type ActionError = { nodeId: string | null; failure: ActionFailure };

export type NodeActionsApi = {
  workspaceId: string;
  /** A command is on its way (the key is `command:nodeId`, or the run command). */
  pendingKey: string | null;
  /** The last failure of an action, until the next one starts or it is dismissed. */
  error: ActionError | null;
  dismissError: () => void;
  latestRunId: string | null;
  activeRunId: string | null;
  memberOf: (memberId: string) => WorkspaceMemberDto | undefined;
  labelOf: (memberId: string) => string;
  /** Inputs of `ActionContext` that come from the workspace, not from the node. */
  contextInput: (memberId: string) => ContextInput;
  /** The context of a node as the canvas store shows it now. */
  canvasContext: (memberId: string) => ActionContext;
  /** Does it: asks first when the command needs it. */
  request: (command: NodeCommand, nodeId: string, ctx: ActionContext) => void;
  requestRun: (command: RunCommand, run: { id: string }) => void;
  /** Opens the node's menu at a point. */
  openMenu: (
    nodeId: string,
    ctx: ActionContext,
    anchor: MenuAnchor,
    returnFocus: HTMLElement | null,
  ) => void;
};

export const NodeActionsContext = createContext<NodeActionsApi | null>(null);

/** The panel, the menus and the run bar read this; null outside the Workspace screen (tests). */
export function useNodeActions(): NodeActionsApi | null {
  return useContext(NodeActionsContext);
}

export type CanvasMenuOpener = (
  nodeId: string,
  anchor: MenuAnchor,
  returnFocus: HTMLElement | null,
) => void;

/** What the canvas and its cards need; one identity for the life of the provider. */
export type CanvasActions = {
  openMenu: CanvasMenuOpener;
  /** `R` on a node: retry it when it is failed or waiting to retry (no-op otherwise). */
  retry: (nodeId: string) => void;
};
export const CanvasActionsContext = createContext<CanvasActions | null>(null);
export function useCanvasActions(): CanvasActions | null {
  return useContext(CanvasActionsContext);
}
