import react from '@vitejs/plugin-react';
import { defineConfig, type Rollup } from 'vite';

const port = Number(process.env.DWP_WEB_PORT ?? 5180);
const apiPort = Number(process.env.DWP_PORT ?? 7800);

type ManualChunksContext = Parameters<Rollup.GetManualChunk>[1];

// Third-party code every screen needs. Splitting it from the app code keeps the browser cache valid
// across app changes and lets the engine compile the pieces in parallel.
const REACT_PACKAGES = /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/;
const ANTD_PACKAGES =
  /[\\/]node_modules[\\/](?:antd|@ant-design|@rc-component|rc-[\w-]+|@ctrl|dayjs|stylis|clsx|classnames|compute-scroll-into-view|scroll-into-view-if-needed|throttle-debounce|resize-observer-polyfill|json2mq|@babel[\\/]runtime)[\\/]/;
const DATA_PACKAGES = /[\\/]node_modules[\\/](?:@tanstack|zustand|zod)[\\/]/;

/**
 * Names the shared vendor chunks. Only modules the entry already loads at start-up are grouped:
 * a package used by a single lazy screen (xterm, ...) keeps travelling with that screen, so the
 * first paint never downloads code it does not run.
 */
function vendorChunks(): Rollup.GetManualChunk {
  let eager: Set<string> | null = null;
  const collectEager = ({ getModuleIds, getModuleInfo }: ManualChunksContext): Set<string> => {
    const seen = new Set<string>();
    const stack: string[] = [];
    for (const id of getModuleIds()) {
      if (getModuleInfo(id)?.isEntry) stack.push(id);
    }
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(getModuleInfo(id)?.importedIds ?? []));
    }
    return seen;
  };
  return (id, context) => {
    if (!id.includes('node_modules')) return undefined;
    const group = REACT_PACKAGES.test(id)
      ? 'vendor-react'
      : ANTD_PACKAGES.test(id)
        ? 'vendor-antd'
        : DATA_PACKAGES.test(id)
          ? 'vendor-data'
          : undefined;
    if (group === undefined) return undefined;
    eager ??= collectEager(context);
    return eager.has(id) ? group : undefined;
  };
}

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: { output: { manualChunks: vendorChunks() } },
  },
  // xterm is loaded with a dynamic import on the Terminals screen only; pre-bundling it up front
  // avoids Vite discovering it late (a re-optimize while the screen is waiting for it).
  optimizeDeps: { include: ['@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-search'] },
  // `vite preview` (production bundle) listens where the dev server would and shares its API proxy.
  preview: { host: '127.0.0.1', port, strictPort: true },
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    // Transform the screens' entry modules right when the dev server starts, so the first click on
    // a menu entry does not wait for Vite to compile that screen's module tree.
    warmup: {
      clientFiles: [
        './src/main.tsx',
        './src/App.tsx',
        './src/screens/*/*Routes.tsx',
        './src/screens/overview/OverviewScreen.tsx',
        './src/screens/notifications/NotificationsScreen.tsx',
      ],
    },
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
      },
      '/ws': {
        target: `ws://127.0.0.1:${apiPort}`,
        ws: true,
      },
    },
  },
});
