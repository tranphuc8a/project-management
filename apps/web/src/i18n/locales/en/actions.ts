import type { Dictionary } from '../../types';
import type { actions as viActions } from '../vi/actions';

export const actions: Dictionary<typeof viActions> = {
  // Validation and shell warning (action-form)
  'actions.val.nameRequired': 'Enter the action name.',
  'actions.val.nameMax': 'The name can have at most {max} characters.',
  'actions.val.categoryRequired': 'Enter the group (for example build, run, test).',
  'actions.val.categoryMax': 'The group can have at most {max} characters.',
  'actions.val.executableRequired': 'Enter the command to run (for example npm).',
  'actions.val.max': 'At most {max} characters.',
  'actions.val.argsMax': 'At most {max} arguments.',
  'actions.val.argMax': 'Each argument can have at most {max} characters.',
  'actions.val.port': 'The port is an integer from 1 to 65535, or empty.',
  'actions.val.timeout': 'The timeout is an integer from 1 to 86,400,000 ms (24 hours), or empty.',
  'actions.val.attempts': 'The number of attempts is an integer from 1 to 10.',
  'actions.shell.title': 'Running through a shell can execute extra commands you did not intend',
  'actions.shell.text':
    'When on, the whole command line is interpreted by the shell: characters such as ; | & $ ` > can chain extra commands, expand variables or overwrite files. Turn it on only when you really need pipes/redirects and only for commands you trust. When off, the executable and each argument line are passed directly, without a shell.',
  // ActionFormModal
  'actions.form.savedEdit': 'Action saved.',
  'actions.form.savedNew': 'Action added.',
  'actions.form.cwdInside':
    'The working directory must be inside the project folder (including through a symlink).',
  'actions.form.envFailed':
    '{title}: {description} The action was saved; the env profile could not be applied yet.',
  'actions.form.editTitle': 'Edit action {name}',
  'actions.form.addTitle': 'Add action',
  'actions.form.saveOk': 'Save action',
  'actions.form.addOk': 'Add action',
  'actions.form.cancel': 'Cancel',
  'actions.form.name': 'Name',
  'actions.form.category': 'Group',
  'actions.form.categoryExtra':
    'For example build, run, test. The Build/Run buttons in the project list use the build and run groups.',
  'actions.form.executable': 'Command',
  'actions.form.args': 'Arguments',
  'actions.form.argsExtra': 'One argument per line; blank lines are ignored.',
  'actions.form.useShell': 'Run through a shell',
  'actions.form.cwd': 'Working directory',
  'actions.form.cwdExtra': 'Leave empty to use the project folder: {dir}',
  'actions.form.port': 'Port (TCP)',
  'actions.form.portExtra':
    'Leave empty if the action does not open a port. With a port, the portal checks that it is free before running and suggests another one if it is taken.',
  'actions.form.portPlaceholder': 'For example 3000',
  'actions.form.timeout': 'Timeout (ms)',
  'actions.form.timeoutExtra':
    'Leave empty for no limit; when it runs out, the execution becomes “Timed out”.',
  'actions.form.attempts': 'Maximum attempts',
  'actions.form.attemptsExtra':
    'A failure is retried up to this limit; a manual cancel is not retried.',
  'actions.form.env': 'Env profile',
  'actions.form.envLoadError': 'Could not load the profile list.',
  'actions.form.envExtra':
    'The profile’s variables are merged into the environment when the action runs. Use the “View environment variables” button on the action to see the resolved result.',
  'actions.form.envPlaceholder': 'No profile',
  'actions.form.description': 'Description',
  'actions.form.preview1': 'The command will run',
  'actions.form.previewShell': ' (through a shell)',
  'actions.form.previewAt': ' in ',
  'actions.form.previewEmpty': '(no command yet)',
  'actions.form.saveFailed': 'Could not save the action',
  // ActionsPanel
  'actions.panel.envTitle': 'Environment variables of {name}',
  'actions.panel.close': 'Close',
  'actions.panel.deleted': 'Action {name} deleted.',
  'actions.panel.delTitle': 'Delete action {name}?',
  'actions.panel.delOk': 'Delete action',
  'actions.panel.delBody1': 'The action ',
  'actions.panel.delBody2': ' (',
  'actions.panel.delBody3':
    ') will be removed from the project. The Build/Run buttons that use this action will disappear.',
  'actions.panel.delHistory1': 'The history of past runs ',
  'actions.panel.delHistory2': 'is kept',
  'actions.panel.delHistory3': ' on the Executions screen.',
  'actions.panel.activeTitle': 'The action has a run in progress',
  'actions.panel.activeDesc':
    'The {state} run will not be stopped when the action is deleted. Stop it first if you want to end the process.',
  'actions.panel.delFailed': 'Could not delete the action',
  'actions.panel.heading': 'Actions ({n})',
  'actions.panel.add': 'Add action',
  'actions.panel.empty': 'No actions yet',
  'actions.panel.emptyHint':
    'This project has no saved actions. Add an action to run build, run or test.',
  'actions.panel.modeLabel': 'Run mode:',
  'actions.panel.concurrent': 'Concurrent',
  'actions.panel.sequential': 'Sequential',
  'actions.panel.sequentialHint': 'Queued after other sequential runs, each one running in turn.',
  'actions.panel.concurrentHint':
    'Runs immediately when there is room (at most 4 executions at once).',
  'actions.panel.failed': 'Action failed',
  'actions.panel.shellTip':
    'Runs through a shell: special characters in the command are interpreted by the shell.',
  'actions.panel.tagShell': 'shell',
  'actions.panel.tagTimeout': 'timeout {value}',
  'actions.panel.tagPort': 'port {port}',
  'actions.panel.tagAttempts': 'up to {n} attempts',
  'actions.panel.run': 'Run {name}',
  'actions.panel.envAria': 'View the environment variables of {name}',
  'actions.panel.editAria': 'Edit {name}',
  'actions.panel.deleteAria': 'Delete {name}',
  // PortPreflight
  'actions.preflight.checkFailed': 'Could not check the port of {name}',
  'actions.preflight.cancel': 'Cancel',
  'actions.preflight.runAnyway': 'Run anyway',
  'actions.preflight.unknownTitle': 'The portal does not know whether the port is still free',
  'actions.preflight.title': 'Port {port} is in use',
  'actions.preflight.change': 'Change the action’s port to {port}',
  'actions.preflight.body1': 'The action ',
  'actions.preflight.body2': ' uses port ',
  'actions.preflight.body3':
    ' but this port is taken. Running now may make the action fail because it cannot bind the port.',
  'actions.preflight.owner': 'Port owner',
  'actions.preflight.viewProcess': 'View process {pid} in Processes',
  'actions.preflight.noStop': 'The portal never stops the owner of a port by itself.',
  'actions.preflight.pick':
    'Pick a free replacement port to change the action’s port and run right away.',
  'actions.preflight.noneNearby':
    'No replacement port was found nearby; you can run anyway or cancel.',
  'actions.preflight.changeFailed': 'Could not change the action’s port',
};
