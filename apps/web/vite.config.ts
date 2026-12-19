import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // Relative asset paths so the same build works at / and under /chess-tournament/ (GitHub Pages).
  base: './',
  plugins: [react(), tailwindcss()],
  server: {
    // In dev, the API runs on :3001; proxy it so the browser sees one origin.
    proxy: {
      '/api': 'http://localhost:3001',
      '/socket.io': { target: 'http://localhost:3001', ws: true },
    },
  },
});
