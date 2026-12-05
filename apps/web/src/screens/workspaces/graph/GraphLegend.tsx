import { useId } from 'react';
import { useT } from '../../../i18n';
import { StateBadge } from '../StateBadge';
import { EDGE_CONDITIONS } from './graph-model';
import { conditionHint, conditionLabel } from './graph-text';
import { viewDisplay, type NodeVisualState } from './node-state';

const STATES: readonly NodeVisualState[] = [
  'idle',
  'pending',
  'queued',
  'starting',
  'running',
  'succeeded',
  'failed',
  'retrying',
  'blocked',
  'skipped',
  'stopping',
  'stopped',
  'unconfigured',
];

/** What the colours, icons and line styles mean (never colour alone: each has a word). */
export function GraphLegend() {
  const { t } = useT();
  const id = useId();
  return (
    <details className="dwp-dag-legend">
      <summary>{t('wsdag.legend.title')}</summary>
      <div className="dwp-dag-legend-body">
        <section aria-labelledby={`${id}-states`}>
          <h4 id={`${id}-states`} className="dwp-dag-legend-heading">
            {t('wsdag.legend.states')}
          </h4>
          <ul className="dwp-dag-legend-states">
            {STATES.map((state) => (
              <li key={state}>
                <StateBadge display={viewDisplay(state)} />
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby={`${id}-edges`}>
          <h4 id={`${id}-edges`} className="dwp-dag-legend-heading">
            {t('wsdag.legend.edges')}
          </h4>
          <ul className="dwp-dag-legend-edges">
            {EDGE_CONDITIONS.map((condition) => (
              <li key={condition}>
                <svg
                  className={`dwp-dag-legend-line dwp-dag-legend-line--${condition}`}
                  viewBox="0 0 48 8"
                  aria-hidden="true"
                  focusable="false"
                >
                  <line x1="1" y1="4" x2="47" y2="4" />
                </svg>
                <strong>{conditionLabel(condition)}</strong>
                <span className="dwp-dag-legend-hint">{conditionHint(condition)}</span>
              </li>
            ))}
          </ul>
          <p className="dwp-dag-legend-hint">{t('wsdag.legend.critical')}</p>
        </section>
      </div>
    </details>
  );
}
