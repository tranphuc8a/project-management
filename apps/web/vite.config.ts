import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const port = Number(process.env.DWP_WEB_PORT ?? 5180);
const apiPort = Number(process.env.DWP_PORT ?? 7800);

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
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
