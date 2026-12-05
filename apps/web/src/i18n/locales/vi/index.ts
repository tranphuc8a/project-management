import { common } from './common';
import { reposGit } from './repos-git';
import { reposRepo } from './repos-repo';
import { reposAdv } from './repos-adv';
import { errGit } from './err-git';
import { errRepo } from './err-repo';
import { errAdv } from './err-adv';
import { errors } from './errors';
import { errEnv } from './err-env';
import { errFiles } from './err-files';
import { errSettings } from './err-settings';
import { errWorkspace } from './err-workspace';
import { errWorkflow } from './err-workflow';
import { errMisc } from './err-misc';
import { environments } from './environments';
import { files } from './files';
import { projects } from './projects';
import { actions } from './actions';
import { overview } from './overview';
import { apiText } from './api';
import { ds } from './ds';
import { executions } from './executions';
import { notifications } from './notifications';
import { ports } from './ports';
import { processes } from './processes';
import { workflows } from './workflows';
import { workspaces } from './workspaces';
import { wsdag } from './wsdag';
import { wsdagEdit } from './wsdag-edit';
import { wsdagDetail } from './wsdag-detail';
import { wsdagPortable } from './wsdag-portable';
import { wsdagTimeline } from './wsdag-timeline';
import { wsdagNotify } from './wsdag-notify';
import { tty } from './tty';
import { list } from './list';
import { monitoring } from './monitoring';
import { panels } from './panels';
import { repos } from './repos';
import { settings } from './settings';
import { shell } from './shell';
import { terminals } from './terminals';
import { viewmode } from './viewmode';
import { trunc } from './trunc';

/**
 * The Vietnamese dictionary is the source of truth: its keys define what `en` must provide and
 * what `t()` accepts. One file per area keeps parallel work conflict-free; add new areas here.
 * Plural keys need both `key_one` and `key_other` in every language.
 */
export const vi = {
  ...common,
  ...shell,
  ...ds,
  ...executions,
  ...notifications,
  ...ports,
  ...processes,
  ...workflows,
  ...workspaces,
  ...wsdag,
  ...wsdagEdit,
  ...wsdagDetail,
  ...wsdagPortable,
  ...wsdagTimeline,
  ...wsdagNotify,
  ...tty,
  ...list,
  ...monitoring,
  ...panels,
  ...repos,
  ...settings,
  ...terminals,
  ...viewmode,
  ...trunc,
  ...errors,
  ...errEnv,
  ...errFiles,
  ...errSettings,
  ...errWorkspace,
  ...errWorkflow,
  ...errMisc,
  ...environments,
  ...files,
  ...projects,
  ...actions,
  ...overview,
  ...apiText,
  ...reposGit,
  ...reposRepo,
  ...reposAdv,
  ...errGit,
  ...errRepo,
  ...errAdv,
} as const;
