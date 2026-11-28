import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { ConfigProvider } from 'antd';
import { antdLocales, useLocale } from '../i18n';
import {
  buildTheme,
  dwpCssVars,
  resolvedMode,
  type Density,
  type Mode,
  type ThemePreference,
} from './theme';

type ThemeContextValue = {
  preference: ThemePreference;
  mode: Mode;
  density: Density;
  reducedMotion: boolean;
  setPreference: (preference: ThemePreference) => void;
  setDensity: (density: Density) => void;
  setReducedMotion: (reducedMotion: boolean) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readPreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem('dwp.ui.theme');
    return stored === 'dark' || stored === 'light' || stored === 'system' ? stored : 'system';
  } catch {
    return 'system';
  }
}

function readDensity(): Density {
  try {
    return window.localStorage.getItem('dwp.ui.density') === 'comfortable'
      ? 'comfortable'
      : 'compact';
  } catch {
    return 'compact';
  }
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const stored = window.localStorage.getItem('dwp.ui.reducedMotion');
    if (stored === 'true') return true;
    if (stored === 'false') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function ThemeProvider({ children }: PropsWithChildren) {
  const [preference, setPreference] = useState<ThemePreference>(readPreference);
  const [density, setDensity] = useState<Density>(readDensity);
  const [reducedMotion, setReducedMotion] = useState(readReducedMotion);
  const [systemDark, setSystemDark] = useState(
    () =>
      typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  const mode = resolvedMode(preference, systemDark);
  const locale = useLocale();

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      try {
        if (window.localStorage.getItem('dwp.ui.reducedMotion') === null) {
          setReducedMotion(media.matches);
        }
      } catch {
        setReducedMotion(media.matches);
      }
    };
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem('dwp.ui.theme', preference);
      window.localStorage.setItem('dwp.ui.density', density);
    } catch {
      // Theme selection still works for this page when storage is unavailable.
    }
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.density = density;
    document.documentElement.dataset.motion = reducedMotion ? 'reduced' : 'full';
    document.documentElement.style.colorScheme = mode;
    document.documentElement.lang = locale;
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeColor) {
      themeColor.content = dwpCssVars(mode, density)['--dwp-meta-theme-color'] ?? '';
    }
  }, [density, locale, mode, preference, reducedMotion]);

  const variables = useMemo(() => dwpCssVars(mode, density), [density, mode]);
  useEffect(() => {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(variables)) {
      if (typeof value === 'string') root.style.setProperty(name, value);
    }
  }, [variables]);
  const config = useMemo(
    () => buildTheme(mode, density, reducedMotion),
    [density, mode, reducedMotion],
  );
  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      mode,
      density,
      reducedMotion,
      setPreference,
      setDensity,
      setReducedMotion: (value) => {
        setReducedMotion(value);
        try {
          window.localStorage.setItem('dwp.ui.reducedMotion', String(value));
        } catch {
          // Keep the in-memory preference if storage is unavailable.
        }
      },
    }),
    [density, mode, preference, reducedMotion],
  );

  return (
    <ThemeContext.Provider value={value}>
      <ConfigProvider theme={config} locale={antdLocales[locale]}>
        <div className="dwp-root" style={variables}>
          {children}
        </div>
      </ConfigProvider>
    </ThemeContext.Provider>
  );
}

export function useDwpTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error('useDwpTheme must be used within ThemeProvider');
  }
  return value;
}
