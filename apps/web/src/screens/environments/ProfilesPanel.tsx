import { useMemo, useState } from 'react';
import { ImportOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { envKeys, listEnvProfiles } from '../../api/environments';
import { EmptyState, ErrorState, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
import { describeEnvError, profileTree } from './env-model';
import { ImportDialog } from './ImportDialog';
import { ProfileDetail } from './ProfileDetail';
import { ProfileFormModal } from './ProfileFormModal';
import './environments.css';

/** Global env profiles as an inheritance tree beside the selected profile's detail. */
export function ProfilesPanel() {
  const { t } = useT();
  const profiles = useQuery({ queryKey: envKeys.profiles, queryFn: listEnvProfiles });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'create' | 'import' | null>(null);
  const tree = useMemo(() => profileTree(profiles.data ?? []), [profiles.data]);
  const selected = tree.find((node) => node.profile.id === selectedId) ?? null;

  return (
    <div className="dwp-env-layout">
      <section className="dwp-project-panel dwp-env-list-panel" aria-labelledby="env-list-heading">
        <div className="dwp-project-form-row">
          <Typography.Title level={2} id="env-list-heading" className="dwp-project-section-title">
            {t('env.panel.heading', { n: profiles.data?.length ?? 0 })}
          </Typography.Title>
          <span className="dwp-projects-toolbar-spacer" />
          <Button icon={<PlusOutlined aria-hidden="true" />} onClick={() => setDialog('create')}>
            {t('env.panel.create')}
          </Button>
          <Button icon={<ImportOutlined aria-hidden="true" />} onClick={() => setDialog('import')}>
            {t('env.panel.import')}
          </Button>
        </div>
        {profiles.isPending ? (
          <LoadingState label={t('env.panel.loading')} />
        ) : profiles.isError ? (
          <ErrorState
            title={t('env.panel.loadFailed')}
            description={describeEnvError(profiles.error).description}
            onRetry={() => void profiles.refetch()}
          />
        ) : tree.length === 0 ? (
          <EmptyState
            compact
            title={t('env.panel.empty')}
            description={t('env.panel.emptyHint')}
            action={<Button onClick={() => setDialog('create')}>{t('env.panel.create')}</Button>}
          />
        ) : (
          <ul className="dwp-env-tree" aria-label={t('env.panel.listAria')}>
            {tree.map((node) => {
              const current = node.profile.id === selectedId;
              return (
                <li
                  key={node.profile.id}
                  className="dwp-env-tree-item"
                  style={{ paddingInlineStart: `calc(${node.depth} * var(--dwp-space-4))` }}
                >
                  <button
                    type="button"
                    className={`dwp-env-tree-button${current ? ' is-selected' : ''}`}
                    aria-current={current ? 'true' : undefined}
                    onClick={() => setSelectedId(node.profile.id)}
                  >
                    <span className="dwp-env-tree-name">
                      {node.depth > 0 ? <span aria-hidden="true">↳ </span> : null}
                      {node.profile.name}
                    </span>
                    <span className="dwp-env-tree-meta">
                      <Tag>{node.profile.kind}</Tag>
                      {node.parentName ? (
                        <span>{t('env.panel.inheritsFrom', { name: node.parentName })}</span>
                      ) : (
                        <span>{t('env.panel.root')}</span>
                      )}
                      {node.childCount > 0 ? (
                        <span>{t('env.panel.children', { n: node.childCount })}</span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="dwp-env-detail-wrap">
        {selected ? (
          <ProfileDetail
            key={selected.profile.id}
            profileId={selected.profile.id}
            profiles={profiles.data ?? []}
            childCount={selected.childCount}
            onDeleted={() => setSelectedId(null)}
          />
        ) : (
          <section className="dwp-project-panel">
            <EmptyState compact title={t('env.panel.pick')} description={t('env.panel.pickHint')} />
          </section>
        )}
      </div>

      {dialog === 'create' ? (
        <ProfileFormModal
          profiles={profiles.data ?? []}
          onClose={() => setDialog(null)}
          onSaved={(profile) => setSelectedId(profile.id)}
        />
      ) : null}
      {dialog === 'import' ? (
        <ImportDialog onClose={() => setDialog(null)} onImported={(p) => setSelectedId(p.id)} />
      ) : null}
    </div>
  );
}
