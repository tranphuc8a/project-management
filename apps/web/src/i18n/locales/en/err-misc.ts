import type { Dictionary } from '../../types';
import type { errMisc as viErrMisc } from '../vi/err-misc';

export const errMisc: Dictionary<typeof viErrMisc> = {
  'err.ACKNOWLEDGEMENT_REQUIRED.title': 'Confirmation needed before stopping',
  'err.ACKNOWLEDGEMENT_REQUIRED.desc':
    'The portal does not manage this process; confirm the consequence in the dialog and try again.',
  'err.IDENTITY_MISMATCH.title': 'Pid {pid} now belongs to another process',
  'err.IDENTITY_MISMATCH.desc':
    'The process you saw has exited and the pid was given to a new process, so the portal refused to stop it to avoid ending the wrong one. The list was refreshed.',
  'err.PROTECTED_PROCESS.title': 'Protected process',
  'err.PROTECTED_PROCESS.desc':
    'Protected process: the portal backend itself, its parent process or a system process (pid ≤ 2). The portal never stops these processes.',
  'err.PROCESS_NOT_FOUND.title': 'Process {pid} was not found',
  'err.PROCESS_NOT_FOUND.desc': 'The process has exited. The list was refreshed.',
  'err.NOTIFICATION_NOT_FOUND.title': 'The notification no longer exists',
  'err.NOTIFICATION_NOT_FOUND.desc':
    'The notification was cleaned up or was never sent. Refresh the list.',
  'err.INVALID_EVENT_CURSOR.title': 'The list has changed',
  'err.INVALID_EVENT_CURSOR.desc':
    'The next page is no longer valid. Refresh to load from the start.',
  'err.notifications.PROJECT_NOT_FOUND.title': 'The project does not exist',
  'err.notifications.PROJECT_NOT_FOUND.desc':
    'This project was removed from the portal. Choose another project.',
  'err.notifications.EXECUTION_NOT_FOUND.title': 'The execution does not exist',
  'err.notifications.EXECUTION_NOT_FOUND.desc': 'This execution was removed from the portal.',
  'err.notifications.generic.title': 'Notification action failed',
  'err.ACTION_NOT_FOUND.title': 'Action not found',
  'err.ACTION_NOT_FOUND.desc':
    'The action no longer exists. Refresh the page to see the latest state.',
  'err.EXECUTION_NOT_FOUND.title': 'Execution not found',
  'err.EXECUTION_NOT_FOUND.desc': 'The execution does not exist or its history was cleaned up.',
  'err.ACTION_ALREADY_ACTIVE.title': 'The action is already running',
  'err.ACTION_ALREADY_ACTIVE.desc':
    'This action already has an execution that is queued or running. Wait for it to finish or cancel it first.',
  'err.RERUN_NOT_ALLOWED.title': 'Cannot run again yet',
  'err.RERUN_NOT_ALLOWED.desc':
    'Only finished executions can be run again (current state: {state}).',
};
