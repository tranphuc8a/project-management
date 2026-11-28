import type { Dictionary } from '../../types';
import type { shell as viShell } from '../vi/shell';

export const shell: Dictionary<typeof viShell> = {
  'nav.overview': 'Overview',
  'nav.projects': 'Projects',
  'nav.workspaces': 'Workspaces',
  'nav.executions': 'Executions',
  'nav.terminals': 'Terminals',
  'nav.processes': 'Processes',
  'nav.ports': 'Ports',
  'nav.repositories': 'Repositories',
  'nav.environments': 'Environments',
  'nav.workflows': 'Workflows',
  'nav.files': 'Files',
  'nav.notifications': 'Notifications',
  'nav.settings': 'Settings',
  'nav.designSystem': 'Design System',
  'nav.notFound': 'Not found',

  'page.default.description': 'Developer Workspace Portal · interface foundation',
  'page.gitAdvanced.title': 'Advanced Git',
  'page.overview.description':
    'Executions, processes, ports, workspaces, machine resources and alerts that need attention.',
  'page.notifications.description':
    'Portal alerts: filter, mark as read and choose how you are notified.',
  'page.files.description':
    'Browse, search and edit text files in a project; open in an external editor.',
  'page.settings.title': 'Settings · {tab}',
  'page.settings.description': 'Appearance, profiles, external editors and backup.',
  'page.projects.description':
    'Find, group and run local projects; Build/Run/Stop right in the list.',
  'page.projects.import.title': 'Import Project',
  'page.projects.import.description':
    'Detect local folders, review the suggestions and save only what you choose.',
  'page.projects.detail.title': 'Project details',
  'page.projects.detail.description': 'Modules, actions and the output of the latest run.',
  'page.executions.description': 'Queue, history and output of action runs.',
  'page.executions.detail.title': 'Execution details',
  'page.executions.detail.description': 'State, attempts, the command that ran and its output.',
  'page.terminals.description':
    'Interactive terminals (real shell) in a project folder: multiple tabs, split view, search and download output.',
  'page.processes.description':
    'Processes managed by the portal and (on demand) every process on the machine; stop them safely.',
  'page.ports.description':
    'Listening TCP ports, free-port check and assigning ports to projects/actions.',
  'page.environments.description':
    'Environment variable profiles, inheritance, masked secrets and per-action variable resolution before a run.',
  'page.repositories.description':
    'Repositories independent of projects: add an existing folder (even if not git yet), clone from a remote, manage branches, remotes, tags and sync.',
  'page.repositories.detail.title': 'Repository details',
  'page.repositories.detail.description':
    'Changes, history, branches, remotes, tags and sync; destructive operations always need confirmation.',
  'page.workspaces.description':
    'Groups of projects started in one step in dependency order and stopped in reverse order.',
  'page.workspaces.detail.title': 'Workspace details',
  'page.workspaces.detail.description':
    'Members, dependency graph, start/stop and the state of each service.',
  'page.workflows.description':
    'Local chains of actions and scripts with conditions, retries and dependencies; run history.',
  'page.workflows.run.title': 'Workflow Run details',
  'page.workflows.run.description':
    'State of each node, output, and cancelling the whole process tree.',
  'page.workflows.new.title': 'Create Workflow',
  'page.workflows.new.description':
    'Build local nodes, conditions, retries and dependencies; validate before saving.',
  'page.workflows.edit.title': 'Edit Workflow',
  'page.workflows.edit.description': 'Edit the definition, validate and run the workflow.',

  'settings.tab.appearance': 'Appearance',
  'settings.tab.appearance.description': 'Theme, density, language and motion.',
  'settings.tab.profiles': 'Application profiles',
  'settings.tab.profiles.description': 'Named sets of settings; switch between them quickly.',
  'settings.tab.editors': 'External editors',
  'settings.tab.editors.description': 'Programs used to open files from the portal.',
  'settings.tab.backup': 'Backup & restore',
  'settings.tab.backup.description': 'Export, validate and restore the portal configuration.',

  'app.loading.screen': 'Loading the {name} screen',
  'app.loading.overview': 'Loading Overview',
  'app.loading.notifications': 'Loading Notifications',
  'app.loading.settings': 'Loading Settings',
  'app.loading.designSystem': 'Loading the design system',
  'app.loading.gitAdvanced': 'Loading Advanced Git',
  'app.notFound.title': 'Page not found',
  'app.notFound.description': 'This path does not belong to the platform shell.',
  'app.placeholder.ready': 'The interface foundation is ready',
  'app.placeholder.missing': 'This screen is not implemented yet',
  'app.placeholder.description':
    'T013 only provides the navigation shell and the design system. Feature screens are added in the following tasks.',

  'shell.skipLink': 'Skip to content',
  'shell.nav.aria': 'Main navigation',
  'shell.nav.drawerTitle': 'Navigation',
  'shell.nav.open': 'Open navigation',
  'shell.nav.expand': 'Expand the navigation bar',
  'shell.nav.collapse': 'Collapse the navigation bar',
  'shell.search.tooltip': 'Search screens or commands',
  'shell.search.label': 'Search / commands',
  'shell.options.label': 'Appearance, density and language options',
  'shell.theme.system': 'Follow system',
  'shell.theme.dark': 'Dark theme',
  'shell.theme.light': 'Light theme',
  'shell.density.compact': 'Compact density',
  'shell.density.comfortable': 'Comfortable density',
  'shell.panel.show': 'Show bottom panel',
  'shell.panel.hide': 'Hide bottom panel',
  'shell.panel.toggleText': 'Bottom panel',
  'shell.panel.mobileLabel': 'Tools panel',
  'shell.statusbar.aria': 'System status',
  'shell.statusbar.backend': 'Backend',
  'shell.statusbar.realtime': 'Realtime',

  'bell.new_one': '{n} new notification, {unread} unread.',
  'bell.new_other': '{n} new notifications, {unread} unread.',
  'bell.unread': 'Notifications, {n} unread',
  'bell.unreadUnavailable': 'Notifications (unread count unavailable)',

  'palette.go': 'Open {name}',
  'palette.keyword.navigate': 'navigate',
  'palette.repoAdd.title': 'Add repository',
  'palette.repoAdd.description': 'Register an existing folder (even if it is not git yet)',
  'palette.repoAdd.keywords': 'repo repository git add register init',
  'palette.repoClone.title': 'Clone repository from remote',
  'palette.repoClone.description': 'Clone a URL into a folder and add it to the list',
  'palette.repoClone.keywords': 'repo repository git clone remote',
  'palette.sidebar.expand': 'Expand the navigation bar',
  'palette.sidebar.collapse': 'Collapse the navigation bar',
  'palette.sidebar.keywords': 'sidebar menu navigation bar',
  'palette.panel.show': 'Show bottom panel',
  'palette.panel.hide': 'Hide bottom panel',
  'palette.panel.keywords': 'terminal output panel bottom panel',
  'palette.panelMax.maximize': 'Maximize the bottom panel',
  'palette.panelMax.restore': 'Restore the bottom panel size',
  'palette.panelMax.keywords': 'terminal output panel maximize full column',
};
