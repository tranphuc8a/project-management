import { Radio, Switch, Typography } from 'antd';
import { useDwpTheme } from '../../design-system';
import { LANGUAGE_NATIVE_NAMES, useLanguage, useT, type LanguagePreference } from '../../i18n';
import type { Density, ThemePreference } from '../../design-system';
import './settings.css';

/** Theme, density and motion. Applied at once and kept in this browser (not in the portal data). */
export function AppearanceTab() {
  const { preference, setPreference, density, setDensity, reducedMotion, setReducedMotion } =
    useDwpTheme();
  const { t } = useT();
  const language = useLanguage();
  return (
    <section className="dwp-exec-panel" aria-labelledby="appearance-heading">
      <Typography.Title level={2} id="appearance-heading" className="dwp-exec-heading">
        {t('settings.appearance.heading')}
      </Typography.Title>
      <div className="dwp-set-field">
        <span id="theme-label" className="dwp-set-label">
          {t('settings.appearance.theme')}
        </span>
        <Radio.Group
          optionType="button"
          buttonStyle="solid"
          aria-labelledby="theme-label"
          value={preference}
          onChange={(event) => setPreference(event.target.value as ThemePreference)}
          options={[
            { value: 'system', label: t('settings.appearance.theme.system') },
            { value: 'light', label: t('settings.appearance.theme.light') },
            { value: 'dark', label: t('settings.appearance.theme.dark') },
          ]}
        />
      </div>
      <div className="dwp-set-field">
        <span id="density-label" className="dwp-set-label">
          {t('settings.appearance.density')}
        </span>
        <Radio.Group
          optionType="button"
          buttonStyle="solid"
          aria-labelledby="density-label"
          value={density}
          onChange={(event) => setDensity(event.target.value as Density)}
          options={[
            { value: 'compact', label: t('settings.appearance.density.compact') },
            { value: 'comfortable', label: t('settings.appearance.density.comfortable') },
          ]}
        />
      </div>
      <div className="dwp-set-field">
        <span id="language-label" className="dwp-set-label">
          {t('language.label')}
        </span>
        <Radio.Group
          optionType="button"
          buttonStyle="solid"
          aria-labelledby="language-label"
          value={language.preference}
          onChange={(event) => language.setPreference(event.target.value as LanguagePreference)}
          options={[
            { value: 'vi', label: LANGUAGE_NATIVE_NAMES.vi },
            { value: 'en', label: LANGUAGE_NATIVE_NAMES.en },
            { value: 'system', label: t('language.system') },
          ]}
        />
      </div>
      <div className="dwp-set-field">
        <Switch
          checked={reducedMotion}
          onChange={setReducedMotion}
          aria-label={t('settings.appearance.motion')}
        />
        <span>{t('settings.appearance.motionHelp')}</span>
      </div>
      <Typography.Text type="secondary">{t('settings.appearance.note')}</Typography.Text>
    </section>
  );
}
