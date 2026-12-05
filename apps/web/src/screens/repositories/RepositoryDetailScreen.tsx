import { useState } from 'react';
import { ArrowLeftOutlined } from '@ant-design/icons';
import { Alert, Button } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { ApiClientError } from '../../api/client';
import { getRepo, repoKeys } from '../../api/repos';
import { EmptyState, ErrorState, LoadingState, usePageKind } from '../../design-system';
import { useT } from '../../i18n';
import { navigateTo } from '../../shell/navigation';
import { InitRepositoryModal } from './AddRepositoryModal';
import { RepoBar } from './RepoBar';
import { EditRepositoryModal, UnregisterRepositoryModal } from './RepoManageModals';
import { FlowBody } from './RepoSections';
import { RepositoryView } from './RepositoryView';
import { describeRepoError } from './repo-model';
import { useRefreshRepo } from './useRepoMutations';
import './repositories.css';
import '../projects/projects.css';

const LIST_PATH = '/repositories';

/**
 * /repositories/:id: a workbench page. The record's controls live in the page bar (RepoBar), the
 * Git tabs fill the rest of the height and every pane scrolls by itself; a folder that is missing
 * or not yet a Git repository shows its explanation instead of the tabs.
 */
export function RepositoryDetailScreen({ repoId }: { repoId: string }) {
  usePageKind('workbench');
  const { t } = useT();
  const repo = useQuery({
    queryKey: repoKeys.detail(repoId),
    queryFn: () => getRepo(repoId),
    retry: (count, error) =>
      !(error instanceof ApiClientError && error.status === 404) && count < 2,
  });
  const refresh = useRefreshRepo();
  const [dialog, setDialog] = useState<'edit' | 'remove' | 'init' | null>(null);

  const back = (
    <Button
      type="link"
      icon={<ArrowLeftOutlined aria-hidden="true" />}
      onClick={() => navigateTo(LIST_PATH)}
    >
      {t('repo.bar.back')}
    </Button>
  );

  if (repo.isPending) return <LoadingState label={t('repo.detail.loading')} />;
  if (repo.isError) {
    const failure = describeRepoError(repo.error);
    const missing = repo.error instanceof ApiClientError && repo.error.status === 404;
    return (
      <FlowBody>
        {missing ? (
          <EmptyState
            title={failure.title}
            description={
              failure.hint ? `${failure.description} ${failure.hint}` : failure.description
            }
            action={back}
          />
        ) : (
          <ErrorState
            title={t('repo.detail.error')}
            description={failure.description}
            onRetry={() => void repo.refetch()}
          />
        )}
      </FlowBody>
    );
  }

  const data = repo.data;
  const manage = {
    onEdit: () => setDialog('edit'),
    onRemove: () => setDialog('remove'),
    onRefreshRecord: () => refresh.mutate(data),
    refreshing: refresh.isPending,
  };

  return (
    <div className="dwp-repo-screen">
      {data.exists && data.isGit ? (
        <RepositoryView key={data.id} repo={data} manage={manage} />
      ) : (
        <>
          <RepoBar repo={data} manage={manage} />
          <FlowBody>
            {!data.exists ? (
              <Alert
                type="warning"
                showIcon
                role="alert"
                title={t('repo.detail.missing.title')}
                description={t('repo.detail.missing.description')}
              />
            ) : (
              <EmptyState
                title={t('repo.detail.notGit.title')}
                description={t('repo.detail.notGit.description')}
                action={
                  <Button type="primary" onClick={() => setDialog('init')}>
                    {t('repo.detail.notGit.init')}
                  </Button>
                }
              />
            )}
          </FlowBody>
        </>
      )}

      {dialog === 'edit' ? (
        <EditRepositoryModal repo={data} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'remove' ? (
        <UnregisterRepositoryModal
          repo={data}
          onClose={() => setDialog(null)}
          onDone={() => navigateTo(LIST_PATH)}
        />
      ) : null}
      {dialog === 'init' ? (
        <InitRepositoryModal repo={data} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}
