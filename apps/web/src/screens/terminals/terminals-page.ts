import { translate } from '../../i18n';

// Kept apart from the screens so App can read the title without pulling them into its chunk.
export type TerminalsPage = { title: string; description: string };

export function terminalsPage(): TerminalsPage {
  return {
    title: translate('nav.terminals'),
    description: translate('page.terminals.description'),
  };
}
