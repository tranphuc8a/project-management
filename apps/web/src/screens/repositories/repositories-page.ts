import { translate } from '../../i18n';

// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type RepositoriesPage = { title: string; description: string };

export function repositoriesPage(pathname = '/repositories'): RepositoriesPage {
  if (pathname === '/repositories' || pathname === '/repositories/') {
    return {
      title: translate('nav.repositories'),
      description: translate('page.repositories.description'),
    };
  }
  return {
    title: translate('page.repositories.detail.title'),
    description: translate('page.repositories.detail.description'),
  };
}

/** `?project=<id>` of the older screen: the repository of that project. Anything else is ignored. */
export function projectFromSearch(search: string): string | undefined {
  const value = new URLSearchParams(search).get('project');
  return value && value.length <= 200 ? value : undefined;
}
