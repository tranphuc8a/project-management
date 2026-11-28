import type { Dictionary } from '../../types';
import type { common as viCommon } from '../vi/common';

export const common: Dictionary<typeof viCommon> = {
  'common.retry': 'Try again',
  'common.loading': 'Loading…',

  'format.duration.minSec': '{m} min {s} s',
  'format.duration.hourMin': '{h} h {m} min',
  'format.uptime.dayHour': '{d} d {h} h',
  'format.uptime.hourMin': '{h} h {m} min',
  'format.uptime.min': '{m} min',

  'language.label': 'Language',
  'language.system': 'Follow system',
  'language.description':
    'Interface language. “Follow system” uses the browser language (Vietnamese or English).',
};
