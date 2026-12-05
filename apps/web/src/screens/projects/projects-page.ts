import { translate } from '../../i18n';

// Kept apart from the screens so App can read titles without pulling the Projects screens (the
// largest route) into the main chunk: App lazy-loads `ProjectsRoutes` only.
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
