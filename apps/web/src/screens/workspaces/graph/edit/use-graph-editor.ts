import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
} from 'react';
import { App as AntdApp } from 'antd';
import type {
  CanvasPositionDto,
  DagEdgeCondition,
  WorkspaceDependencyDto,
  WorkspaceDetailDto,
  WorkspaceDto,
  WorkspaceMemberDto,
} from '@dwp/contracts';
import { translate, useT } from '../../../../i18n';
import { useUnsavedGuard } from '../../../projects/ProjectEditDrawer';
import { conditionLabel } from '../graph-text';
import { edgeId, type GraphModel } from '../graph-model';
import type { RunNodeStore } from '../run-store';
import { useFocusedId, useSelectedId } from '../use-run-store';
import type { EditCanvasApi } from './edit-canvas';
import { rootCommand, stageCommand, isEditableTarget } from './edit-keys';
import {
  canRedo,
  canUndo,
  checkConnect,
  createNode,
  displayName,
  draftModel,
  editReducer,
  edgesOf,
  freePosition,
  fromServer,
  initialEditState,
  isDirty,
  localIssues,
  type ConnectCheck,
  type Draft,
  type EditAction,
} from './edit-model';
import { useGraphSave, type GraphSave } from './use-graph-save';

export type EditorMode = 'run' | 'edit';

export type EditorInput = {
  workspaceId: string;
  workspace: WorkspaceDto;
  members: readonly WorkspaceMemberDto[];
  dependencies: readonly WorkspaceDependencyDto[];
  /** Name of a member without its custom label ("project · action"). */
  defaultNameOf: (memberId: string) => string;
  /** A run is active: the server refuses graph changes (409 `WORKSPACE_BUSY`). */
  busy: boolean;
  /** Narrow screens look only. */
  narrow: boolean;
  store: RunNodeStore;
};

export type GraphEditor = {
  mode: EditorMode;
  editing: boolean;
  /** Why the Edit mode cannot be entered (null = it can). */
  lockReason: 'busy' | 'narrow' | null;
  /** The window became too narrow to edit while changes were unsaved: the draft is kept, not editable. */
  narrowHeld: boolean;
  /** A short explanation of why the run menu is not available while editing (null = none to show). */
  runOnlyNote: string | null;
  requestMode: (mode: EditorMode) => void;
  draft: Draft;
  /** Model of the canvas for the draft (null outside edit mode). */
  model: GraphModel | null;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  dispatch: (action: EditAction) => void;
  undo: () => void;
  redo: () => void;
  arrange: () => void;
  discard: () => void;
  save: GraphSave;
  /** Saving is impossible right now (a run is active). */
  saveBlocked: boolean;
  /** The server holds a newer graph than the draft started from. */
  stale: boolean;
  reloadFromServer: () => void;
  nameOf: (id: string) => string;
  addMember: (input: {
    projectId: string;
    actionId: string | null;
    defaultName: string;
    /** Where to put the card (canvas coordinates); absent = the first free spot. */
    position?: CanvasPositionDto;
  }) => void;
  connect: (source: string, target: string) => ConnectCheck;
  removeEdge: (memberId: string, dependsOnMemberId: string) => void;
  setCondition: (memberId: string, dependsOnMemberId: string, condition: DagEdgeCondition) => void;
  removeNode: (id: string) => void;
  selectedEdge: { memberId: string; dependsOnMemberId: string } | null;
  selectEdge: (edge: { memberId: string; dependsOnMemberId: string } | null) => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  /** Text for the polite live region. */
  live: string;
  /** Last refused connection, shown next to the toolbar until the next successful edit. */
  refusal: string | null;
  canvas: EditCanvasApi;
  onRootKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  /** Set by the palette: moves focus to its first field. */
  paletteFocus: MutableRefObject<(() => void) | null>;
  /** Set by the inspector: moves focus to its first field. */
  inspectorFocus: MutableRefObject<(() => void) | null>;
};

const EMPTY: Draft = {
  nodes: [],
  edges: [],
  settings: { maxConcurrency: null, failurePolicy: 'continue' },
};

/**
 * State of the canvas editor: mode, draft with undo/redo, selection, keyboard connection, save and
 * live announcements. The draft only exists while the Edit mode is open; leaving it asks first
 * when something is unsaved.
 */
export function useGraphEditor(input: EditorInput): GraphEditor {
  const { workspace, busy, narrow, store } = input;
  const { t } = useT();
  const { modal } = AntdApp.useApp();
  const [mode, setMode] = useState<EditorMode>('run');
  const [state, dispatch] = useReducer(editReducer, EMPTY, initialEditState);
  const [baseRevision, setBaseRevision] = useState(0);
  const [selectedEdge, setSelectedEdge] = useState<GraphEditor['selectedEdge']>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [settingsOpen, setSettingsState] = useState(false);
  const [live, setLive] = useState('');
  const [refusal, setRefusal] = useState<string | null>(null);
  const paletteFocus = useRef<(() => void) | null>(null);
  const inspectorFocus = useRef<(() => void) | null>(null);
  const pendingFocus = useRef<string | null>(null);
  // Opening the settings drops the selection, which would otherwise take the panel.
  const setSettingsOpen = useCallback(
    (open: boolean) => {
      if (open) {
        store.select(null);
        setSelectedEdge(null);
      }
      setSettingsState(open);
    },
    [store],
  );
  const latest = useRef({ input, state, connecting, selectedEdge });
  latest.current = { input, state, connecting, selectedEdge };

  const editing = mode === 'edit';
  const dirty = editing && isDirty(state);
  const draft = state.draft;
  const model = useMemo(() => (editing ? draftModel(draft) : null), [editing, draft]);
  const modelRef = useRef(model);
  modelRef.current = model;
  const names = useMemo(
    () => new Map(draft.nodes.map((n) => [n.id, displayName(n)])),
    [draft.nodes],
  );
  const nameOf = useCallback((id: string) => names.get(id) ?? id, [names]);
  const nameRef = useRef(nameOf);
  nameRef.current = nameOf;

  const announce = useCallback((text: string) => {
    // Alternate a trailing mark so the same sentence twice is announced twice.
    setLive((previous) => (previous === text ? `${text}\u200b` : text));
  }, []);

  const confirmDiscard = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        modal.confirm({
          title: t('wsdag.edit.discard.title'),
          content: t('wsdag.edit.discard.body'),
          okText: t('wsdag.edit.discard.ok'),
          okButtonProps: { danger: true },
          cancelText: t('wsdag.edit.discard.cancel'),
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      }),
    [modal, t],
  );
  useUnsavedGuard(dirty, confirmDiscard);

  const serverDraft = useCallback(
    (): Draft =>
      fromServer({
        members: latest.current.input.members,
        dependencies: latest.current.input.dependencies,
        settings: {
          maxConcurrency: latest.current.input.workspace.maxConcurrency,
          failurePolicy: latest.current.input.workspace.failurePolicy,
        },
        defaultNameOf: latest.current.input.defaultNameOf,
      }),
    [],
  );

  const reloadFromServer = useCallback(() => {
    dispatch({ type: 'reset', draft: serverDraft() });
    setBaseRevision(latest.current.input.workspace.graphRevision);
    setSelectedEdge(null);
    setConnecting(null);
  }, [serverDraft]);

  const lockReason: GraphEditor['lockReason'] = busy ? 'busy' : narrow ? 'narrow' : null;

  // The window shrank below the editing width: with nothing to lose, go back to the Run / View
  // mode; with unsaved changes keep the draft (never drop it) and say so until it is saved or discarded.
  const narrowHeld = editing && narrow && dirty;
  useEffect(() => {
    if (!editing || !narrow || dirty) return;
    setMode('run');
    setConnecting(null);
    setSelectedEdge(null);
    announce(translate('wsdag.edit.live.narrowLeft'));
  }, [announce, dirty, editing, narrow]);

  // Why the run menu / R do nothing while editing: shown for a few seconds and read out.
  const [runOnlyNote, setRunOnlyNote] = useState<string | null>(null);
  const runOnlyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const explainRunActions = useCallback(() => {
    const text = translate('wsdag.edit.live.runOnly');
    setRunOnlyNote(text);
    announce(text);
    if (runOnlyTimer.current !== null) clearTimeout(runOnlyTimer.current);
    runOnlyTimer.current = setTimeout(() => setRunOnlyNote(null), 8000);
  }, [announce]);
  useEffect(
    () => () => {
      if (runOnlyTimer.current !== null) clearTimeout(runOnlyTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (!editing) setRunOnlyNote(null);
  }, [editing]);

  const requestMode = useCallback(
    (next: EditorMode) => {
      if (next === mode) return;
      if (next === 'edit') {
        if (lockReason !== null) return;
        reloadFromServer();
        store.select(null);
        setSettingsOpen(false);
        setMode('edit');
        return;
      }
      const leave = () => {
        setMode('run');
        setConnecting(null);
        setSelectedEdge(null);
      };
      if (!isDirty(latest.current.state)) leave();
      else void confirmDiscard().then((ok) => ok && leave());
    },
    [confirmDiscard, lockReason, mode, reloadFromServer, store],
  );

  // Nobody else touched an unchanged draft's graph: follow the server (another tab saved).
  useEffect(() => {
    if (editing && !dirty && workspace.graphRevision > baseRevision) reloadFromServer();
  }, [editing, dirty, workspace.graphRevision, baseRevision, reloadFromServer]);

  const save = useGraphSave({
    workspaceId: input.workspaceId,
    draft,
    dirty,
    enabled: editing && !busy,
    baseRevision,
    nameOf,
    onSaved: (detail: WorkspaceDetailDto) => {
      const old = new Map(latest.current.state.draft.nodes.map((n) => [n.id, n.defaultName]));
      dispatch({
        type: 'reset',
        draft: fromServer({
          members: detail.members,
          dependencies: detail.dependencies,
          settings: {
            maxConcurrency: detail.workspace.maxConcurrency,
            failurePolicy: detail.workspace.failurePolicy,
          },
          defaultNameOf: (id) => old.get(id) ?? latest.current.input.defaultNameOf(id),
        }),
      });
      setBaseRevision(detail.workspace.graphRevision);
      announce(t('wsdag.edit.live.saved'));
    },
  });
  const stale = editing && dirty && (save.stale || workspace.graphRevision > baseRevision);

  // --- selection bookkeeping --------------------------------------------------------------------

  const selectedId = useSelectedId(store);
  const focusedId = useFocusedId(store);
  useEffect(() => {
    if (selectedId !== null) {
      setSelectedEdge(null);
      setSettingsOpen(false);
    }
  }, [selectedId]);
  useEffect(() => {
    setSelectedEdge(null);
  }, [focusedId]);

  // A node just added takes the focus once the canvas knows it.
  useEffect(() => {
    const id = pendingFocus.current;
    if (id === null || !draft.nodes.some((node) => node.id === id)) return undefined;
    pendingFocus.current = null;
    const frame = requestAnimationFrame(() => {
      store.focus(id);
      store.select(id);
    });
    return () => cancelAnimationFrame(frame);
  }, [draft.nodes, store]);

  // --- commands ---------------------------------------------------------------------------------

  const edgeNames = (source: string, target: string) => ({
    dependent: nameRef.current(target),
    dependency: nameRef.current(source),
  });

  const refuseText = useCallback((check: ConnectCheck, source: string, target: string): string => {
    if (check.ok) return '';
    const names = edgeNames(source, target);
    switch (check.reason) {
      case 'self':
        return translate('wsdag.edit.live.refused.self');
      case 'duplicate':
        return translate('wsdag.edit.live.refused.duplicate', names);
      case 'cycle':
        return translate('wsdag.edit.live.refused.cycle', {
          cycle: (check.cycle ?? []).map((id) => nameRef.current(id)).join(' → '),
        });
      case 'limit':
        return translate('wsdag.edit.live.refused.limit');
      default:
        return translate('wsdag.edit.live.refused.unknown');
    }
  }, []);

  const refuse = useCallback(
    (source: string, target: string) => {
      const check = checkConnect(latest.current.state.draft, target, source);
      if (check.ok) return;
      const text = refuseText(check, source, target);
      setRefusal(text);
      announce(text);
    },
    [announce, refuseText],
  );

  const connect = useCallback(
    (source: string, target: string): ConnectCheck => {
      const check = checkConnect(latest.current.state.draft, target, source);
      if (!check.ok) {
        const text = refuseText(check, source, target);
        setRefusal(text);
        announce(text);
        return check;
      }
      dispatch({ type: 'connect', memberId: target, dependsOnMemberId: source });
      setRefusal(null);
      store.select(null);
      setSelectedEdge({ memberId: target, dependsOnMemberId: source });
      announce(translate('wsdag.edit.live.edgeAdded', edgeNames(source, target)));
      return check;
    },
    [announce, refuseText, store],
  );

  const removeEdge = useCallback(
    (memberId: string, dependsOnMemberId: string) => {
      dispatch({ type: 'removeEdge', memberId, dependsOnMemberId });
      setSelectedEdge(null);
      announce(translate('wsdag.edit.live.edgeRemoved', edgeNames(dependsOnMemberId, memberId)));
    },
    [announce],
  );

  const setCondition = useCallback(
    (memberId: string, dependsOnMemberId: string, condition: DagEdgeCondition) => {
      dispatch({ type: 'setCondition', memberId, dependsOnMemberId, condition });
      announce(
        translate('wsdag.edit.live.condition', {
          ...edgeNames(dependsOnMemberId, memberId),
          condition: conditionLabel(condition),
        }),
      );
    },
    [announce],
  );

  const removeNode = useCallback(
    (id: string) => {
      const current = latest.current.state.draft;
      const { incoming, outgoing } = edgesOf(current, id);
      const view = modelRef.current;
      const next =
        view?.dependsOn.get(id)?.[0] ??
        view?.dependents.get(id)?.[0] ??
        current.nodes.find((node) => node.id !== id)?.id ??
        null;
      announce(
        translate('wsdag.edit.live.removed', {
          name: nameRef.current(id),
          n: incoming.length + outgoing.length,
        }),
      );
      dispatch({ type: 'removeNodes', ids: [id] });
      store.select(null);
      store.focus(next);
      setSettingsOpen(false);
    },
    [announce, store],
  );

  const addMember = useCallback<GraphEditor['addMember']>(
    ({ position: at, ...item }) => {
      const position =
        at ?? freePosition(modelRef.current ?? draftModel(latest.current.state.draft));
      const node = createNode({ ...item, position });
      pendingFocus.current = node.id;
      dispatch({ type: 'addNode', node });
      announce(translate('wsdag.edit.live.added', { name: item.defaultName }));
    },
    [announce],
  );

  const undo = useCallback(() => {
    if (!canUndo(latest.current.state)) return;
    dispatch({ type: 'undo' });
    announce(translate('wsdag.edit.live.undone'));
  }, [announce]);
  const redo = useCallback(() => {
    if (!canRedo(latest.current.state)) return;
    dispatch({ type: 'redo' });
    announce(translate('wsdag.edit.live.redone'));
  }, [announce]);
  const arrange = useCallback(() => {
    dispatch({ type: 'arrange' });
    announce(translate('wsdag.edit.live.arranged'));
  }, [announce]);

  const discard = useCallback(() => {
    void confirmDiscard().then((ok) => {
      if (!ok) return;
      reloadFromServer();
      announce(translate('wsdag.edit.live.discarded'));
    });
  }, [announce, confirmDiscard, reloadFromServer]);

  const move = useCallback<EditCanvasApi['move']>((moves) => {
    dispatch({
      type: 'moveNodes',
      moves,
      ...(moves.length === 1 ? { coalesce: `move:${moves[0]?.id}` } : {}),
    });
  }, []);

  // --- keyboard connection: C on a node, arrows to the target, Enter ------------------------------

  useEffect(() => {
    if (connecting === null || focusedId === null || focusedId === connecting) return;
    const check = checkConnect(latest.current.state.draft, focusedId, connecting);
    announce(
      check.ok
        ? translate('wsdag.edit.live.connectOk', {
            source: nameRef.current(connecting),
            target: nameRef.current(focusedId),
          })
        : refuseText(check, connecting, focusedId),
    );
  }, [announce, connecting, focusedId, refuseText]);

  const onStageKey = useCallback(
    (event: KeyboardEvent<HTMLElement>): boolean => {
      const { connecting: from, selectedEdge: edge } = latest.current;
      const command = stageCommand(event, {
        connecting: from !== null,
        edgeSelected: edge !== null,
      });
      if (command === null) return false;
      const focused = store.getFocused();
      const consume = () => event.preventDefault();
      switch (command.kind) {
        case 'move': {
          consume();
          const node = modelRef.current?.nodes.find((n) => n.id === focused);
          if (!focused || !node) return true;
          move([
            {
              id: focused,
              position: { x: Math.round(node.x + command.dx), y: Math.round(node.y + command.dy) },
            },
          ]);
          announce(translate('wsdag.edit.live.moved', { name: nameRef.current(focused) }));
          return true;
        }
        case 'delete': {
          consume();
          if (edge) removeEdge(edge.memberId, edge.dependsOnMemberId);
          else if (focused) removeNode(focused);
          else announce(translate('wsdag.edit.live.nothingToDelete'));
          return true;
        }
        case 'connect':
          consume();
          if (focused) {
            setConnecting(focused);
            announce(translate('wsdag.edit.live.connectStart', { name: nameRef.current(focused) }));
          }
          return true;
        case 'confirmConnect':
          consume();
          if (from && focused && connect(from, focused).ok) setConnecting(null);
          return true;
        case 'cancel':
          consume();
          if (from !== null) {
            setConnecting(null);
            announce(translate('wsdag.edit.live.connectCancel'));
          } else setSelectedEdge(null);
          return true;
        case 'ignore':
          return false;
        case 'add':
          consume();
          paletteFocus.current?.();
          return true;
        case 'arrange':
          consume();
          arrange();
          return true;
        case 'inspect':
          consume();
          if (focused) {
            store.select(focused);
            requestAnimationFrame(() => inspectorFocus.current?.());
          }
          return true;
      }
    },
    [announce, arrange, connect, move, removeEdge, removeNode, store],
  );

  const onRootKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (!editing || event.defaultPrevented) return;
      const command = rootCommand(event);
      if (command === null || isEditableTarget(event.target)) return;
      event.preventDefault();
      if (command === 'undo') undo();
      else if (command === 'redo') redo();
      else if (latest.current.state && !busy && isDirty(latest.current.state)) void save.save();
    },
    [busy, editing, redo, save, undo],
  );

  const canvas = useMemo<EditCanvasApi>(
    () => ({
      connectingFrom: connecting,
      selectedEdgeId: selectedEdge
        ? edgeId(selectedEdge.dependsOnMemberId, selectedEdge.memberId)
        : null,
      canConnect: (source, target) => checkConnect(latest.current.state.draft, target, source).ok,
      connect: (source, target) => void connect(source, target),
      refuse,
      move,
      selectEdge: (id) => {
        if (id === null) return setSelectedEdge(null);
        const edge = latest.current.state.draft.edges.find(
          (item) => edgeId(item.dependsOnMemberId, item.memberId) === id,
        );
        if (!edge) return;
        store.select(null);
        setSelectedEdge({ memberId: edge.memberId, dependsOnMemberId: edge.dependsOnMemberId });
      },
      onStageKey,
      explainRunActions,
      drop: (item, position) => addMember({ ...item, position }),
      nodeLabel: (id) => {
        const view = modelRef.current;
        const list = (ids: readonly string[] | undefined) =>
          ids && ids.length > 0
            ? ids.map((item) => nameRef.current(item)).join(', ')
            : translate('wsdag.a11y.none');
        const base = translate('wsdag.edit.canvas.node', {
          name: nameRef.current(id),
          deps: list(view?.dependsOn.get(id)),
          users: list(view?.dependents.get(id)),
        });
        const node = latest.current.state.draft.nodes.find((n) => n.id === id);
        const extra = [
          node && !node.enabled ? translate('wsdag.edit.canvas.nodeDisabled') : null,
          id === connecting ? translate('wsdag.edit.canvas.nodeSource') : null,
        ].filter((part): part is string => part !== null);
        return extra.length > 0 ? `${base} ${extra.join('. ')}.` : base;
      },
    }),
    [
      addMember,
      connect,
      connecting,
      explainRunActions,
      move,
      onStageKey,
      refuse,
      selectedEdge,
      store,
    ],
  );

  return {
    mode,
    editing,
    lockReason,
    narrowHeld,
    runOnlyNote,
    requestMode,
    draft,
    model,
    dirty,
    canUndo: canUndo(state),
    canRedo: canRedo(state),
    dispatch,
    undo,
    redo,
    arrange,
    discard,
    save,
    saveBlocked: busy || localIssues(draft).length > 0,
    stale,
    reloadFromServer,
    nameOf,
    addMember,
    connect,
    removeEdge,
    setCondition,
    removeNode,
    selectedEdge,
    selectEdge: setSelectedEdge,
    settingsOpen,
    setSettingsOpen,
    live,
    refusal,
    canvas,
    onRootKeyDown,
    paletteFocus,
    inspectorFocus,
  };
}
