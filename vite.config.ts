import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': import.meta.dirname,
      },
    },
    server: {
      // The app is served through a proxy (sandbox preview, LAN, CI) whose Host header
      // is not localhost; without this Vite answers 403 "Blocked request".
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR; file watching is turned off too
      // so agent edits don't cause repeated reload flicker.
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      allowedHosts: true,
    },
    build: {
      // three.js dominates the bundle; splitting it keeps the app chunk cacheable.
      // Vite 8 runs rolldown, which requires the function form of manualChunks.
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('node_modules/three')) return 'three';
            if (id.includes('node_modules/react')) return 'react';
            return undefined;
          },
        },
      },
    },
  };
});
