import type { MetricPointDto } from '@dwp/contracts';
import { useT } from '../../i18n';
import { describeSeries, sparkline } from './overview-model';

const WIDTH = 160;
const HEIGHT = 36;

/**
 * Tiny dependency-free line chart for a 0–100 % metric. The drawing is decorative; the text
 * alternative states the number of samples and the range. No point, no line.
 */
export function Sparkline({
  label,
  points,
}: {
  label: string;
  points: readonly MetricPointDto[] | undefined;
}) {
  const { t } = useT();
  const geometry = sparkline(points ?? [], { width: WIDTH, height: HEIGHT });
  const description = describeSeries(label, points);
  if (geometry.count === 0) {
    return <p className="dwp-ov-nodata">{t('overview.spark.empty')}</p>;
  }
  return (
    <svg
      className="dwp-ov-spark"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={description}
    >
      <line x1="0" y1={HEIGHT - 1} x2={WIDTH} y2={HEIGHT - 1} className="dwp-ov-spark-base" />
      {geometry.area ? <path d={geometry.area} className="dwp-ov-spark-area" /> : null}
      <path d={geometry.path} className="dwp-ov-spark-line" fill="none" />
      {geometry.last ? (
        <circle cx={geometry.last.x} cy={geometry.last.y} r="2.5" className="dwp-ov-spark-dot" />
      ) : null}
    </svg>
  );
}
