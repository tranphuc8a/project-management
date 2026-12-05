import { useMemo } from 'react';
import { Alert, Table, Tag, Typography, type TableColumnsType } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { envKeys, previewActionEnv } from '../../api/environments';
import { EmptyState, ErrorState, LoadingState, TruncatedText } from '../../design-system';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import { useT } from '../../i18n';
import { describeEnvError, MASK, precedenceText, previewRows, type PreviewRow } from './env-model';
import './environments.css';

function Flags({ row }: { row: PreviewRow }) {
  const { t } = useT();
  return (
    <span className="dwp-pp-badges">
      {row.missing ? <Tag className="dwp-env-tag-missing">{t('env.preview.missing')}</Tag> : null}
      {row.required ? <Tag>{t('env.preview.required')}</Tag> : null}
      {row.secret ? <Tag>{t('env.preview.secret')}</Tag> : null}
    </span>
  );
}

function ValueText({ row, narrow = false }: { row: PreviewRow; narrow?: boolean }) {
  const { t } = useT();
  if (row.missing) {
    return <Typography.Text type="secondary">{t('env.preview.noValue')}</Typography.Text>;
  }
  return (
    <TruncatedText
      className="dwp-env-preview-value"
      text={row.secret ? MASK : row.value}
      lines={narrow ? 2 : 1}
      mono
    />
  );
}

/** Masked resolved variables of one action, each with the layer that won, and what is missing. */
export function EnvPreview({ actionId, actionLabel }: { actionId: string; actionLabel: string }) {
  const { t } = useT();
  const narrow = useNarrowViewport();
  const preview = useQuery({
    queryKey: envKeys.preview(actionId, null),
    queryFn: () => previewActionEnv(actionId),
  });
  const rows = useMemo(() => (preview.data ? previewRows(preview.data) : []), [preview.data]);

  if (preview.isPending) return <LoadingState label={t('env.preview.resolving')} />;
  if (preview.isError) {
    return (
      <ErrorState
        title={t('env.preview.failed')}
        description={describeEnvError(preview.error).description}
        onRetry={() => void preview.refetch()}
      />
    );
  }
  const data = preview.data;
  const columns: TableColumnsType<PreviewRow> = [
    {
      title: t('env.preview.colVar'),
      key: 'key',
      width: '24%',
      render: (_v, row) => <TruncatedText text={row.key} mono />,
    },
    {
      title: t('env.preview.colValue'),
      key: 'value',
      width: '28%',
      render: (_v, row) => <ValueText row={row} />,
    },
    { title: t('env.preview.colSource'), key: 'source', render: (_v, row) => row.sourceText },
    {
      title: t('env.preview.colNotes'),
      key: 'flags',
      width: '22%',
      render: (_v, row) => <Flags row={row} />,
    },
  ];

  return (
    <div className="dwp-env-preview" aria-label={t('env.preview.aria', { label: actionLabel })}>
      {data.missingRequired.length > 0 ? (
        <Alert
          type="error"
          showIcon
          title={t('env.preview.missingTitle', { n: data.missingRequired.length })}
          description={
            <>
              {t('env.preview.missingBody')}{' '}
              {data.missingRequired.map((key, index) => (
                <span key={key}>
                  {index > 0 ? ', ' : ''}
                  <code>{key}</code>
                </span>
              ))}
              .
            </>
          }
          role="alert"
        />
      ) : (
        <Alert type="success" showIcon title={t('env.preview.noneMissing')} role="status" />
      )}
      {data.warnings.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          title={t('env.preview.warnings')}
          description={
            <ul className="dwp-env-warnings">
              {data.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          }
        />
      ) : null}
      <Typography.Text type="secondary">{precedenceText()}</Typography.Text>
      {rows.length === 0 ? (
        <EmptyState compact title={t('env.preview.emptyAction')} />
      ) : narrow ? (
        <ul className="dwp-project-cards" aria-label={t('env.preview.resolvedAria')}>
          {rows.map((row) => (
            <li
              key={row.key}
              className={`dwp-project-card${row.missing ? ' dwp-env-row-missing' : ''}`}
            >
              <code>{row.key}</code>
              <ValueText row={row} narrow />
              <span className="dwp-pp-meta">
                {t('env.preview.source', { text: row.sourceText })}
              </span>
              <Flags row={row} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="dwp-pp-table-wrap">
          <Table
            size="small"
            tableLayout="fixed"
            rowKey="key"
            pagination={false}
            columns={columns}
            dataSource={rows}
            rowClassName={(row) => (row.missing ? 'dwp-env-row-missing' : '')}
            aria-label={t('env.preview.resolvedAria')}
          />
        </div>
      )}
    </div>
  );
}
