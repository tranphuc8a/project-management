import { translate } from '../../i18n';

// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type NotificationsPage = { title: string; description: string };

export function notificationsPage(): NotificationsPage {
  return {
    title: translate('nav.notifications'),
    description: translate('page.notifications.description'),
  };
}
