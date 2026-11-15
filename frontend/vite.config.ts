import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Overridable so a second, isolated instance (the end-to-end tests) can run next
// to a developer's own dev servers; the defaults are the usual ports.
const frontendPort = Number(process.env.DWP_FRONTEND_PORT) || 5173;
const backendPort = Number(process.env.DWP_BACKEND_PORT) || 4317;

export default defineConfig({
  plugins: [react()],
  server: {
    // Bind explicitly to the IPv4 loopback — this machine resolves the
    // default "localhost" host to the IPv6 loopback first, which left
    // anything checking literal 127.0.0.1 (Playwright's webServer health
    // check, some tools) unable to connect even though the dev server was
    // actually running.
    host: "127.0.0.1",
    port: frontendPort,
    // An explicitly requested port must not silently become another one.
    strictPort: Boolean(process.env.DWP_FRONTEND_PORT),
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${backendPort}`,
        changeOrigin: true,
      },
      "/ws": {
        target: `ws://127.0.0.1:${backendPort}`,
        ws: true,
        // The backend only accepts its own Host header (DNS-rebinding guard).
        changeOrigin: true,
      },
    },
  },
});
