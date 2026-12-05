import '@xyflow/react/dist/style.css';
import './dag-canvas.css';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import {
  Background,
  BackgroundVariant,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type NodeTypes,
} from '@xyflow/react';
import { ExpandOutlined, ZoomInOutlined, ZoomOutOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { statusTokens, useDwpTheme } from '../../../design-system';
import { useT } from '../../../i18n';
import { useCanvasActions } from './detail/node-actions-context';
import { edgeAriaLabel, edgeChipText } from './graph-text';
import { isNavKey, nextFocus, nodeInView, type GraphModel } from './graph-model';
import { MemberNodeCardMemo, nodeDomId, type MemberNode, type MemberNodeData } from './NodeCard';
import type { RunNodeStore } from './run-store';
import { RunStoreContext, useFocusedId } from './use-run-store';

const nodeTypes: NodeTypes = { member: MemberNodeCardMemo };

/** Past this many members the minimap starts hidden (it costs a rect per member). */
const MINIMAP_AUTO_LIMIT = 300;
const FIT = { padding: 0.12, maxZoom: 1 } as const;

export type WorkspaceCanvasProps = {
  model: GraphModel;
  store: RunNodeStore;
  /** id of the element describing the keys (the hint under the canvas). */
  hintId: string;
  /** Name of the workspace for the accessible name of the canvas. */
  name: string;
};

/** The canvas and its tools; this module (and React Flow) is loaded only when the tab opens. */
export default function WorkspaceCanvas(props: WorkspaceCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

function CanvasInner({ model, store, hintId, name }: WorkspaceCanvasProps) {
  const { t } = useT();
  const { mode, reducedMotion } = useDwpTheme();
  const rf = useReactFlow();
  const stageRef = useRef<HTMLDivElement>(null);
  const [showMinimap, setShowMinimap] = useState(model.nodes.length <= MINIMAP_AUTO_LIMIT);
  const [showCritical, setShowCritical] = useState(true);
  const focusedId = useFocusedId(store);
  const canvasActions = useCanvasActions();
  const [activeId, setActiveId] = useState<string | null>(null);
  const modelRef = useRef(model);
  modelRef.current = model;

  const failure = (statusTokens[mode].execution.Failed as { color: string }).color;
  const { nodeWidth, nodeHeight } = model.layoutOptions;

  const labels = useMemo(
    () => new Map(model.nodes.map((node) => [node.id, node.label])),
    [model.nodes],
  );

  const nodes = useMemo<MemberNode[]>(
    () =>
      model.nodes.map((node, index) => ({
        id: node.id,
        type: 'member',
        position: { x: node.x, y: node.y },
        width: nodeWidth,
        height: nodeHeight,
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
        // The card carries the semantics (role, name, state); the wrapper stays neutral.
        ariaRole: 'none',
        domAttributes: { 'aria-roledescription': undefined },
        data: {
          label: node.label,
          index,
          critical: showCritical && node.critical,
          enabled: node.enabled,
          actionMissing: node.actionId === null,
          dependsOn: (model.dependsOn.get(node.id) ?? []).map((id) => labels.get(id) ?? id),
          dependents: (model.dependents.get(node.id) ?? []).map((id) => labels.get(id) ?? id),
        } satisfies MemberNodeData,
      })),
    [model, labels, nodeWidth, nodeHeight, showCritical],
  );

  const edges = useMemo<Edge[]>(() => {
    return model.edges.map((edge) => {
      const critical = showCritical && edge.critical;
      const chip = edgeChipText(edge.condition);
      const color =
        edge.condition === 'on_failure'
          ? 'var(--dwp-dag-failure)'
          : critical
            ? 'var(--dwp-primary)'
            : 'var(--dwp-text-secondary)';
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        selectable: false,
        focusable: false,
        deletable: false,
        className: `dwp-dag-edge dwp-dag-edge--${edge.condition}${critical ? ' is-critical' : ''}`,
        ...(chip
          ? { label: chip, labelBgPadding: [6, 3] as [number, number], labelBgBorderRadius: 4 }
          : {}),
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color },
        ariaLabel: edgeAriaLabel({
          dependent: labels.get(edge.target) ?? edge.target,
          dependency: labels.get(edge.source) ?? edge.source,
          condition: edge.condition,
          critical,
        }),
        ariaRole: 'img',
        domAttributes: { 'aria-roledescription': undefined },
      } satisfies Edge;
    });
  }, [model, labels, showCritical]);

  // Fit again when the set of members changes (not for state changes, which never touch `nodes`).
  const signature = useMemo(() => model.nodes.map((node) => node.id).join('\u0000'), [model.nodes]);
  const firstSignature = useRef(true);
  useEffect(() => {
    if (firstSignature.current) {
      firstSignature.current = false;
      return;
    }
    void rf.fitView({ ...FIT, duration: 0 });
  }, [rf, signature]);

  const indexOf = useMemo(
    () => new Map(model.nodes.map((node, index) => [node.id, index])),
    [model.nodes],
  );

  // `aria-activedescendant` may only name an element that exists (a node scrolled out of the
  // visible area is not rendered): look after each change of focus and of viewport.
  useEffect(() => {
    if (focusedId === null) {
      setActiveId(null);
      return undefined;
    }
    const id = nodeDomId(indexOf.get(focusedId) ?? -1);
    const frame = requestAnimationFrame(() => setActiveId(document.getElementById(id) ? id : null));
    return () => cancelAnimationFrame(frame);
  }, [focusedId, indexOf, nodes]);

  const reveal = useCallback(
    (id: string) => {
      const node = modelRef.current.nodes.find((candidate) => candidate.id === id);
      const element = stageRef.current;
      if (!node || !element) return;
      const viewport = rf.getViewport();
      const rect = element.getBoundingClientRect();
      const box = { x: node.x, y: node.y, width: nodeWidth, height: nodeHeight };
      if (nodeInView(viewport, rect, box)) return;
      void rf.setCenter(node.x + nodeWidth / 2, node.y + nodeHeight / 2, {
        zoom: Math.max(viewport.zoom, 0.6),
        duration: reducedMotion ? 0 : 200,
      });
    },
    [nodeHeight, nodeWidth, reducedMotion, rf],
  );

  const moveFocus = useCallback(
    (id: string | null) => {
      if (id === null) return;
      store.focus(id);
      reveal(id);
    },
    [reveal, store],
  );

  /** Opens the action menu of a node at its card (keyboard) or at the pointer. */
  const openNodeMenu = (id: string, point?: { x: number; y: number }) => {
    if (!canvasActions) return;
    const card = document.getElementById(nodeDomId(indexOf.get(id) ?? -1));
    const box = card?.getBoundingClientRect();
    const anchor = point ?? {
      x: box ? box.left + box.width / 2 : 0,
      y: box ? box.bottom : 0,
    };
    canvasActions.openMenu(id, anchor, stageRef.current);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key;
    if (key === 'ContextMenu' || key === '.' || (key === 'F10' && event.shiftKey)) {
      const id = store.getFocused();
      if (id !== null && canvasActions) {
        event.preventDefault();
        openNodeMenu(id);
      }
      return;
    }
    if ((key === 'r' || key === 'R') && !event.shiftKey) {
      const id = store.getFocused();
      if (id !== null && canvasActions) {
        event.preventDefault();
        canvasActions.retry(id);
      }
      return;
    }
    if (isNavKey(key)) {
      event.preventDefault();
      moveFocus(nextFocus(modelRef.current, store.getFocused(), key));
      return;
    }
    const duration = reducedMotion ? 0 : 150;
    switch (key) {
      case 'Enter':
      case ' ': {
        event.preventDefault();
        const id = store.getFocused();
        if (id !== null) store.select(id);
        return;
      }
      case 'Escape':
        store.select(null);
        return;
      case '+':
      case '=':
        event.preventDefault();
        void rf.zoomIn({ duration });
        return;
      case '-':
      case '_':
        event.preventDefault();
        void rf.zoomOut({ duration });
        return;
      case '0':
        event.preventDefault();
        void rf.zoomTo(1, { duration });
        return;
      case 'f':
      case 'F':
        event.preventDefault();
        void rf.fitView({ ...FIT, duration });
        return;
      case 'm':
      case 'M':
        event.preventDefault();
        setShowMinimap((value) => !value);
        return;
      default:
    }
  };

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (store.getFocused() === null) {
      const start = store.getSelected() ?? modelRef.current.startOrder[0] ?? null;
      if (start !== null) store.focus(start);
    }
  };

  const duration = reducedMotion ? 0 : 150;
  return (
    <RunStoreContext.Provider value={store}>
      <div
        className="dwp-dag-toolbar"
        role="toolbar"
        aria-label={t('wsdag.toolbar.label')}
        aria-controls="dwp-dag-stage"
      >
        <Button
          size="small"
          icon={<ZoomInOutlined aria-hidden="true" />}
          aria-label={t('wsdag.toolbar.zoomIn')}
          title={t('wsdag.toolbar.zoomIn')}
          onClick={() => void rf.zoomIn({ duration })}
        />
        <Button
          size="small"
          icon={<ZoomOutOutlined aria-hidden="true" />}
          aria-label={t('wsdag.toolbar.zoomOut')}
          title={t('wsdag.toolbar.zoomOut')}
          onClick={() => void rf.zoomOut({ duration })}
        />
        <Button
          size="small"
          icon={<ExpandOutlined aria-hidden="true" />}
          aria-label={t('wsdag.toolbar.fit')}
          title={t('wsdag.toolbar.fit')}
          onClick={() => void rf.fitView({ ...FIT, duration })}
        />
        <Button
          size="small"
          aria-pressed={showMinimap}
          onClick={() => setShowMinimap((value) => !value)}
        >
          {t('wsdag.toolbar.minimap')}
        </Button>
        <Button
          size="small"
          aria-pressed={showCritical}
          disabled={model.criticalPath.length === 0}
          onClick={() => setShowCritical((value) => !value)}
        >
          {t('wsdag.toolbar.critical')}
        </Button>
      </div>
      <div
        id="dwp-dag-stage"
        ref={stageRef}
        className="dwp-dag-stage"
        role="group"
        tabIndex={0}
        aria-label={`${t('wsdag.canvas.aria')}: ${name}`}
        aria-roledescription={t('wsdag.canvas.roleDescription')}
        aria-describedby={hintId}
        {...(activeId ? { 'aria-activedescendant': activeId } : {})}
        style={{ '--dwp-dag-failure': failure } as CSSProperties}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        data-testid="dag-stage"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          forceColorMode={mode}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          disableKeyboardA11y
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          onlyRenderVisibleElements
          minZoom={0.1}
          maxZoom={2}
          zoomOnScroll={false}
          panOnScroll={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
          fitView
          fitViewOptions={FIT}
          onNodeClick={(_, node) => {
            store.focus(node.id);
            store.select(node.id);
          }}
          onNodeContextMenu={(event, node) => {
            if (!canvasActions) return;
            event.preventDefault();
            store.focus(node.id);
            store.select(node.id);
            openNodeMenu(node.id, { x: event.clientX, y: event.clientY });
          }}
          onPaneClick={() => store.select(null)}
          ariaLabelConfig={{
            'node.a11yDescription.default': t('wsdag.canvas.keys'),
            'node.a11yDescription.keyboardDisabled': t('wsdag.canvas.keys'),
            'node.a11yDescription.ariaLiveMessage': () => '',
            'edge.a11yDescription.default': t('wsdag.canvas.keys'),
            'minimap.ariaLabel': t('wsdag.minimap.aria'),
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={24} />
          {showMinimap ? (
            <MiniMap
              position="bottom-left"
              pannable
              zoomable
              ariaLabel={t('wsdag.minimap.aria')}
              nodeColor={(node) =>
                (node.data as MemberNodeData).critical
                  ? 'var(--dwp-primary)'
                  : 'var(--dwp-text-tertiary)'
              }
            />
          ) : null}
        </ReactFlow>
      </div>
    </RunStoreContext.Provider>
  );
}
