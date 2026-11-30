import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' -> every asset URL is relative, so the build works under
// Home Assistant ingress (/api/hassio_ingress/<token>/) and on http://<ip>:8077/ alike.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', assetsDir: 'assets', sourcemap: false },
  server: {
    // `npm run dev` against a running backend: SONOSPULSE_API=http://192.168.1.10:8077 npm run dev
    proxy: {
      '/api': process.env.SONOSPULSE_API || 'http://localhost:8077',
      '/ws': { target: (process.env.SONOSPULSE_API || 'http://localhost:8077').replace(/^http/, 'ws'), ws: true },
    },
  },
});
