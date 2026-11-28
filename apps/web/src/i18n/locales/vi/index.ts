import { common } from './common';
import { ds } from './ds';
import { executions } from './executions';
import { notifications } from './notifications';
import { ports } from './ports';
import { processes } from './processes';
import { workflows } from './workflows';
import { workspaces } from './workspaces';
import { list } from './list';
import { monitoring } from './monitoring';
import { panels } from './panels';
import { settings } from './settings';
import { shell } from './shell';
import { terminals } from './terminals';
import { viewmode } from './viewmode';

/**
 * The Vietnamese dictionary is the source of truth: its keys define what `en` must provide and
 * what `t()` accepts. One file per area keeps parallel work conflict-free; add new areas here.
 * Plural keys need both `key_one` and `key_other` in every language.
 */
export const vi = { ...common, ...shell, ...ds, ...executions, ...notifications, ...ports, ...processes, ...workflows, ...workspaces, ...list, ...monitoring, ...panels, ...settings, ...terminals, ...viewmode } as const;
