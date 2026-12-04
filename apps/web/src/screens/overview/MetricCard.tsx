import { Tag } from 'antd';
import type { MetricPointDto } from '@dwp/contracts';
import { useT } from '../../i18n';
import { formatTimestamp } from '../environments/env-model';
import { Sparkline } from './Sparkline';
import { formatPercent, metricStatusLabels, reasonSuffix, type MetricView } from './overview-model';

/**
 * One system metric. `live` shows the number; `last-known` shows the stored sample with its time
 * and says the live read failed; `unavailable` shows no number at all, only the reason.
 */
export function MetricCard({
  id,
  label,
  view,
  points,
}: {
  id: string;
  label: string;
  view: MetricView;
  points: readonly MetricPointDto[] | undefined;
}) {
  const { t } = useT();
  return (
    <section
      className="dwp-ov-card"
      aria-labelledby={`${id}-title`}
      data-metric-status={view.status}
    >
      <div className="dwp-ov-card-head">
        <h3 id={`${id}-title`} className="dwp-ov-card-title">
          {label}
        </h3>
        <Tag className={`dwp-ov-metric-tag is-${view.status}`}>
          {metricStatusLabels[view.status]}
        </Tag>
      </div>
      <p className="dwp-ov-metric-value">
        {view.value === null ? (
          <span aria-label={t('overview.metric.noValue', { label })}>—</span>
        ) : (
          formatPercent(view.value)
        )}
      </p>
      {view.status === 'last-known' ? (
        <p className="dwp-ov-note">
          {t('overview.metric.lastKnown', {
            reason: reasonSuffix(view.reason),
            when: formatTimestamp(view.asOf),
          })}
        </p>
      ) : null}
      {view.status === 'unavailable' ? (
        <p className="dwp-ov-note">
          {t('overview.metric.unavailable', {
            reason: view.reason ? t('overview.metric.reasonColon', { reason: view.reason }) : '',
          })}
        </p>
      ) : null}
      {view.status === 'live' ? (
        <p className="dwp-ov-note">
          {t('overview.metric.live', { when: formatTimestamp(view.asOf) })}
        </p>
      ) : null}
      <Sparkline label={label} points={points} />
    </section>
  );
}
