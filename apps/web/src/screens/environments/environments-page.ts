import { translate } from '../../i18n';

// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type EnvironmentsPage = { title: string; description: string };

export function environmentsPage(): EnvironmentsPage {
  return {
    title: translate('nav.environments'),
    description: translate('page.environments.description'),
  };
}
