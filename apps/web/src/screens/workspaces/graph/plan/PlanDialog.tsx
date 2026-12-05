import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Radio } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { WorkspacePlanOperation } from '@dwp/contracts';
import { planWorkspace, workspaceKeys } from '../../../../api/workspaces';
import { describeError, useT } from '../../../../i18n';
import { formatDuration } from '../../../executions/execution-state';
import { planSkipText, planWarningText, planWaves } from './plan-model';
import './plan.css';

/**
 * "Xem trước": what a run (or stop) of the workspace would do, worked out by the server without
 * starting anything: order and waves, what is left out and why, the time it may take when there
 * is history to say so. Antd's modal keeps the focus inside and closes on Esc; the dialog gives the
 * focus back to the button that opened it, like `ConfirmActionDialog`.
 */
export function PlanDialog({
  workspaceId,
  labelOf,
  onClose,
}: {
  workspaceId: string;
  labelOf: (memberId: string) => string;
  onClose: () => void;
}) {
  const { t } = useT();
  const [operation, setOperation] = useState<WorkspacePlanOperation>('start');
  const [opener] = useState<Element | null>(() => document.activeElement);
  useEffect(
    () => () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    },
    [opener],
  );
  const query = useQuery({
    queryKey: workspaceKeys.plan(workspaceId, operation),
    queryFn: () => planWorkspace(workspaceId, { operation }),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const plan = query.data;
  const waves = plan ? planWaves(plan) : [];
  const failure = query.isError ? describeError(query.error) : null;

  return (
    <Modal
      open
      width="min(720px, calc(100vw - 16px))"
      title={t('wsdag.plan.title')}
      onCancel={onClose}
      mask={{ closable: false }}
      destroyOnHidden
      footer={
        <Button type="primary" autoFocus onClick={onClose}>
          {t('wsdag.plan.close')}
        </Button>
      }
    >
      <div className="dwp-plan" data-testid="dag-plan" aria-busy={query.isFetching}>
        <p className="dwp-plan-muted">{t('wsdag.plan.intro')}</p>
        <div className="dwp-plan-operation">
          <Radio.Group
            optionType="button"
            value={operation}
            aria-label={t('wsdag.plan.operation.label')}
            onChange={(event) => setOperation(event.target.value as WorkspacePlanOperation)}
            options={[
              { value: 'start', label: t('wsdag.plan.operation.start') },
              { value: 'stop', label: t('wsdag.plan.operation.stop') },
            ]}
          />
        </div>

        {query.isLoading ? (
          <p role="status">{t('wsdag.plan.loading')}</p>
        ) : failure ? (
          <Alert
            type="error"
            showIcon
            role="alert"
            title={t('wsdag.plan.error')}
            description={failure.description}
            action={
              <Button size="small" onClick={() => void query.refetch()}>
                {t('wsdag.plan.retry')}
              </Button>
            }
          />
        ) : plan ? (
          <>
            <p className="dwp-plan-summary" data-testid="dag-plan-summary">
              {t('wsdag.plan.summary', { n: plan.steps.length, waves: plan.waves.length })}
            </p>
            {plan.operation === 'start' ? (
              <p className="dwp-plan-muted" data-testid="dag-plan-estimate">
                {plan.estimatedMs !== null
                  ? t('wsdag.plan.estimate.known', { time: formatDuration(plan.estimatedMs) })
                  : plan.steps.length > 0
                    ? t('wsdag.plan.estimate.unknown', { n: plan.unknownEstimates })
                    : null}
              </p>
            ) : (
              <p className="dwp-plan-muted">{t('wsdag.plan.stopNote')}</p>
            )}
            {plan.operation === 'start' ? (
              <p className="dwp-plan-muted">
                {plan.maxConcurrency === null
                  ? t('wsdag.plan.concurrencyUnlimited')
                  : t('wsdag.plan.concurrency', { n: plan.maxConcurrency })}{' '}
                {plan.failurePolicy === 'fail_fast'
                  ? t('wsdag.plan.failFast')
                  : t('wsdag.plan.failContinue')}
              </p>
            ) : null}

            {plan.warnings.length > 0 ? (
              <div className="dwp-plan-warnings" role="note" data-testid="dag-plan-warnings">
                <h3 className="dwp-plan-section-title">{t('wsdag.plan.warningsTitle')}</h3>
                <ul className="dwp-plan-list">
                  {plan.warnings.map((warning, index) => (
                    <li key={`${warning.code}-${warning.memberId ?? ''}-${index}`}>
                      {planWarningText(warning, labelOf)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {waves.length > 0 ? (
              <section aria-labelledby="dwp-plan-waves-title">
                <h3 id="dwp-plan-waves-title" className="dwp-plan-section-title">
                  {t('wsdag.plan.wavesTitle')}
                </h3>
                <ol className="dwp-plan-waves" data-testid="dag-plan-waves">
                  {waves.map((steps, index) => (
                    <li
                      key={index}
                      className="dwp-plan-wave"
                      aria-label={t('wsdag.plan.waveAria', { n: index + 1, count: steps.length })}
                    >
                      <p className="dwp-plan-wave-title" aria-hidden="true">
                        {t('wsdag.plan.wave', { n: index + 1 })}
                      </p>
                      <ul className="dwp-plan-steps">
                        {steps.map((step) => (
                          <li key={step.memberId} className="dwp-plan-step">
                            <span className="dwp-plan-step-name">{labelOf(step.memberId)}</span>
                            <span className="dwp-plan-muted">
                              {t('wsdag.plan.step.layer', { layer: step.layer + 1 })}
                            </span>
                            {plan.operation === 'start' ? (
                              <>
                                <span className="dwp-plan-muted">
                                  {step.estimatedMs === null
                                    ? t('wsdag.plan.step.noEstimate')
                                    : t('wsdag.plan.step.estimate', {
                                        time: formatDuration(step.estimatedMs),
                                      })}
                                </span>
                                {step.maxAttempts > 1 ? (
                                  <span className="dwp-plan-muted">
                                    {t('wsdag.plan.step.attempts', { n: step.maxAttempts })}
                                  </span>
                                ) : null}
                              </>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ol>
              </section>
            ) : null}

            {plan.criticalPath.length > 1 ? (
              <p className="dwp-plan-muted" data-testid="dag-plan-critical">
                {t('wsdag.plan.critical', {
                  path: plan.criticalPath.map((id) => labelOf(id)).join(' → '),
                })}
              </p>
            ) : null}

            {plan.skipped.length > 0 ? (
              <section aria-labelledby="dwp-plan-skipped-title">
                <h3 id="dwp-plan-skipped-title" className="dwp-plan-section-title">
                  {t('wsdag.plan.skippedTitle', { n: plan.skipped.length })}
                </h3>
                <ul className="dwp-plan-list" data-testid="dag-plan-skipped">
                  {plan.skipped.map((item) => (
                    <li key={item.memberId}>
                      <span className="dwp-plan-step-name">{labelOf(item.memberId)}</span>
                      <span className="dwp-plan-muted"> · {planSkipText(item.reason)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
