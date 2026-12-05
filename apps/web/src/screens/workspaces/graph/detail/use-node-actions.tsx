import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { App as AntdApp } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import type {
  WorkspaceDependencyDto,
  WorkspaceMemberDto,
  WorkspaceRunDto,
  WorkspaceRunMemberDto,
} from '@dwp/contracts';
import {
  cancelWorkspaceRun,
  performWorkspaceNodeAction,
  retryWorkspaceRun,
  runWorkspaceMember,
  stopWorkspaceMember,
  workspaceKeys,
} from '../../../../api/workspaces';
import { openTerminalSession } from '../../../../api/terminals';
import { useT } from '../../../../i18n';
import { navigateTo } from '../../../../shell/navigation';
import { executionPath } from '../../../executions/ExecutionRow';
import { isRunActive, upsertRun } from '../../workspace-model';
import { applyNodesToRuns } from '../realtime-adapter';
import type { RunNodeStore } from '../run-store';
import { ActionMenu, type MenuAnchor } from './ActionMenu';
import {
  ConfirmActionDialog,
  type ConfirmRequest,
  type ConfirmResult,
} from './ConfirmActionDialog';
import { contextFromView, type ContextInput } from './action-context';
import { describeNodeActionError } from './action-errors';
import { doneText } from './command-text';
import {
  CanvasActionsContext,
  NodeActionsContext,
  type ActionError,
  type CanvasActions,
  type CanvasMenuOpener,
  type NodeActionsApi,
} from './node-actions-context';
import {
  affectedNodes,
  cancelRunRequest,
  needsConfirm,
  nodeActionRequest,
  nodeCommands,
  retryRunRequest,
  runMemberRequest,
  stopMemberRequest,
  type ActionContext,
  type NodeCommand,
  type RunCommand,
} from './node-actions';

const TERMINAL_COLS = 120;
const TERMINAL_ROWS = 30;

type Pending = {
  request: ConfirmRequest;
  ctx: ActionContext | null;
  runId: string | null;
};

type Props = {
  workspaceId: string;
  store: RunNodeStore;
  members: readonly WorkspaceMemberDto[];
  dependencies: readonly WorkspaceDependencyDto[];
  runs: readonly WorkspaceRunDto[];
  labelOf: (memberId: string) => string;
  /** A command made a new run: show it (the screen caches it and selects it). */
  onRunStarted?: (run: WorkspaceRunDto) => void;
  children: ReactNode;
};

export function NodeActionsProvider({
  workspaceId,
  store,
  members,
  dependencies,
  runs,
  labelOf,
  onRunStarted,
  children,
}: Props) {
  const { t } = useT();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const [menu, setMenu] = useState<{
    nodeId: string;
    items: ReturnType<typeof nodeCommands>;
    ctx: ActionContext;
    anchor: MenuAnchor;
    returnFocus: HTMLElement | null;
  } | null>(null);
  const [confirm, setConfirm] = useState<Pending | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<ActionError | null>(null);
  const [polite, setPolite] = useState('');
  const [assertive, setAssertive] = useState('');

  const latestRunId = useMemo(
    () => [...runs].sort((a, b) => b.startedAt - a.startedAt)[0]?.id ?? null,
    [runs],
  );
  const activeRunId = useMemo(() => runs.find((run) => isRunActive(run))?.id ?? null, [runs]);

  // Latest values for callbacks that must keep one identity.
  const live = useRef({ members, labelOf, latestRunId, activeRunId, dependencies });
  live.current = { members, labelOf, latestRunId, activeRunId, dependencies };
  const pendingRef = useRef<string | null>(null);

  const memberOf = useCallback(
    (memberId: string) => live.current.members.find((member) => member.id === memberId),
    [],
  );
  const contextInput = useCallback(
    (memberId: string): ContextInput => ({
      latestRunId: live.current.latestRunId,
      activeRunId: live.current.activeRunId,
      hasAction: (live.current.members.find((m) => m.id === memberId)?.actionId ?? null) !== null,
    }),
    [],
  );
  const canvasContext = useCallback(
    (memberId: string): ActionContext =>
      contextFromView(store.getView(memberId), store.getHeader(), contextInput(memberId)),
    [store, contextInput],
  );

  const publishRun = useCallback(
    (run: WorkspaceRunDto) => {
      if (onRunStarted) onRunStarted(run);
      else {
        queryClient.setQueryData<WorkspaceRunDto[]>(workspaceKeys.runs(workspaceId), (old) =>
          upsertRun(old, run),
        );
        void queryClient.invalidateQueries({ queryKey: workspaceKeys.status(workspaceId) });
      }
    },
    [onRunStarted, queryClient, workspaceId],
  );

  const applyNode = useCallback(
    (runId: string, node: WorkspaceRunMemberDto) => {
      store.applyNodes(runId, [node]);
      queryClient.setQueryData<WorkspaceRunDto[]>(workspaceKeys.runs(workspaceId), (old) => {
        return applyNodesToRuns(old, runId, [node]) ?? old;
      });
      // The run may have been reopened or have ended: the header follows by event, but a poll
      // is the fallback.
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.runs(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.status(workspaceId) });
      void queryClient.invalidateQueries({
        queryKey: workspaceKeys.node(workspaceId, runId, node.memberId),
      });
    },
    [queryClient, store, workspaceId],
  );

  /** Sends one command; resolves true when it went through (the failure is kept in `error`). */
  const execute = useCallback(
    async (
      command: NodeCommand | RunCommand,
      nodeId: string | null,
      ctx: ActionContext | null,
      runId: string | null,
      options: ConfirmResult = {},
    ): Promise<boolean> => {
      if (pendingRef.current !== null) return false;
      const name = nodeId === null ? '' : live.current.labelOf(nodeId);
      const key = nodeId === null ? command : `${command}:${nodeId}`;
      pendingRef.current = key;
      setPendingKey(key);
      setError(null);
      try {
        switch (command) {
          case 'retry':
          case 'retry_now':
          case 'skip':
          case 'cancel':
          case 'mark_success': {
            const request = nodeActionRequest(command, options.reason);
            const target = ctx?.run?.id ?? runId;
            if (!request || nodeId === null || target === null) return false;
            applyNode(
              target,
              await performWorkspaceNodeAction(workspaceId, target, nodeId, request),
            );
            break;
          }
          case 'run':
          case 'run_with_dependencies':
          case 'run_with_dependents': {
            const result = await runWorkspaceMember(
              workspaceId,
              nodeId ?? '',
              runMemberRequest(command) ?? {},
            );
            if (result.run) publishRun(result.run);
            break;
          }
          case 'retry_branch': {
            const target = ctx?.run?.id ?? runId;
            if (target === null || nodeId === null) return false;
            publishRun(
              await retryWorkspaceRun(workspaceId, target, retryRunRequest('retry_branch', nodeId)),
            );
            break;
          }
          case 'retry_failed':
          case 'retry_all': {
            if (runId === null) return false;
            publishRun(await retryWorkspaceRun(workspaceId, runId, retryRunRequest(command)));
            break;
          }
          case 'cancel_run': {
            if (runId === null) return false;
            publishRun(
              await cancelWorkspaceRun(
                workspaceId,
                runId,
                cancelRunRequest(options.stopStarted === true),
              ),
            );
            break;
          }
          case 'stop_member': {
            if (nodeId === null) return false;
            publishRun(await stopWorkspaceMember(workspaceId, nodeId, stopMemberRequest()));
            break;
          }
          case 'open_terminal': {
            const projectId = live.current.members.find((m) => m.id === nodeId)?.projectId;
            if (!projectId) return false;
            const session = await openTerminalSession({
              projectId,
              cols: TERMINAL_COLS,
              rows: TERMINAL_ROWS,
            });
            navigateTo(`/terminals/${encodeURIComponent(session.id)}`);
            return true;
          }
          default:
            return false;
        }
        const text = doneText(command, name);
        setPolite(text);
        void message.success(text);
        return true;
      } catch (caught) {
        const failure = describeNodeActionError(caught);
        // The node moved under us (409): fetch the state it is in now.
        void queryClient.invalidateQueries({ queryKey: workspaceKeys.runs(workspaceId) });
        void queryClient.invalidateQueries({ queryKey: workspaceKeys.status(workspaceId) });
        setError({ nodeId, failure });
        setAssertive(`${failure.title}. ${failure.description}`);
        void message.error({
          content: `${failure.title}. ${failure.description}`,
          duration: 6,
        });
        return false;
      } finally {
        pendingRef.current = null;
        setPendingKey(null);
      }
    },
    [applyNode, message, publishRun, queryClient, workspaceId],
  );

  const request = useCallback(
    (command: NodeCommand, nodeId: string, ctx: ActionContext) => {
      switch (command) {
        case 'open_output':
          if (ctx.executionId !== null) navigateTo(executionPath(ctx.executionId));
          return;
        case 'open_project': {
          const projectId = live.current.members.find((m) => m.id === nodeId)?.projectId;
          if (projectId) navigateTo(`/projects/${encodeURIComponent(projectId)}`);
          return;
        }
        case 'copy_id':
          void navigator.clipboard
            ?.writeText(nodeId)
            .then(() => {
              const text = doneText('copy_id', '');
              setPolite(text);
              void message.success(text);
            })
            .catch(() => undefined);
          return;
        default:
      }
      if (needsConfirm(command)) {
        const states = new Map(store.allViews().map(([id, view]) => [id, view.state]));
        const affected = affectedNodes(command, nodeId, live.current.dependencies, (id) =>
          states.get(id),
        );
        setError(null);
        setConfirm({
          request: {
            kind: 'node',
            command: command as Extract<
              NodeCommand,
              'skip' | 'mark_success' | 'stop_member' | 'retry_branch'
            >,
            nodeId,
            name: live.current.labelOf(nodeId),
            affected: affected.map((id) => live.current.labelOf(id)),
          },
          ctx,
          runId: ctx.run?.id ?? null,
        });
        return;
      }
      void execute(command, nodeId, ctx, ctx.run?.id ?? null);
    },
    [execute, message, store],
  );

  const requestRun = useCallback(
    (command: RunCommand, run: { id: string }) => {
      if (command === 'retry_failed') {
        void execute(command, null, null, run.id);
        return;
      }
      setError(null);
      setConfirm({
        request: {
          kind: 'run',
          command,
          runLabel: t('wsdag.run.shortName', { id: run.id.slice(0, 8) }),
        },
        ctx: null,
        runId: run.id,
      });
    },
    [execute, t],
  );

  const openMenu = useCallback(
    (nodeId: string, ctx: ActionContext, anchor: MenuAnchor, returnFocus: HTMLElement | null) => {
      setMenu({ nodeId, items: nodeCommands(ctx), ctx, anchor, returnFocus });
    },
    [],
  );
  const closeMenu = useCallback(() => setMenu(null), []);

  const openCanvasMenu = useCallback<CanvasMenuOpener>(
    (nodeId, anchor, returnFocus) => openMenu(nodeId, canvasContext(nodeId), anchor, returnFocus),
    [canvasContext, openMenu],
  );
  const retryNode = useCallback(
    (nodeId: string) => {
      const ctx = canvasContext(nodeId);
      const item = nodeCommands(ctx).find(
        (entry) => (entry.command === 'retry' || entry.command === 'retry_now') && entry.enabled,
      );
      if (item) request(item.command, nodeId, ctx);
    },
    [canvasContext, request],
  );
  // One identity for the whole life of the provider; it reads the latest through refs.
  const latest = useRef({ openCanvasMenu, retryNode });
  latest.current = { openCanvasMenu, retryNode };
  const canvasActions = useMemo<CanvasActions>(
    () => ({
      openMenu: (nodeId, anchor, returnFocus) =>
        latest.current.openCanvasMenu(nodeId, anchor, returnFocus),
      retry: (nodeId) => latest.current.retryNode(nodeId),
    }),
    [],
  );

  const api = useMemo<NodeActionsApi>(
    () => ({
      workspaceId,
      pendingKey,
      error,
      dismissError: () => setError(null),
      latestRunId,
      activeRunId,
      memberOf,
      labelOf: (memberId) => live.current.labelOf(memberId),
      contextInput,
      canvasContext,
      request,
      requestRun,
      openMenu,
    }),
    [
      workspaceId,
      pendingKey,
      error,
      latestRunId,
      activeRunId,
      memberOf,
      contextInput,
      canvasContext,
      request,
      requestRun,
      openMenu,
    ],
  );

  const confirmFailure = confirm !== null && error !== null ? error.failure : null;

  return (
    <NodeActionsContext.Provider value={api}>
      <CanvasActionsContext.Provider value={canvasActions}>
        {children}
        {menu ? (
          <ActionMenu
            name={live.current.labelOf(menu.nodeId)}
            items={menu.items}
            anchor={menu.anchor}
            returnFocus={menu.returnFocus}
            onClose={closeMenu}
            onChoose={(command) => request(command, menu.nodeId, menu.ctx)}
          />
        ) : null}
        {confirm ? (
          <ConfirmActionDialog
            request={confirm.request}
            busy={pendingKey !== null}
            failure={confirmFailure}
            onCancel={() => {
              setConfirm(null);
              setError(null);
            }}
            onConfirm={(result) => {
              const target = confirm;
              const nodeId = target.request.kind === 'node' ? target.request.nodeId : null;
              void execute(target.request.command, nodeId, target.ctx, target.runId, result).then(
                (ok) => {
                  if (ok) setConfirm(null);
                },
              );
            }}
          />
        ) : null}
        <div className="dwp-visually-hidden" role="status" aria-live="polite" aria-atomic="true">
          {polite}
        </div>
        <div className="dwp-visually-hidden" role="alert" aria-atomic="true">
          {assertive}
        </div>
      </CanvasActionsContext.Provider>
    </NodeActionsContext.Provider>
  );
}
