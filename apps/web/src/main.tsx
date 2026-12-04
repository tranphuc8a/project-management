import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import 'antd/dist/reset.css';
import { ThemeProvider } from './design-system/ThemeProvider';
import {
  dwpCssVars,
  resolvedMode,
  type Density,
  type ThemePreference,
} from './design-system/theme';
import { initI18n } from './i18n';
import './design-system/global.css';
import App from './App';

function prepareThemeBeforeFirstPaint(): void {
  let preference: ThemePreference = 'system';
  let density: Density = 'compact';
  try {
    const saved = window.localStorage.getItem('dwp.ui.theme');
    if (saved === 'dark' || saved === 'light' || saved === 'system') preference = saved;
    density =
      window.localStorage.getItem('dwp.ui.density') === 'comfortable' ? 'comfortable' : 'compact';
  } catch {
    // Continue with operating-system appearance and compact density.
  }
  const mode = resolvedMode(preference, window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = mode;
  document.documentElement.dataset.density = density;
  for (const [name, value] of Object.entries(dwpCssVars(mode, density))) {
    if (typeof value === 'string') document.documentElement.style.setProperty(name, value);
  }
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColor)
    themeColor.content = document.documentElement.style.getPropertyValue('--dwp-meta-theme-color');
}

// Language first (it also sets <html lang>), then colours: both before React renders.
const i18nReady = initI18n();
prepareThemeBeforeFirstPaint();

// Retries stay off so API failures remain visible to the user instead of being masked.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

const mountNode = document.getElementById('root');
if (!mountNode) {
  throw new Error('Missing #root mount element');
}

// English is a separate chunk: wait for it when that is the stored language so the first paint is
// already in it (Vietnamese ships in the main bundle and does not wait).
void i18nReady.then(() => render(mountNode));

function render(root: HTMLElement): void {
  createRoot(root).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <App />
        </ThemeProvider>
      </QueryClientProvider>
    </React.StrictMode>,
  );
}
