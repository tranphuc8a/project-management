import { common } from './common';
import { ds } from './ds';
import { list } from './list';
import { monitoring } from './monitoring';
import { panels } from './panels';
import { settings } from './settings';
import { shell } from './shell';
import { viewmode } from './viewmode';

/**
 * The Vietnamese dictionary is the source of truth: its keys define what `en` must provide and
 * what `t()` accepts. One file per area keeps parallel work conflict-free; add new areas here.
 * Plural keys need both `key_one` and `key_other` in every language.
 */
export const vi = { ...common, ...shell, ...ds, ...list, ...monitoring, ...panels, ...settings, ...viewmode } as const;
