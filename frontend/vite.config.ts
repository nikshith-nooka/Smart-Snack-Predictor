import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// No API key and no env injection: the browser only talks to the local backend.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
});
