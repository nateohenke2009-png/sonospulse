import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 2.12.1: the add-on version is baked into the page, so an old page (e.g. kept alive in the Android app)
// notices an update and reloads itself. Docker: BUILD_VERSION from the Supervisor; locally: ../config.yaml.
function addonVersion() {
  if (process.env.BUILD_VERSION && process.env.BUILD_VERSION !== 'dev') return process.env.BUILD_VERSION;
  const cfg = new URL('../config.yaml', import.meta.url);
  if (!existsSync(cfg)) return 'dev';
  return readFileSync(cfg, 'utf8').match(/^version:\s*"?([^"\s]+)"?/m)?.[1] ?? 'dev';
}

// base './' -> every asset URL is relative, so the build works under
// Home Assistant ingress (/api/hassio_ingress/<token>/) and on http://<ip>:8077/ alike.
export default defineConfig({
  base: './',
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(addonVersion()) },
  build: { outDir: 'dist', assetsDir: 'assets', sourcemap: false },
  server: {
    // `npm run dev` against a running backend: SONOSPULSE_API=http://192.168.1.10:8077 npm run dev
    proxy: {
      '/api': process.env.SONOSPULSE_API || 'http://localhost:8077',
      '/ws': { target: (process.env.SONOSPULSE_API || 'http://localhost:8077').replace(/^http/, 'ws'), ws: true },
    },
  },
});
