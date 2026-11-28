import { projectFromSearch } from './repositories-page';
import { RepositoriesScreen } from './RepositoriesScreen';

/** Maps /repositories (optionally `?project=<id>`) onto its screen. */
export function RepositoriesRoutes({ search }: { search: string }) {
  return <RepositoriesScreen initialProjectId={projectFromSearch(search)} />;
}
