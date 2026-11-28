import { useMemo } from 'react';
import { Alert, Table, Tag, Typography, type TableColumnsType } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { envKeys, previewActionEnv } from '../../api/environments';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import { MASK, PRECEDENCE_TEXT, previewRows, type PreviewRow } from './env-model';
import './environments.css';

function Flags({ row }: { row: PreviewRow }) {
  return (
    <span className="dwp-pp-badges">
      {row.missing ? <Tag className="dwp-env-tag-missing">Thiếu giá trị</Tag> : null}
      {row.required ? <Tag>Bắt buộc</Tag> : null}
      {row.secret ? <Tag>Secret</Tag> : null}
    </span>
  );
}

function ValueText({ row }: { row: PreviewRow }) {
  if (row.missing) return <Typography.Text type="secondary">(chưa có giá trị)</Typography.Text>;
  return <code className="dwp-env-preview-value">{row.secret ? MASK : row.value}</code>;
}

/** Masked resolved variables of one action, each with the layer that won, and what is missing. */
export function EnvPreview({ actionId, actionLabel }: { actionId: string; actionLabel: string }) {
  const narrow = useNarrowViewport();
  const preview = useQuery({
    queryKey: envKeys.preview(actionId, null),
    queryFn: () => previewActionEnv(actionId),
  });
  const rows = useMemo(() => (preview.data ? previewRows(preview.data) : []), [preview.data]);

  if (preview.isPending) return <LoadingState label="Đang giải biến" />;
  if (preview.isError) {
    return (
      <ErrorState
        title="Không giải được biến"
        description={preview.error.message}
        onRetry={() => void preview.refetch()}
      />
    );
  }
  const data = preview.data;
  const columns: TableColumnsType<PreviewRow> = [
    { title: 'Biến', key: 'key', width: '24%', render: (_v, row) => <code>{row.key}</code> },
    { title: 'Giá trị', key: 'value', width: '28%', render: (_v, row) => <ValueText row={row} /> },
    { title: 'Nguồn thắng', key: 'source', render: (_v, row) => row.sourceText },
    { title: 'Ghi chú', key: 'flags', width: '22%', render: (_v, row) => <Flags row={row} /> },
  ];

  return (
    <div className="dwp-env-preview" aria-label={`Giải biến của ${actionLabel}`}>
      {data.missingRequired.length > 0 ? (
        <Alert
          type="error"
          showIcon
          title={`Thiếu ${data.missingRequired.length} biến bắt buộc`}
          description={
            <>
              Chạy action này sẽ bị từ chối cho đến khi có giá trị cho:{' '}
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
        <Alert type="success" showIcon title="Không thiếu biến bắt buộc nào" role="status" />
      )}
      {data.warnings.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          title="Cảnh báo khi giải biến"
          description={
            <ul className="dwp-env-warnings">
              {data.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          }
        />
      ) : null}
      <Typography.Text type="secondary">{PRECEDENCE_TEXT}</Typography.Text>
      {rows.length === 0 ? (
        <EmptyState compact title="Action này chưa có biến môi trường nào" />
      ) : narrow ? (
        <ul className="dwp-project-cards" aria-label="Biến đã giải">
          {rows.map((row) => (
            <li
              key={row.key}
              className={`dwp-project-card${row.missing ? ' dwp-env-row-missing' : ''}`}
            >
              <code>{row.key}</code>
              <ValueText row={row} />
              <span className="dwp-pp-meta">Nguồn: {row.sourceText}</span>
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
            aria-label="Biến đã giải"
          />
        </div>
      )}
    </div>
  );
}
