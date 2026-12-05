import type { Dictionary } from '../../types';
import type { wsdagNotify as viWsdagNotify } from '../vi/wsdag-notify';

// Workspace DAG: per-node and finished-run notifications (FB-D7b).
export const wsdagNotify: Dictionary<typeof viWsdagNotify> = {
  'evt.title.workspace_node_failed': 'Workspace {name}: node {node} failed',
  'evt.title.workspace_node_failed_unnamed': 'Workspace node {node} failed',
  'evt.title.workspace_node_timed_out': 'Workspace {name}: node {node} timed out',
  'evt.title.workspace_node_timed_out_unnamed': 'Workspace node {node} timed out',
  'evt.title.workspace_run_completed': 'Workspace {name} {operation} finished',
  'evt.title.workspace_run_completed_unnamed': 'Workspace {operation} finished',
  'evt.title.workspace_run_cancelled': 'Workspace {name} {operation} was cancelled',
  'evt.title.workspace_run_cancelled_unnamed': 'Workspace {operation} was cancelled',
  'evt.body.workspace_node_exit_code': 'Exited with code {code}.',
  'evt.body.workspace_node_timeout': 'Timed out.',
  'evt.body.workspace_node_retries_exhausted': 'Tried {attempts} times and still failing.',
  'evt.body.workspace_run_first_node': 'First failed node: {node} ({reason})',
  'evt.body.workspace_run_first_node_more':
    'First failed node: {node} ({reason}); {more} more failed or blocked.',
  'notifications.target.workspaceRun': 'Open run',
  'notifications.target.workspaceNode': 'Open run/node',
};
