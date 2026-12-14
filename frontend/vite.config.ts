import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// No API key and no env injection: the browser only talks to the local backend.
export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.PORT) || 5173,
    // API_URL lets the dev server talk to a backend on another port (API_URL=http://127.0.0.1:8101 npm run dev).
    proxy: { '/api': process.env.API_URL || 'http://127.0.0.1:8000' },
  },
});
