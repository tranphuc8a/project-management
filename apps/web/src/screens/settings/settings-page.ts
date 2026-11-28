import { SETTINGS_TABS, tabFromPath } from './settings-model';

// Kept apart from the screens so App can read titles without pulling them into its chunk.
export type SettingsPage = { title: string; description: string };

export function settingsPage(pathname: string): SettingsPage {
  const tab = SETTINGS_TABS.find((item) => item.key === tabFromPath(pathname));
  return {
    title: tab ? `Cài đặt · ${tab.label}` : 'Cài đặt',
    description: tab?.description ?? 'Giao diện, profile, editor ngoài và sao lưu.',
  };
}
