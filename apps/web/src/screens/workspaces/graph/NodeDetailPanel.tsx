import { Button } from 'antd';
import { CloseOutlined, LinkOutlined, ProjectOutlined } from '@ant-design/icons';
import { useT } from '../../../i18n';
import { navigateTo } from '../../../shell/navigation';
import { formatDuration, formatTimestamp } from '../../executions/execution-state';
import { executionPath } from '../../executions/ExecutionRow';
import { StateBadge } from '../StateBadge';
import { conditionBetween, type GraphModel, type GraphNodeModel } from './graph-model';
import { conditionLabel } from './graph-text';
import { nodeReasonText, viewDisplay } from './node-state';
import type { RunNodeStore } from './run-store';
import { useNodeView } from './use-run-store';
import { useSecondTick } from './use-second-tick';

/** Compact detail of one node (status, times, attempts, links); full actions come with FB-D5. */
export function NodeDetailPanel({
  store,
  model,
  nodeId,
  onClose,
}: {
  store: RunNodeStore;
  model: GraphModel;
  nodeId: string | null;
  onClose: () => void;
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
  return <Detail store={store} model={model} node={node} onClose={onClose} />;
}

function Detail({
  store,
  model,
  node,
  onClose,
}: {
  store: RunNodeStore;
  model: GraphModel;
  node: GraphNodeModel;
  onClose: () => void;
}) {
  const { t } = useT();
  const view = useNodeView(store, node.id);
  const display = viewDisplay(view.state);
  const ticking =
    view.state === 'running' || view.state === 'starting' || view.state === 'retrying';
  const now = useSecondTick(ticking) || Date.now();
  const nameOf = (id: string) => model.nodes.find((candidate) => candidate.id === id)?.label ?? id;
  const reason = nodeReasonText(view);
  const duration =
    view.startedAt === null
      ? null
      : formatDuration(Math.max(0, (view.endedAt ?? now) - view.startedAt));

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
    <aside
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
              {t('wsdag.retry.attempt', { n: view.attempt, max: view.maxAttempts })}
              {view.state === 'retrying' && view.nextRetryAt !== null
                ? ` · ${t('wsdag.retry.countdown', {
                    s: Math.max(0, Math.ceil((view.nextRetryAt - now) / 1000)),
                  })}`
                : ''}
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
            <dt>{t('wsdag.detail.duration')}</dt>
            <dd>{duration}</dd>
          </div>
        ) : null}
        {view.blockedBy.length > 0
          ? links(t('wsdag.detail.blockedBy'), view.blockedBy, null)
          : null}
        {links(t('wsdag.detail.dependsOn'), model.dependsOn.get(node.id) ?? [], 'dependency')}
        {links(t('wsdag.detail.dependents'), model.dependents.get(node.id) ?? [], 'dependent')}
      </dl>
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
