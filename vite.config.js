import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The web apps live in client/. In development (`npm run dev`) Vite serves them on port 5173
// and forwards /api and /uploads to the Habrio server on port 3001.
export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3001',
      '/uploads': 'http://localhost:3001',
    },
  },
});
