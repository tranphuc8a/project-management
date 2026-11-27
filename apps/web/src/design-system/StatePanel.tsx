import { Alert, Empty, Result, Skeleton, Typography } from 'antd';
import type { ReactNode } from 'react';

export type EmptyStateProps = {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
};

export function EmptyState({ title, description, action, compact = false }: EmptyStateProps) {
  return (
    <div
      className={compact ? 'dwp-state-panel dwp-state-panel-compact' : 'dwp-state-panel'}
      role="status"
    >
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={
          <div className="dwp-state-copy">
            <Typography.Text strong>{title}</Typography.Text>
            {description ? (
              <Typography.Paragraph type="secondary">{description}</Typography.Paragraph>
            ) : null}
            {action ? <div className="dwp-state-action">{action}</div> : null}
          </div>
        }
      />
    </div>
  );
}

export type ErrorStateProps = {
  title: string;
  description: ReactNode;
  code?: string;
  onRetry?: () => void;
  retryLabel?: string;
};

export function ErrorState({
  title,
  description,
  code,
  onRetry,
  retryLabel = 'Thử lại',
}: ErrorStateProps) {
  return (
    <Result
      className="dwp-error-state"
      status="error"
      title={title}
      subTitle={
        <>
          <span>{description}</span>
          {code ? <code className="dwp-error-code">{code}</code> : null}
        </>
      }
      extra={
        onRetry ? (
          <button className="dwp-text-action" type="button" onClick={onRetry}>
            {retryLabel}
          </button>
        ) : undefined
      }
      role="alert"
    />
  );
}

export function LoadingState({ label = 'Đang tải…' }: { label?: string }) {
  return (
    <div className="dwp-loading-state" aria-busy="true" aria-live="polite">
      <span className="dwp-visually-hidden">{label}</span>
      <Skeleton active title={{ width: '28%' }} paragraph={{ rows: 2, width: ['75%', '52%'] }} />
    </div>
  );
}

export function InlineError({
  title,
  description,
  onRetry,
}: {
  title: string;
  description: string;
  onRetry?: () => void;
}) {
  return (
    <Alert
      type="error"
      showIcon
      message={title}
      description={description}
      action={
        onRetry ? (
          <button className="dwp-text-action" type="button" onClick={onRetry}>
            Thử lại
          </button>
        ) : undefined
      }
      role="alert"
    />
  );
}
