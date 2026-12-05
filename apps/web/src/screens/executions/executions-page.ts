import { translate } from '../../i18n';

// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type ExecutionsPage = { title: string; description: string };

export function executionsPage(pathname: string): ExecutionsPage {
  if (pathname === '/executions') {
    return {
      title: translate('nav.executions'),
      description: translate('page.executions.description'),
    };
  }
  return {
    title: translate('page.executions.detail.title'),
    description: translate('page.executions.detail.description'),
  };
}
