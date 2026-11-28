import { Tag } from 'antd';
import type { MetricPointDto } from '@dwp/contracts';
import { formatTimestamp } from '../environments/env-model';
import { Sparkline } from './Sparkline';
import { formatPercent, metricStatusLabels, type MetricView } from './overview-model';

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
          <span aria-label={`${label}: không có số liệu`}>—</span>
        ) : (
          formatPercent(view.value)
        )}
      </p>
      {view.status === 'last-known' ? (
        <p className="dwp-ov-note">
          Không đọc được lúc này{view.reason ? ` (${view.reason})` : ''}. Đây là mẫu đọc lúc{' '}
          {formatTimestamp(view.asOf)}, không phải số hiện tại.
        </p>
      ) : null}
      {view.status === 'unavailable' ? (
        <p className="dwp-ov-note">
          Không đọc được{view.reason ? `: ${view.reason}` : ''}. Chưa có mẫu nào đã lưu, nên không
          hiển thị số.
        </p>
      ) : null}
      {view.status === 'live' ? (
        <p className="dwp-ov-note">Đọc lúc {formatTimestamp(view.asOf)}.</p>
      ) : null}
      <Sparkline label={label} points={points} />
    </section>
  );
}
