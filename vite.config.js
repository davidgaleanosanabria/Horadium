import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  server: {
    // En desarrollo (`npm run dev`, puerto 5173) la API se delega al servidor
    // Node de `npm start` (puerto 4173), que también sirve la compilación.
    proxy: {
      '/api': { target: 'http://127.0.0.1:4173', changeOrigin: false },
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        admin: resolve(import.meta.dirname, 'admin.html'),
        login: resolve(import.meta.dirname, 'login.html'),
      },
    },
  },
});
