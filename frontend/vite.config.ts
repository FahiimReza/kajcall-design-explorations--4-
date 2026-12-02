import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

// KajCall dev topology:
//   frontend (Vite)        :5173
//   backend-spring         :8080  (workers, calls, jobs, match, sms, webrtc signaling)
//   ml-service (FastAPI)   :8001  (asr, nlp, rank, guardrail, recommend)
// The UI calls same-origin /api/* paths; Vite proxies them, so no CORS issues
// and phones on the LAN only need to reach this one port.
const SPRING_PATHS = ['/api/workers', '/api/calls', '/api/jobs', '/api/match', '/api/sms', '/api/webrtc', '/api/health', '/api/events', '/api/stats', '/api/admin'];
const ML_PATHS = ['/api/asr', '/api/nlp', '/api/rank', '/api/guardrail', '/api/recommend', '/api/pipeline', '/api/ml'];

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), '');
  // start-kajcall.ps1 sets these when Windows has reserved the default 8080 / 8001 ports.
  const springTarget = env.KAJCALL_SPRING_TARGET || process.env.KAJCALL_SPRING_TARGET || 'http://localhost:8080';
  const mlTarget = env.KAJCALL_ML_TARGET || process.env.KAJCALL_ML_TARGET || 'http://localhost:8001';
  // 5173 by default. Windows (Hyper-V/WSL/Docker WinNAT) sometimes reserves ranges that
  // include it (EACCES) — start-kajcall.ps1 then picks a free port via KAJCALL_FRONTEND_PORT.
  const port = Number(env.KAJCALL_FRONTEND_PORT || process.env.KAJCALL_FRONTEND_PORT || 5173);

  const proxy: Record<string, {target: string; changeOrigin: boolean}> = {};
  for (const p of SPRING_PATHS) proxy[p] = {target: springTarget, changeOrigin: true};
  for (const p of ML_PATHS) proxy[p] = {target: mlTarget, changeOrigin: true};

  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      port,
      strictPort: true,
      host: '0.0.0.0',
      proxy,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      port,
      proxy,
    },
  };
});
