import { useMemo } from 'react';
import { useT } from '../../../i18n';
import { formatDuration } from '../../executions/execution-state';
import { StateBadge } from '../StateBadge';
import { RunControls } from './detail/RunControls';
import { PlanButton } from './plan/PlanButton';
import { PortableMenu } from './portable/PortableMenu';
import { operationLabel, runStatusDisplay } from '../workspace-model';
import { countStates, type RunNodeStore, type StateCounts } from './run-store';
import { useRunHeader, useStoreVersion } from './use-run-store';
import { useSecondTick } from './use-second-tick';

const SUMMARY_ORDER = [
  'succeeded',
  'running',
  'starting',
  'retrying',
  'waiting',
  'failed',
  'blocked',
  'skipped',
  'stopped',
  'idle',
] as const satisfies readonly (keyof StateCounts)[];

/** The run being watched (or the live state) and how its nodes are spread over the states. */
export function RunBar({
  store,
  workspaceId,
  workspaceName,
  labelOf,
}: {
  store: RunNodeStore;
  workspaceId: string;
  workspaceName: string;
  labelOf: (memberId: string) => string;
}) {
  const { t } = useT();
  const header = useRunHeader(store);
  const version = useStoreVersion(store);
  const counts = useMemo(() => {
    void version;
    return countStates(store.allViews().map(([, view]) => view));
  }, [store, version]);
  const active = header?.status === 'in_progress';
  const now = useSecondTick(active);

  const summary = (key: (typeof SUMMARY_ORDER)[number], n: number) => {
    switch (key) {
      case 'succeeded':
        return t('wsdag.run.summary.succeeded', { n });
      case 'running':
        return t('wsdag.run.summary.running', { n });
      case 'starting':
        return t('wsdag.run.summary.starting', { n });
      case 'retrying':
        return t('wsdag.run.summary.retrying', { n });
      case 'waiting':
        return t('wsdag.run.summary.waiting', { n });
      case 'failed':
        return t('wsdag.run.summary.failed', { n });
      case 'blocked':
        return t('wsdag.run.summary.blocked', { n });
      case 'skipped':
        return t('wsdag.run.summary.skipped', { n });
      case 'stopped':
        return t('wsdag.run.summary.stopped', { n });
      case 'idle':
        return t('wsdag.run.summary.idle', { n });
    }
  };

  const parts = SUMMARY_ORDER.filter((key) => counts[key] > 0).map((key) =>
    summary(key, counts[key]),
  );
  const elapsed =
    header === null
      ? null
      : formatDuration(
          Math.max(
            0,
            (header.finishedAt ?? (active ? now || Date.now() : header.startedAt)) -
              header.startedAt,
          ),
        );

  return (
    <div className="dwp-dag-runbar" role="group" aria-label={t('wsdag.run.region')}>
      {header ? (
        <>
          <strong className="dwp-dag-runbar-title">
            {t('wsdag.run.title', {
              id: header.id.slice(0, 8),
              status: runStatusDisplay(header.status).label,
            })}
          </strong>
          <StateBadge display={runStatusDisplay(header.status)} />
          <span>{operationLabel(header.operation)}</span>
          {elapsed && (active || header.finishedAt !== null) ? (
            <span>{t('wsdag.run.elapsed', { time: elapsed })}</span>
          ) : null}
        </>
      ) : (
        <strong className="dwp-dag-runbar-title">{t('wsdag.run.live')}</strong>
      )}
      <span className="dwp-dag-runbar-counts">
        {parts.length > 0 ? parts.join(' · ') : t('wsdag.run.summary.none')}
      </span>
      <RunControls store={store} />
      <PlanButton workspaceId={workspaceId} labelOf={labelOf} />
      <PortableMenu workspaceId={workspaceId} workspaceName={workspaceName} />
    </div>
  );
}
