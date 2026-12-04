import type { Dictionary } from '../../types';
import type { errSettings as viErrSettings } from '../vi/err-settings';

export const errSettings: Dictionary<typeof viErrSettings> = {
  'err.PROFILE_NAME_CONFLICT.title': 'Profile name already exists',
  'err.PROFILE_NAME_CONFLICT.desc': 'A profile with this name already exists. Choose another name.',
  'err.PROFILE_NOT_FOUND.title': 'The profile no longer exists',
  'err.PROFILE_NOT_FOUND.desc': 'The profile was deleted elsewhere. The list will be refreshed.',
  'err.PROFILE_INVALID.title': 'The profile settings are not valid',
  'err.PROFILE_INVALID.desc': '{message}',
  'err.EDITOR_NAME_CONFLICT.title': 'Editor name already exists',
  'err.EDITOR_NAME_CONFLICT.desc': 'An editor with this name already exists. Choose another name.',
  'err.EDITOR_NOT_FOUND.title': 'The editor no longer exists',
  'err.EDITOR_NOT_FOUND.desc': 'The editor was deleted elsewhere. The list will be refreshed.',
  'err.EDITOR_INVALID.title': 'The editor configuration is not valid',
  'err.EDITOR_INVALID.desc': '{message}',
  'err.backup.SNAPSHOT_INVALID.title': 'The snapshot cannot be used',
  'err.backup.SNAPSHOT_INVALID.desc':
    'Nothing was changed. See the errors below (they name only tables and positions, never values from the file).',
  'err.backup.CONFIRMATION_INVALID.title': 'Preview again before restoring',
  'err.backup.CONFIRMATION_INVALID.desc':
    '{reasonText} Nothing was changed; press “Preview” to get a new code.',
  'err.backup.CONFIRMATION_REQUIRED.title': 'Confirmation required',
  'err.backup.CONFIRMATION_REQUIRED.desc':
    'The server requires explicit confirmation for this action. Nothing was changed.',
  'err.backup.ACTIVE_RUNS.title': 'Runs are in progress',
  'err.backup.ACTIVE_RUNS.desc':
    '{executions} executions and {workflowRuns} workflow runs are active. Previewed again: tick the executions/workflow runs confirmation in the preview step and restore, or wait for them to finish. Nothing was changed.',
  'err.backup.RESTORE_FAILED.title': 'The restore failed halfway',
  'err.backup.RESTORE_FAILED.desc': 'The restore failed. Check the configuration.',
  'err.backup.BACKUP_WRITE_FAILED.title': 'The backup could not be written',
  'err.backup.BACKUP_WRITE_FAILED.desc':
    'The backup file (or the pre-restore copy) could not be written, so nothing was changed. Check the free space and write permission of the backup folder.',
  'err.backup.BACKUP_NOT_FOUND.title': 'Backup not found',
  'err.backup.BACKUP_NOT_FOUND.desc':
    'The file was deleted or the name is wrong. Refresh the list.',
  'err.backup.PAYLOAD_TOO_LARGE.title': 'The snapshot is too large',
  'err.backup.PAYLOAD_TOO_LARGE.desc': 'It exceeds the limit of {limit}. Nothing was changed.',
};
