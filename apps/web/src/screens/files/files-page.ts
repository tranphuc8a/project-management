import { translate } from '../../i18n';

// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type FilesPage = { title: string; description: string };

export function filesPage(): FilesPage {
  return {
    title: translate('nav.files'),
    description: translate('page.files.description'),
  };
}

/** `?project=<id>` of /files, or undefined. */
export function projectFromSearch(search: string): string | undefined {
  const value = new URLSearchParams(search).get('project');
  return value && value.length > 0 ? value : undefined;
}
