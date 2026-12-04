import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getProjectRepo, repoKeys } from '../../api/repos';
import { ErrorState, LoadingState } from '../../design-system';
import { useT } from '../../i18n';
import { noteLocationReplaced } from '../../shell/navigation';
import { describeRepoError, repoPath } from './repo-model';

/**
 * `/repositories?project=<id>` (links of the older, project-based screen): finds the repository of
 * that project's folder (registered on first use) and replaces the URL with `/repositories/:id`,
 * so Back does not return to the redirect.
 */
export function OpenFromProject({ projectId }: { projectId: string }) {
  const { t } = useT();
  const repo = useQuery({
    queryKey: repoKeys.ofProject(projectId),
    queryFn: () => getProjectRepo(projectId),
    retry: false,
  });
  const repoId = repo.data?.id;
  useEffect(() => {
    if (!repoId) return;
    window.history.replaceState({}, '', repoPath(repoId));
    noteLocationReplaced();
    // Same-origin navigation by the router: App listens to popstate.
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, [repoId]);

  if (repo.isError) {
    const failure = describeRepoError(repo.error);
    return (
      <ErrorState
        title={t('rr.open.error')}
        description={failure.description}
        onRetry={() => void repo.refetch()}
      />
    );
  }
  if (repo.data) return <LoadingState label={t('rr.open.opening')} />;
  return <LoadingState label={t('rr.open.finding')} />;
}
