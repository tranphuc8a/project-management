import { useQuery } from '@tanstack/react-query';
import { Typography } from 'antd';
import { envKeys, listEnvHistory } from '../../api/environments';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { formatTimestamp, historyReasonLabel, MASK, summarizeSnapshot } from './env-model';
import './environments.css';

const HISTORY_LIMIT = 50;

/** Change history of one profile; secrets read as the mask in every snapshot. */
export function HistoryList({ profileId }: { profileId: string }) {
  const history = useQuery({
    queryKey: envKeys.history(profileId, HISTORY_LIMIT),
    queryFn: () => listEnvHistory(profileId, HISTORY_LIMIT),
  });
  return (
    <section className="dwp-env-section" aria-labelledby="env-history-heading">
      <Typography.Title level={3} id="env-history-heading" className="dwp-project-section-title">
        Lịch sử thay đổi
      </Typography.Title>
      {history.isPending ? (
        <LoadingState label="Đang tải lịch sử" />
      ) : history.isError ? (
        <ErrorState
          title="Không tải được lịch sử"
          description={history.error.message}
          onRetry={() => void history.refetch()}
        />
      ) : history.data.length === 0 ? (
        <EmptyState compact title="Chưa có thay đổi nào được ghi" />
      ) : (
        <ul className="dwp-env-history" aria-label="Lịch sử thay đổi">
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
                    <summary>{variables.length} biến tại thời điểm này</summary>
                    <ul className="dwp-env-snapshot">
                      {variables.map((variable) => (
                        <li key={variable.key}>
                          <code>{variable.key}</code>
                          {variable.secret ? ` = ${MASK} (secret)` : ` = ${variable.display}`}
                          {variable.required ? ' · bắt buộc' : ''}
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
