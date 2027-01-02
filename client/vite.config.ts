import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  build: { outDir: mode === 'desktop' ? 'dist-desktop' : 'dist' },
  // The only public asset is the audio worklet used by the desktop recorder.
  publicDir: mode === 'desktop' ? 'public' : false,
  base: '/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/socket.io': { target: 'http://127.0.0.1:5000', ws: true },
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      }
    }
  }
}));
