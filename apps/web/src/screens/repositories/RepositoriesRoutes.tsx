import { OpenFromProject } from './OpenFromProject';
import { RepositoriesScreen } from './RepositoriesScreen';
import { RepositoryDetailScreen } from './RepositoryDetailScreen';
import { projectFromSearch, repoIdFromPath } from './repo-model';

/**
 * Maps /repositories (the independent list), /repositories/:id (one repository) and the legacy
 * /repositories?project=<id> (redirects to that project's repository) onto their screens.
 */
export function RepositoriesRoutes({ pathname, search }: { pathname: string; search: string }) {
  const repoId = repoIdFromPath(pathname);
  if (repoId !== null) return <RepositoryDetailScreen key={repoId} repoId={repoId} />;
  const projectId = projectFromSearch(search);
  if (projectId !== undefined) return <OpenFromProject key={projectId} projectId={projectId} />;
  return <RepositoriesScreen />;
}
