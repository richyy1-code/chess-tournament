import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // Set VITE_BASE=/chess-tournament/ for GitHub Pages; the router uses the same base.
  base: process.env.VITE_BASE ?? '/',
  // Read VITE_* variables from the repo-root .env shared with the API.
  envDir: '../../',
  plugins: [react(), tailwindcss()],
  server: {
    // In dev, the API runs on :3001; proxy it so the browser sees one origin.
    proxy: {
      '/api': 'http://localhost:3001',
      '/socket.io': { target: 'http://localhost:3001', ws: true },
    },
  },
});
