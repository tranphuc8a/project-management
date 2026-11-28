import { translate } from '../../i18n';

// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type OverviewPage = { title: string; description: string };

export function overviewPage(): OverviewPage {
  return {
    title: translate('nav.overview'),
    description: translate('page.overview.description'),
  };
}
