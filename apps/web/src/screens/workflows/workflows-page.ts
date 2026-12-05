import { translate } from '../../i18n';

// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type WorkflowsPage = { title: string; description: string };

export function workflowsPage(pathname: string): WorkflowsPage {
  if (pathname.startsWith('/workflow-runs/')) {
    return {
      title: translate('page.workflows.run.title'),
      description: translate('page.workflows.run.description'),
    };
  }
  if (pathname === '/workflows/new') {
    return {
      title: translate('page.workflows.new.title'),
      description: translate('page.workflows.new.description'),
    };
  }
  if (pathname.startsWith('/workflows/')) {
    return {
      title: translate('page.workflows.edit.title'),
      description: translate('page.workflows.edit.description'),
    };
  }
  return {
    title: translate('nav.workflows'),
    description: translate('page.workflows.description'),
  };
}
