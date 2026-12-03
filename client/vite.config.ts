import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // IPv4 eksplisit menghindari resolusi ::1 yang berbeda di WebView/Node 22.
      // xfwd membuat IP asli terbaca, proxyTimeout mencegah koneksi upstream menggantung.
      '/api': { target: 'http://127.0.0.1:3001', changeOrigin: true, xfwd: true, proxyTimeout: 300000, timeout: 300000 },
    },
  },
});
