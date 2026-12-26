import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/',
  resolve: {
    // Make onnxruntime-web load its WASM glue from /ort/ (copied by copy-ort.mjs)
    // instead of letting Vite bundle a second copy of the 15 MB wasm binary.
    conditions: ['onnxruntime-web-use-extern-wasm'],
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
  server: {
    port: 5173,
  },
  preview: {
    port: 4173,
  },
});
