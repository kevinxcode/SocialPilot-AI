import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import path from 'node:path';
import manifest from './manifest.config';

export default defineConfig({
  plugins: [react(), crx({ manifest })],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  // Lets the dashboard notice that Chrome still runs the service worker of an older build.
  define: { __BUILD__: JSON.stringify(Date.now().toString(36)) },
  build: { outDir: 'dist', emptyOutDir: true },
});
