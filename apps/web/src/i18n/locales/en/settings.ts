import type { Dictionary } from '../../types';
import type { settings as viSettings } from '../vi/settings';

export const settings: Dictionary<typeof viSettings> = {
  'settings.profile.unset': 'Not set (keep as is)',
  'settings.appearance.heading': 'Appearance',
  'settings.appearance.theme': 'Theme',
  'settings.appearance.theme.system': 'Follow system',
  'settings.appearance.theme.light': 'Light',
  'settings.appearance.theme.dark': 'Dark',
  'settings.appearance.density': 'Density',
  'settings.appearance.density.compact': 'Compact',
  'settings.appearance.density.comfortable': 'Comfortable',
  'settings.appearance.motion': 'Reduce motion',
  'settings.appearance.motionHelp': 'Reduce motion (turn off spinning and blinking effects)',
  'settings.appearance.note':
    'These settings are kept in this browser. An application profile can set theme, density and language when activated.',
};
