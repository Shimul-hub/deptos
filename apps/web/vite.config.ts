import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '../..');

export default defineConfig(({ mode }) => {
  // Read API_PORT from the single .env at the repository root.
  const rootEnv = loadEnv(mode, rootDir, '');
  const apiTarget = `http://localhost:${rootEnv.API_PORT || 4000}`;

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': path.resolve(here, 'src') },
    },
    server: {
      port: 5173,
      strictPort: true,
      // The browser only ever talks to this origin; /api is forwarded to the
      // backend. This keeps login cookies same-origin in development.
      proxy: {
        '/api': { target: apiTarget, changeOrigin: false },
        // Realtime notifications (WebSocket).
        '/socket.io': { target: apiTarget, changeOrigin: false, ws: true },
      },
    },
  };
});
