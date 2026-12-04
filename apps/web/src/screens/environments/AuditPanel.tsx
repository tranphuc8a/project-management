import { useMemo, useState } from 'react';
import { Select, Table, Typography, type TableColumnsType } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { EnvSecretAuditEntryDto } from '@dwp/contracts';
import { envKeys, listEnvProfiles, listEnvSecretAudit } from '../../api/environments';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useNarrowViewport } from '../../hooks/useNarrowViewport';
import { useT } from '../../i18n';
import { auditActionLabels, describeEnvError, formatTimestamp } from './env-model';
import './environments.css';
import '../projects/projects.css';

const AUDIT_LIMIT = 200;

/** Who revealed or exported which secret, and when. Values are never part of the audit. */
export function AuditPanel() {
  const { t } = useT();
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
      title: t('env.audit.colTime'),
      key: 'at',
      width: 190,
      render: (_v, row) => formatTimestamp(row.occurredAt),
    },
    {
      title: t('env.audit.colProfile'),
      key: 'profile',
      render: (_v, row) => nameOf(row.profileId),
    },
    { title: t('env.audit.colKey'), key: 'key', render: (_v, row) => <code>{row.key}</code> },
    {
      title: t('env.audit.colAction'),
      key: 'action',
      width: 150,
      render: (_v, row) => auditActionLabels[row.action],
    },
    { title: t('env.audit.colActor'), key: 'actor', width: 160, render: (_v, row) => row.actor },
  ];

  return (
    <section className="dwp-project-panel" aria-labelledby="env-audit-heading">
      <Typography.Title level={2} id="env-audit-heading" className="dwp-project-section-title">
        {t('env.audit.heading')}
      </Typography.Title>
      <Typography.Text type="secondary">{t('env.audit.intro')}</Typography.Text>
      <div className="dwp-project-form-row">
        <label htmlFor="env-audit-profile" className="dwp-env-field-label">
          {t('env.audit.filter')}
        </label>
        <Select
          id="env-audit-profile"
          className="dwp-env-select"
          allowClear
          placeholder={t('env.audit.allProfiles')}
          value={profileId}
          options={(profiles.data ?? []).map((profile) => ({
            value: profile.id,
            label: profile.name,
          }))}
          onChange={(value: string | undefined) => setProfileId(value ?? null)}
        />
      </div>
      {audit.isPending ? (
        <LoadingState label={t('env.audit.loading')} />
      ) : audit.isError ? (
        <ErrorState
          title={t('env.audit.loadFailed')}
          description={describeEnvError(audit.error).description}
          onRetry={() => void audit.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState compact title={t('env.audit.empty')} description={t('env.audit.emptyHint')} />
      ) : narrow ? (
        <ul className="dwp-project-cards" aria-label={t('env.audit.aria')}>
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
            aria-label={t('env.audit.aria')}
          />
        </div>
      )}
    </section>
  );
}
