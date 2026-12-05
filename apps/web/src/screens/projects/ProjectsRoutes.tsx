import { ProjectDetailScreen } from './ProjectDetailScreen';
import { ProjectImportScreen } from './ProjectImportScreen';
import { ProjectsScreen } from './ProjectsScreen';

/** Maps /projects, /projects/import and /projects/:id onto their screens. */
export function ProjectsRoutes({ pathname, search }: { pathname: string; search: string }) {
  if (pathname === '/projects/import') return <ProjectImportScreen />;
  if (pathname === '/projects') {
    const initialSearch = new URLSearchParams(search).get('search') ?? '';
    return <ProjectsScreen key={initialSearch} />;
  }
  const id = pathname.slice('/projects/'.length).split('/')[0] ?? '';
  const startEditing = new URLSearchParams(search).get('edit') === '1';
  return (
    <ProjectDetailScreen key={id} projectId={decodeURIComponent(id)} startEditing={startEditing} />
  );
}
