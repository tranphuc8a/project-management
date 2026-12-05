import { memo, type CSSProperties } from 'react';
import { MoreOutlined } from '@ant-design/icons';
import { Handle, Position, useViewportStore, type Node, type NodeProps } from '@xyflow/react';
import { StatusTag, useDwpTheme, statusTokens } from '../../../design-system';
import { useT } from '../../../i18n';
import { formatDuration } from '../../executions/execution-state';
import { useCanvasActions } from './detail/node-actions-context';
import { nodeAriaLabel } from './graph-text';
import { EMPTY_VIEW, secondsUntil, viewDisplay, type NodeView } from './node-state';
import { useSecondTick } from './use-second-tick';
import { useIsFocused, useIsSelected, useNodeView, useRunStore } from './use-run-store';

export type MemberNodeData = {
  label: string;
  /** Position in the layout, for the element id that `aria-activedescendant` points to. */
  index: number;
  critical: boolean;
  enabled: boolean;
  actionMissing: boolean;
  dependsOn: readonly string[];
  dependents: readonly string[];
  /** Edit mode: the card shows the draft (no run state) and its handles can be dragged. */
  editing?: boolean;
  /** Edit mode: the node a keyboard connection starts from. */
  connectSource?: boolean;
  /** Edit mode: the sentence a screen reader gets for the card. */
  editLabel?: string;
  [key: string]: unknown;
};

export type MemberNode = Node<MemberNodeData, 'member'>;

/** Below this zoom a card shrinks to a coloured dot with its icon (docs/design/15 §5.4, LOD). */
export const LOD_ZOOM = 0.45;

export const nodeDomId = (index: number): string => `dwp-dag-node-${index}`;

const isCompact = (state: { transform: readonly [number, number, number] }): boolean =>
  state.transform[2] < LOD_ZOOM;

function stateColor(mode: 'dark' | 'light', view: NodeView): string {
  const display = viewDisplay(view.state);
  const collection = statusTokens[mode][display.kind] as Record<string, { color: string }>;
  return (collection[display.state] ?? collection.Unknown)!.color;
}

/** The text under the state: elapsed time while it runs, countdown while it waits to retry. */
function Clock({ view }: { view: NodeView }) {
  const { t } = useT();
  const now = useSecondTick(
    view.state === 'running' || view.state === 'retrying' || view.state === 'starting',
  );
  if (view.state === 'retrying') {
    const seconds = secondsUntil(view.nextRetryAt, now || Date.now());
    return seconds === null ? null : <span>{t('wsdag.retry.countdown', { s: seconds })}</span>;
  }
  if (view.startedAt !== null && (view.state === 'running' || view.state === 'starting')) {
    return <span>{formatDuration(Math.max(0, (now || Date.now()) - view.startedAt))}</span>;
  }
  if (view.startedAt !== null && view.endedAt !== null) {
    return <span>{formatDuration(Math.max(0, view.endedAt - view.startedAt))}</span>;
  }
  return null;
}

function MemberNodeCard({ id, data }: NodeProps<MemberNode>) {
  const { t } = useT();
  const { mode } = useDwpTheme();
  const store = useRunStore();
  const live = useNodeView(store, id);
  const editing = data.editing === true;
  // While editing the card shows the draft, not the state of the last run.
  const view = editing ? EMPTY_VIEW : live;
  const selected = useIsSelected(store, id);
  const focused = useIsFocused(store, id);
  const compact = useViewportStore(isCompact);
  const canvasActions = useCanvasActions();
  const display = viewDisplay(view.state);
  const color = stateColor(mode, view);
  const style = { '--dwp-dag-state': color } as CSSProperties;
  const attempt =
    view.maxAttempts > 1 && view.attempt > 0
      ? t('wsdag.retry.attempt', { n: view.attempt, max: view.maxAttempts })
      : undefined;
  const ariaLabel =
    data.editLabel ??
    nodeAriaLabel({
      name: data.label,
      view,
      dependsOn: data.dependsOn,
      dependents: data.dependents,
      critical: data.critical,
      enabled: data.enabled,
    });

  return (
    <div
      id={nodeDomId(data.index)}
      role="group"
      aria-roledescription={t('wsdag.canvas.nodeRole')}
      aria-label={ariaLabel}
      aria-current={selected ? 'true' : undefined}
      className="dwp-dag-node"
      data-state={view.state}
      data-selected={selected ? 'true' : undefined}
      data-focused={focused ? 'true' : undefined}
      data-critical={data.critical ? 'true' : undefined}
      data-disabled={data.enabled ? undefined : 'true'}
      data-compact={compact ? 'true' : undefined}
      data-editing={editing ? 'true' : undefined}
      data-connect-source={data.connectSource ? 'true' : undefined}
      data-testid={`dag-node-${id}`}
      style={style}
    >
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={editing}
        className="dwp-dag-handle"
      />
      {compact ? (
        <span className="dwp-dag-dot" aria-hidden="true" />
      ) : (
        <>
          <span className="dwp-dag-title" title={data.label} aria-hidden="true">
            {data.label}
          </span>
          <span className="dwp-dag-state" aria-hidden="true">
            <StatusTag
              kind={display.kind}
              state={display.state}
              label={display.label}
              {...(attempt ? { detail: attempt } : {})}
            />
          </span>
          <span className="dwp-dag-meta" aria-hidden="true">
            <Clock view={view} />
            {view.tolerated ? (
              <span className="dwp-dag-chip">{t('wsdag.node.tolerated')}</span>
            ) : null}
            {view.overridden ? (
              <span className="dwp-dag-chip">{t('wsdag.node.overridden')}</span>
            ) : null}
            {data.enabled ? null : <span className="dwp-dag-chip">{t('wsdag.node.disabled')}</span>}
            {data.actionMissing ? (
              <span className="dwp-dag-chip">{t('wsdag.node.noAction')}</span>
            ) : null}
          </span>
          {canvasActions ? (
            <button
              type="button"
              className="dwp-dag-node-more nodrag nopan"
              tabIndex={-1}
              aria-haspopup="menu"
              aria-label={t('wsdag.action.menuButton', { name: data.label })}
              data-testid={`dag-node-more-${id}`}
              onClick={(event) => {
                event.stopPropagation();
                const box = event.currentTarget.getBoundingClientRect();
                canvasActions.openMenu(id, { x: box.left, y: box.bottom + 4 }, event.currentTarget);
              }}
            >
              <MoreOutlined aria-hidden="true" />
            </button>
          ) : null}
        </>
      )}
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={editing}
        className="dwp-dag-handle"
      />
    </div>
  );
}

export const MemberNodeCardMemo = memo(MemberNodeCard);
