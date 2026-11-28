import { useMemo, useState } from 'react';
import { Select, Table, Typography, type TableColumnsType } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { EnvSecretAuditEntryDto } from '@dwp/contracts';
import { envKeys, listEnvProfiles, listEnvSecretAudit } from '../../api/environments';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import { auditActionLabels, formatTimestamp } from './env-model';
import './environments.css';
import '../projects/projects.css';

const AUDIT_LIMIT = 200;

/** Who revealed or exported which secret, and when. Values are never part of the audit. */
export function AuditPanel() {
  const narrow = useNarrowViewport();
  const [profileId, setProfileId] = useState<string | null>(null);
  const profiles = useQuery({ queryKey: envKeys.profiles, queryFn: listEnvProfiles });
  const audit = useQuery({
    queryKey: envKeys.audit(profileId, AUDIT_LIMIT),
    queryFn: () => listEnvSecretAudit(profileId, AUDIT_LIMIT),
  });
  const nameOf = useMemo(() => {
    const names = new Map((profiles.data ?? []).map((profile) => [profile.id, profile.name]));
    return (id: string) => names.get(id) ?? id;
  }, [profiles.data]);
  const rows = audit.data ?? [];

  const columns: TableColumnsType<EnvSecretAuditEntryDto> = [
    {
      title: 'Thời điểm',
      key: 'at',
      width: 190,
      render: (_v, row) => formatTimestamp(row.occurredAt),
    },
    { title: 'Profile', key: 'profile', render: (_v, row) => nameOf(row.profileId) },
    { title: 'Khóa', key: 'key', render: (_v, row) => <code>{row.key}</code> },
    {
      title: 'Hành động',
      key: 'action',
      width: 150,
      render: (_v, row) => auditActionLabels[row.action],
    },
    { title: 'Người thực hiện', key: 'actor', width: 160, render: (_v, row) => row.actor },
  ];

  return (
    <section className="dwp-project-panel" aria-labelledby="env-audit-heading">
      <Typography.Title level={2} id="env-audit-heading" className="dwp-project-section-title">
        Nhật ký xem/xuất secret
      </Typography.Title>
      <Typography.Text type="secondary">
        Mỗi lần xem giá trị secret hoặc xuất kèm secret đều được ghi lại: ai, khi nào, khóa nào. Giá
        trị không bao giờ nằm trong nhật ký.
      </Typography.Text>
      <div className="dwp-project-form-row">
        <label htmlFor="env-audit-profile" className="dwp-env-field-label">
          Lọc theo profile
        </label>
        <Select
          id="env-audit-profile"
          className="dwp-env-select"
          allowClear
          placeholder="Tất cả profile"
          value={profileId}
          options={(profiles.data ?? []).map((profile) => ({
            value: profile.id,
            label: profile.name,
          }))}
          onChange={(value: string | undefined) => setProfileId(value ?? null)}
        />
      </div>
      {audit.isPending ? (
        <LoadingState label="Đang tải nhật ký" />
      ) : audit.isError ? (
        <ErrorState
          title="Không tải được nhật ký"
          description={audit.error.message}
          onRetry={() => void audit.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          compact
          title="Chưa có lượt xem hay xuất secret nào"
          description="Mỗi lượt xem hoặc xuất kèm secret sẽ xuất hiện ở đây."
        />
      ) : narrow ? (
        <ul className="dwp-project-cards" aria-label="Nhật ký secret">
          {rows.map((row) => (
            <li key={row.id} className="dwp-project-card">
              <span>
                <code>{row.key}</code> · {nameOf(row.profileId)}
              </span>
              <span className="dwp-pp-meta">
                {auditActionLabels[row.action]} · {row.actor} · {formatTimestamp(row.occurredAt)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="dwp-pp-table-wrap">
          <Table
            size="small"
            tableLayout="fixed"
            rowKey="id"
            pagination={false}
            columns={columns}
            dataSource={rows}
            aria-label="Nhật ký secret"
          />
        </div>
      )}
    </section>
  );
}
