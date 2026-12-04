import { useQuery } from '@tanstack/react-query';
import { Typography } from 'antd';
import { envKeys, listEnvHistory } from '../../api/environments';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
import {
  describeEnvError,
  formatTimestamp,
  historyReasonLabel,
  MASK,
  summarizeSnapshot,
} from './env-model';
import './environments.css';

const HISTORY_LIMIT = 50;

/** Change history of one profile; secrets read as the mask in every snapshot. */
export function HistoryList({ profileId }: { profileId: string }) {
  const { t } = useT();
  const history = useQuery({
    queryKey: envKeys.history(profileId, HISTORY_LIMIT),
    queryFn: () => listEnvHistory(profileId, HISTORY_LIMIT),
  });
  return (
    <section className="dwp-env-section" aria-labelledby="env-history-heading">
      <Typography.Title level={3} id="env-history-heading" className="dwp-project-section-title">
        {t('env.history.heading')}
      </Typography.Title>
      {history.isPending ? (
        <LoadingState label={t('env.history.loading')} />
      ) : history.isError ? (
        <ErrorState
          title={t('env.history.loadFailed')}
          description={describeEnvError(history.error).description}
          onRetry={() => void history.refetch()}
        />
      ) : history.data.length === 0 ? (
        <EmptyState compact title={t('env.history.empty')} />
      ) : (
        <ul className="dwp-env-history" aria-label={t('env.history.listAria')}>
          {history.data.map((entry) => {
            const variables = summarizeSnapshot(entry.snapshot);
            return (
              <li key={entry.id} className="dwp-env-history-item">
                <div className="dwp-env-history-head">
                  <strong>{historyReasonLabel(entry.reason)}</strong>
                  <Typography.Text type="secondary">
                    {formatTimestamp(entry.changedAt)}
                  </Typography.Text>
                </div>
                {variables.length > 0 ? (
                  <details>
                    <summary>{t('env.history.varCount', { n: variables.length })}</summary>
                    <ul className="dwp-env-snapshot">
                      {variables.map((variable) => (
                        <li key={variable.key}>
                          <code>{variable.key}</code>
                          {variable.secret
                            ? t('env.history.secretSuffix', { mask: MASK })
                            : t('env.history.valueSuffix', { value: variable.display })}
                          {variable.required ? t('env.history.requiredSuffix') : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
