import { translate } from '../../i18n';
import { ProjectDetailScreen } from './ProjectDetailScreen';
import { ProjectImportScreen } from './ProjectImportScreen';
import { ProjectsScreen } from './ProjectsScreen';

export type ProjectsPage = { title: string; description: string };

export function projectsPage(pathname: string): ProjectsPage {
  if (pathname === '/projects/import') {
    return {
      title: translate('page.projects.import.title'),
      description: translate('page.projects.import.description'),
    };
  }
  if (pathname === '/projects') {
    return {
      title: translate('nav.projects'),
      description: translate('page.projects.description'),
    };
  }
  return {
    title: translate('page.projects.detail.title'),
    description: translate('page.projects.detail.description'),
  };
}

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
