import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // Bind explicitly to the IPv4 loopback — this machine resolves the
    // default "localhost" host to the IPv6 loopback first, which left
    // anything checking literal 127.0.0.1 (Playwright's webServer health
    // check, some tools) unable to connect even though the dev server was
    // actually running.
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4317",
        changeOrigin: true,
      },
      "/ws": {
        target: "ws://127.0.0.1:4317",
        ws: true,
        // The backend only accepts its own Host header (DNS-rebinding guard).
        changeOrigin: true,
      },
    },
  },
});
