import { translate } from '../../i18n';

// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type WorkspacesPage = { title: string; description: string };

export function workspacesPage(pathname: string): WorkspacesPage {
  if (pathname === '/workspaces') {
    return {
      title: translate('nav.workspaces'),
      description: translate('page.workspaces.description'),
    };
  }
  return {
    title: translate('page.workspaces.detail.title'),
    description: translate('page.workspaces.detail.description'),
  };
}
