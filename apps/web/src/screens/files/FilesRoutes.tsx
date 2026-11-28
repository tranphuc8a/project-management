import { FilesScreen } from './FilesScreen';
import { projectFromSearch } from './files-page';

/** Maps /files (optionally `?project=<id>`) onto its screen. */
export function FilesRoutes({ search }: { search: string }) {
  return <FilesScreen initialProjectId={projectFromSearch(search)} />;
}
