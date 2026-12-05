import { WorkflowEditorScreen } from './WorkflowEditorScreen';
import { WorkflowRunScreen } from './WorkflowRunScreen';
import { WorkflowsScreen } from './WorkflowsScreen';

/** Maps /workflows, /workflows/new, /workflows/:id, /workflow-runs and /workflow-runs/:runId. */
export function WorkflowsRoutes({ pathname }: { pathname: string }) {
  if (pathname.startsWith('/workflow-runs/')) {
    const runId = pathname.slice('/workflow-runs/'.length).split('/')[0] ?? '';
    if (runId !== '') return <WorkflowRunScreen key={runId} runId={decodeURIComponent(runId)} />;
  }
  if (pathname === '/workflows/new') return <WorkflowEditorScreen key="new" workflowId={null} />;
  if (pathname.startsWith('/workflows/')) {
    const id = pathname.slice('/workflows/'.length).split('/')[0] ?? '';
    if (id !== '') return <WorkflowEditorScreen key={id} workflowId={decodeURIComponent(id)} />;
  }
  return <WorkflowsScreen />;
}
