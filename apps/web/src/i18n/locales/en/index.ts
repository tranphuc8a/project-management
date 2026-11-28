import type { Dictionary, ViDictionary } from '../../types';
import { common } from './common';
import { ds } from './ds';
import { list } from './list';
import { monitoring } from './monitoring';
import { panels } from './panels';
import { settings } from './settings';
import { shell } from './shell';
import { viewmode } from './viewmode';

/** Must provide exactly the keys of `vi`: a missing key is a type error. */
export const en: Dictionary<ViDictionary> = { ...common, ...shell, ...ds, ...list, ...monitoring, ...panels, ...settings, ...viewmode };
