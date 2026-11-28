import { translate } from '../../i18n';

// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type PortsPage = { title: string; description: string };

export function portsPage(): PortsPage {
  return {
    title: translate('nav.ports'),
    description: translate('page.ports.description'),
  };
}
