import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // GitHub Pages serves the app from /<repository>/, so the build there sets VITE_BASE.
  base: process.env.VITE_BASE || '/',
  // In development the web app and the API share one address. Requests to /api go to the Express server.
  server: { proxy: { '/api': 'http://localhost:3001' } },
  test: { environment: 'node' },
});
