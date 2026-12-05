import {
  Suspense,
  lazy,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { Alert, Button } from 'antd';
import {
  CloseOutlined,
  EditOutlined,
  LinkOutlined,
  MoreOutlined,
  ProjectOutlined,
} from '@ant-design/icons';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { WorkspaceMemberDto, WorkspaceNodeDetailDto } from '@dwp/contracts';
import { getWorkspaceNode, workspaceKeys } from '../../../../api/workspaces';
import {
  InlineError,
  LoadingState,
  TabStrip,
  statusTokens,
  useDwpTheme,
} from '../../../../design-system';
import { useT } from '../../../../i18n';
import { navigateTo } from '../../../../shell/navigation';
import { formatDuration, formatTimestamp } from '../../../executions/execution-state';
import { executionPath } from '../../../executions/ExecutionRow';
import { StateBadge } from '../../StateBadge';
import { conditionBetween, type GraphModel, type GraphNodeModel } from '../graph-model';
import { conditionLabel } from '../graph-text';
import { nodeReasonText, secondsUntil, viewDisplay, type NodeView } from '../node-state';
import type { RunNodeStore } from '../run-store';
import { useNodeView, useRunHeader } from '../use-run-store';
import { useSecondTick } from '../use-second-tick';
import { contextFromView } from './action-context';
import {
  attemptProgress,
  attemptRows,
  describeRetryPolicy,
  scheduleText,
  waitedMs,
} from './attempts';
import { commandLabel, disabledText } from './command-text';
import { nodeCommands, primaryCommands, type CommandItem } from './node-actions';
import { useNodeActions } from './node-actions-context';
import './detail.css';

// The chunk of the log viewer (output viewer, xterm) loads only when the Log tab opens.
const NodeLog = lazy(() => import('./NodeLog'));

/** Detail of one node: state and times, retry policy and progress, attempts, log and actions. */
export function NodeDetailPanel({
  store,
  model,
  nodeId,
  onClose,
  onEditNode,
}: {
  store: RunNodeStore;
  model: GraphModel;
  nodeId: string | null;
  onClose: () => void;
  /** Opens the node in the Edit mode; `reason` says why that is not possible right now. */
  onEditNode?: { open: (id: string) => void; reason: 'busy' | 'narrow' | null } | undefined;
}) {
  const { t } = useT();
  const node =
    nodeId === null ? undefined : model.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) {
    return (
      <aside className="dwp-dag-detail" aria-label={t('wsdag.detail.region')}>
        <p className="dwp-dag-detail-empty">{t('wsdag.detail.empty')}</p>
        <p className="dwp-dag-detail-hint">{t('wsdag.detail.emptyHint')}</p>
      </aside>
    );
  }
  return (
    <Detail store={store} model={model} node={node} onClose={onClose} onEditNode={onEditNode} />
  );
}

const NARROW = 768;

/** Colour of an attempt's left edge, from the shared status tokens (the state is also in words). */
function attemptColor(mode: 'dark' | 'light', state: string): string {
  const execution = statusTokens[mode].execution as Record<string, { color: string }>;
  const key =
    state === 'succeeded'
      ? 'Succeeded'
      : state === 'failed' || state === 'timed_out'
        ? 'Failed'
        : state === 'running'
          ? 'Running'
          : 'Cancelled';
  return (execution[key] ?? execution.Failed)!.color;
}

function Detail({
  store,
  model,
  node,
  onClose,
  onEditNode,
}: {
  store: RunNodeStore;
  model: GraphModel;
  node: GraphNodeModel;
  onClose: () => void;
  onEditNode: { open: (id: string) => void; reason: 'busy' | 'narrow' | null } | undefined;
}) {
  const { t } = useT();
  const actions = useNodeActions();
  const view = useNodeView(store, node.id);
  const header = useRunHeader(store);
  const [tab, setTab] = useState('overview');
  const rootRef = useRef<HTMLElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const member = actions?.memberOf(node.id);

  // On a narrow screen the panel sits under the canvas: bring it into view when a node is chosen.
  useEffect(() => {
    if (window.innerWidth < NARROW) {
      rootRef.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [node.id]);

  const ctx = useMemo(
    () => (actions ? contextFromView(view, header, actions.contextInput(node.id)) : null),
    // `actions` changes with the latest/active run ids the context depends on.
    [actions, view, header, node.id],
  );
  const items = useMemo(() => (ctx ? nodeCommands(ctx) : []), [ctx]);
  const primary = primaryCommands(items);
  const blocked = [...new Set(primary.flatMap((item) => (item.reason ? [item.reason] : [])))];
  const failure = actions?.error && actions.error.nodeId === node.id ? actions.error.failure : null;

  const runId = header?.id ?? null;
  const attemptsOn = actions !== null && runId !== null && view.source === 'run';
  const detail = useQuery({
    queryKey: workspaceKeys.node(actions?.workspaceId ?? '', runId ?? '', node.id),
    queryFn: () => getWorkspaceNode(actions!.workspaceId, runId!, node.id),
    enabled: attemptsOn && tab === 'attempts',
    placeholderData: keepPreviousData,
  });
  // Refetch when the node moved (a new attempt, a new state), not on a timer.
  const firstUpdate = useRef(true);
  useEffect(() => {
    if (firstUpdate.current) {
      firstUpdate.current = false;
      return;
    }
    if (attemptsOn && tab === 'attempts') void detail.refetch();
  }, [view.updatedAt]);

  const open = (event: { currentTarget: HTMLElement }) => {
    if (!ctx || !actions) return;
    const box = event.currentTarget.getBoundingClientRect();
    actions.openMenu(node.id, ctx, { x: box.left, y: box.bottom + 4 }, event.currentTarget);
  };

  return (
    <aside
      ref={rootRef}
      className="dwp-dag-detail"
      aria-label={t('wsdag.detail.region')}
      data-testid="dag-detail"
    >
      <div className="dwp-dag-detail-head">
        <h3 className="dwp-dag-detail-title">{node.label}</h3>
        <Button
          type="text"
          size="small"
          icon={<CloseOutlined aria-hidden="true" />}
          aria-label={t('wsdag.detail.close')}
          onClick={onClose}
        />
      </div>

      <div
        className="dwp-dag-detail-actions"
        role="group"
        aria-label={t('wsdag.detail.actionsLabel')}
      >
        {primary.map((item) => (
          <ActionButton
            key={item.command}
            item={item}
            busy={actions?.pendingKey === `${item.command}:${node.id}`}
            onClick={() => ctx && actions?.request(item.command, node.id, ctx)}
          />
        ))}
        <Button
          ref={moreRef}
          icon={<MoreOutlined aria-hidden="true" />}
          aria-haspopup="menu"
          disabled={!ctx}
          onClick={open}
          data-testid="dag-detail-more"
        >
          {t('wsdag.detail.moreActions')}
        </Button>
      </div>
      {blocked.length > 0 ? (
        <p className="dwp-dag-detail-hint" data-testid="dag-detail-unavailable">
          {blocked.map((reason) => disabledText(reason)).join(' · ')}
        </p>
      ) : null}
      {failure ? (
        <Alert
          type="error"
          showIcon
          closable
          role="alert"
          title={failure.title}
          description={failure.description}
          onClose={() => actions?.dismissError()}
          data-testid="dag-detail-error"
        />
      ) : null}

      <TabStrip
        label={t('wsdag.detail.tabsLabel')}
        idPrefix="dag-detail-tab"
        active={tab}
        onChange={setTab}
        overflow="wrap"
        tabs={[
          {
            key: 'overview',
            label: t('wsdag.detail.tab.overview'),
            render: () => (
              <Overview store={store} model={model} node={node} view={view} member={member} />
            ),
          },
          {
            key: 'attempts',
            label: t('wsdag.detail.tab.attempts'),
            render: () => (
              <Attempts
                enabled={attemptsOn}
                loading={detail.isPending && attemptsOn}
                failed={detail.isError}
                data={detail.data}
                onRetry={() => void detail.refetch()}
                view={view}
              />
            ),
          },
          {
            key: 'config',
            label: t('wsdag.detail.tab.config'),
            render: () => <Config node={node} member={member} onEditNode={onEditNode} />,
          },
          {
            key: 'log',
            label: t('wsdag.detail.tab.log'),
            render: () =>
              tab === 'log' ? (
                <Suspense fallback={<LoadingState label={t('wsdag.detail.log.loading')} />}>
                  <NodeLog
                    executionId={view.executionId}
                    live={view.state === 'running' || view.state === 'starting'}
                    name={node.label}
                  />
                </Suspense>
              ) : null,
          },
        ]}
      />

      <div className="dwp-dag-detail-actions">
        <Button
          icon={<LinkOutlined aria-hidden="true" />}
          disabled={view.executionId === null}
          aria-label={t('wsdag.detail.openOutputAria', { name: node.label })}
          onClick={() => view.executionId !== null && navigateTo(executionPath(view.executionId))}
        >
          {t('wsdag.detail.openOutput')}
        </Button>
        <Button
          icon={<ProjectOutlined aria-hidden="true" />}
          aria-label={t('wsdag.detail.openProjectAria', { name: node.label })}
          onClick={() => navigateTo(`/projects/${encodeURIComponent(node.projectId)}`)}
        >
          {t('wsdag.detail.openProject')}
        </Button>
      </div>
      {view.executionId === null ? (
        <p className="dwp-dag-detail-hint">{t('wsdag.detail.noOutput')}</p>
      ) : null}
    </aside>
  );
}

function ActionButton({
  item,
  busy,
  onClick,
}: {
  item: CommandItem;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type={item.command === 'retry' || item.command === 'retry_now' ? 'primary' : 'default'}
      danger={item.danger}
      loading={busy}
      disabled={!item.enabled}
      data-command={item.command}
      onClick={onClick}
    >
      {commandLabel(item)}
    </Button>
  );
}

// --- Overview ------------------------------------------------------------------------------------

function Overview({
  store,
  model,
  node,
  view,
  member,
}: {
  store: RunNodeStore;
  model: GraphModel;
  node: GraphNodeModel;
  view: NodeView;
  member: WorkspaceMemberDto | undefined;
}) {
  const { t } = useT();
  const header = useRunHeader(store);
  const display = viewDisplay(view.state);
  const ticking =
    view.state === 'running' ||
    view.state === 'starting' ||
    view.state === 'retrying' ||
    view.state === 'pending' ||
    view.state === 'queued';
  const now = useSecondTick(ticking) || Date.now();
  const nameOf = (id: string) => model.nodes.find((candidate) => candidate.id === id)?.label ?? id;
  const reason = nodeReasonText(view);
  const duration =
    view.startedAt === null
      ? null
      : formatDuration(Math.max(0, (view.endedAt ?? now) - view.startedAt));
  const running = view.endedAt === null && view.startedAt !== null;
  const waiting = view.source === 'run' && view.startedAt === null && header !== null;
  const waited =
    view.source === 'run' && header !== null ? waitedMs(header.startedAt, view.startedAt) : null;
  const countdown = view.state === 'retrying' ? secondsUntil(view.nextRetryAt, now) : null;
  const progress = attemptProgress(view.attempt, view.maxAttempts);
  const policy = member?.retry ?? null;
  const schedule = scheduleText(policy);

  const links = (
    title: string,
    ids: readonly string[],
    withCondition: 'dependency' | 'dependent' | null,
  ) => (
    <div className="dwp-dag-detail-row">
      <dt>{title}</dt>
      <dd>
        {ids.length === 0 ? (
          t('wsdag.detail.none')
        ) : (
          <ul className="dwp-dag-detail-links">
            {ids.map((id) => {
              const condition =
                withCondition === 'dependency'
                  ? conditionBetween(model, id, node.id)
                  : withCondition === 'dependent'
                    ? conditionBetween(model, node.id, id)
                    : null;
              return (
                <li key={id}>
                  <Button
                    type="link"
                    size="small"
                    aria-label={t('wsdag.detail.jump', { name: nameOf(id) })}
                    onClick={() => {
                      store.focus(id);
                      store.select(id);
                    }}
                  >
                    {nameOf(id)}
                  </Button>
                  {condition && condition !== 'on_ready' ? (
                    <span className="dwp-dag-detail-cond"> ({conditionLabel(condition)})</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </dd>
    </div>
  );

  return (
    <dl className="dwp-dag-detail-list">
      <div className="dwp-dag-detail-row">
        <dt>{t('wsdag.detail.state')}</dt>
        <dd>
          <StateBadge display={display} />
          <span className="dwp-dag-detail-source">
            {view.source === 'run'
              ? t('wsdag.detail.source.run')
              : view.source === 'live'
                ? t('wsdag.detail.source.live')
                : t('wsdag.detail.source.none')}
          </span>
          {view.tolerated ? (
            <span className="dwp-dag-detail-source"> · {t('wsdag.node.tolerated')}</span>
          ) : null}
          {view.overridden ? (
            <span className="dwp-dag-detail-source"> · {t('wsdag.node.overridden')}</span>
          ) : null}
        </dd>
      </div>
      {reason ? (
        <div className="dwp-dag-detail-row">
          <dt>{t('wsdag.detail.reason')}</dt>
          <dd>{reason}</dd>
        </div>
      ) : null}
      {view.maxAttempts > 1 || view.attempt > 1 ? (
        <div className="dwp-dag-detail-row">
          <dt>{t('wsdag.detail.attempts')}</dt>
          <dd>
            <progress
              className="dwp-dag-progress"
              value={progress.used}
              max={progress.max}
              aria-label={t('wsdag.detail.retryProgress', {
                used: progress.used,
                max: progress.max,
              })}
            />
            <span>
              {t('wsdag.detail.retryProgress', { used: progress.used, max: progress.max })}
            </span>
            {countdown !== null ? (
              <span data-testid="dag-detail-countdown">
                {' · '}
                {t('wsdag.detail.retryNext', { s: countdown })}
              </span>
            ) : null}
          </dd>
        </div>
      ) : null}
      {member ? (
        <div className="dwp-dag-detail-row">
          <dt>{t('wsdag.detail.retryPolicy')}</dt>
          <dd>
            <span data-testid="dag-detail-policy">{describeRetryPolicy(policy)}</span>
            {schedule ? (
              <span className="dwp-dag-detail-hint">
                {' '}
                {t('wsdag.detail.retrySchedule', { list: schedule })}
              </span>
            ) : null}
          </dd>
        </div>
      ) : null}
      {member ? (
        <div className="dwp-dag-detail-row">
          <dt>{t('wsdag.detail.timeout')}</dt>
          <dd>
            {member.timeoutMs === null
              ? t('wsdag.detail.timeout.default')
              : formatDuration(member.timeoutMs)}
            {' · '}
            {member.onError === 'continue'
              ? t('wsdag.detail.onError.continue')
              : t('wsdag.detail.onError.fail')}
          </dd>
        </div>
      ) : null}
      <div className="dwp-dag-detail-row">
        <dt>{t('wsdag.detail.started')}</dt>
        <dd>
          {view.startedAt === null ? t('wsdag.detail.never') : formatTimestamp(view.startedAt)}
        </dd>
      </div>
      <div className="dwp-dag-detail-row">
        <dt>{t('wsdag.detail.ended')}</dt>
        <dd>{view.endedAt === null ? t('wsdag.detail.never') : formatTimestamp(view.endedAt)}</dd>
      </div>
      {duration ? (
        <div className="dwp-dag-detail-row">
          <dt>{running ? t('wsdag.detail.running') : t('wsdag.detail.duration')}</dt>
          <dd>{duration}</dd>
        </div>
      ) : null}
      {waiting && header ? (
        <div className="dwp-dag-detail-row">
          <dt>{t('wsdag.detail.waiting')}</dt>
          <dd>{formatDuration(Math.max(0, now - header.startedAt))}</dd>
        </div>
      ) : waited !== null ? (
        <div className="dwp-dag-detail-row">
          <dt>{t('wsdag.detail.waited')}</dt>
          <dd>{formatDuration(waited)}</dd>
        </div>
      ) : null}
      {view.blockedBy.length > 0 ? links(t('wsdag.detail.blockedBy'), view.blockedBy, null) : null}
      {links(t('wsdag.detail.dependsOn'), model.dependsOn.get(node.id) ?? [], 'dependency')}
      {links(t('wsdag.detail.dependents'), model.dependents.get(node.id) ?? [], 'dependent')}
    </dl>
  );
}

// --- Config --------------------------------------------------------------------------------------

/** What the node is configured with, read-only here; the Edit mode changes it. */
function Config({
  node,
  member,
  onEditNode,
}: {
  node: GraphNodeModel;
  member: WorkspaceMemberDto | undefined;
  onEditNode: { open: (id: string) => void; reason: 'busy' | 'narrow' | null } | undefined;
}) {
  const { t } = useT();
  const policy = member?.retry ?? null;
  const schedule = scheduleText(policy);
  const reasonId = useId();
  const lockedText =
    onEditNode?.reason === 'busy'
      ? t('wsdag.edit.mode.lockedBusy')
      : onEditNode?.reason === 'narrow'
        ? t('wsdag.edit.mode.lockedNarrow')
        : null;
  return (
    <div data-testid="dag-detail-config">
      <p className="dwp-dag-detail-hint">{t('wsdag.detail.config.hint')}</p>
      <dl className="dwp-dag-detail-list">
        <div className="dwp-dag-detail-row">
          <dt>{t('wsdag.detail.config.label')}</dt>
          <dd>{member?.label ?? t('wsdag.detail.config.labelDefault')}</dd>
        </div>
        {member ? (
          <div className="dwp-dag-detail-row">
            <dt>{t('wsdag.detail.config.readiness')}</dt>
            <dd>
              {member.readiness === 'succeeded'
                ? t('ws.readiness.option.succeeded')
                : t('ws.readiness.option.running')}
            </dd>
          </div>
        ) : null}
        {member ? (
          <div className="dwp-dag-detail-row">
            <dt>{t('wsdag.detail.timeout')}</dt>
            <dd>
              {member.timeoutMs === null
                ? t('wsdag.detail.timeout.default')
                : formatDuration(member.timeoutMs)}
              {' · '}
              {member.onError === 'continue'
                ? t('wsdag.detail.onError.continue')
                : t('wsdag.detail.onError.fail')}
            </dd>
          </div>
        ) : null}
        {member ? (
          <div className="dwp-dag-detail-row">
            <dt>{t('wsdag.detail.retryPolicy')}</dt>
            <dd>
              {describeRetryPolicy(policy)}
              {schedule ? (
                <span className="dwp-dag-detail-hint">
                  {' '}
                  {t('wsdag.detail.retrySchedule', { list: schedule })}
                </span>
              ) : null}
            </dd>
          </div>
        ) : null}
        <div className="dwp-dag-detail-row">
          <dt>{t('wsdag.detail.config.state')}</dt>
          <dd>
            {node.enabled
              ? t('wsdag.detail.config.enabledOn')
              : t('wsdag.detail.config.enabledOff')}
          </dd>
        </div>
      </dl>
      {onEditNode ? (
        <>
          <Button
            icon={<EditOutlined aria-hidden="true" />}
            disabled={onEditNode.reason !== null}
            aria-describedby={lockedText ? reasonId : undefined}
            onClick={() => onEditNode.open(node.id)}
            data-testid="dag-detail-edit-node"
          >
            {t('wsdag.detail.config.edit')}
          </Button>
          {lockedText ? (
            <p id={reasonId} className="dwp-dag-detail-hint">
              {lockedText}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

// --- Attempts ------------------------------------------------------------------------------------

function Attempts({
  enabled,
  loading,
  failed,
  data,
  onRetry,
  view,
}: {
  enabled: boolean;
  loading: boolean;
  failed: boolean;
  data: WorkspaceNodeDetailDto | undefined;
  onRetry: () => void;
  view: NodeView;
}) {
  const { t } = useT();
  const { mode } = useDwpTheme();
  const now = useSecondTick(view.state === 'running') || Date.now();
  const rows = useMemo(() => attemptRows(data?.attempts ?? [], now), [data, now]);
  if (!enabled) return <p className="dwp-dag-detail-hint">{t('wsdag.detail.attempts.noRun')}</p>;
  if (loading) return <LoadingState label={t('wsdag.detail.attempts.loading')} />;
  if (failed && !data) {
    return (
      <InlineError
        title={t('wsdag.detail.attempts.error')}
        description={t('wsdag.detail.attempts.errorHint')}
        onRetry={onRetry}
      />
    );
  }
  return (
    <div className="dwp-dag-attempts">
      {rows.length === 0 ? (
        <p className="dwp-dag-detail-hint">{t('wsdag.detail.attempts.empty')}</p>
      ) : (
        <ol className="dwp-dag-attempt-list" aria-label={t('wsdag.detail.attempts.title')}>
          {rows.map((row) => (
            <li
              key={row.attempt}
              className="dwp-dag-attempt"
              data-state={row.state}
              style={{ '--dwp-dag-state': attemptColor(mode, row.state) } as CSSProperties}
            >
              <div className="dwp-dag-attempt-head">
                <strong>{t('wsdag.detail.attempts.n', { n: row.attempt })}</strong>
                <span className="dwp-dag-attempt-state">{row.stateLabel}</span>
                <span>{row.duration}</span>
              </div>
              <div className="dwp-dag-detail-hint">
                {t('wsdag.detail.attempts.exit', { code: row.exit })} · {row.started}
                {row.ended === '—' ? '' : ` → ${row.ended}`}
              </div>
              {row.reason ? <div className="dwp-dag-attempt-reason">{row.reason}</div> : null}
              {row.executionId ? (
                <Button
                  type="link"
                  size="small"
                  aria-label={t('wsdag.detail.attempts.openAria', { n: row.attempt })}
                  onClick={() => navigateTo(executionPath(row.executionId as string))}
                >
                  {t('wsdag.detail.attempts.open')}
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {data && data.adHoc.length > 0 ? (
        <>
          <h4 className="dwp-dag-detail-subtitle">{t('wsdag.detail.adhoc.title')}</h4>
          <ul className="dwp-dag-attempt-list" aria-label={t('wsdag.detail.adhoc.title')}>
            {data.adHoc.map((entry) => (
              <li key={entry.executionId} className="dwp-dag-attempt">
                <div className="dwp-dag-attempt-head">
                  <strong>{entry.actionName ?? entry.actionId}</strong>
                  <span>{entry.state}</span>
                </div>
                <Button
                  type="link"
                  size="small"
                  onClick={() => navigateTo(executionPath(entry.executionId))}
                >
                  {t('wsdag.detail.attempts.open')}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
