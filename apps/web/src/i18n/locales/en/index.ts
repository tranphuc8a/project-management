import type { Dictionary, ViDictionary } from '../../types';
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

/** Must provide exactly the keys of `vi`: a missing key is a type error. */
export const en: Dictionary<ViDictionary> = { ...common, ...shell, ...ds, ...executions, ...notifications, ...ports, ...processes, ...workflows, ...workspaces, ...list, ...monitoring, ...panels, ...settings, ...terminals, ...viewmode };
