import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': process.env.API_URL ?? 'http://localhost:8080' } },
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // keep the heavy 3D stack (three.js + react-three) out of the entry bundle: it loads only when a 3D view opens
        // (rolldown/vite: advancedChunks groups). The parts of three.js that only some views need (the night's glow, the
        // Draco and KTX2 decoders) stay out of it: src/three/ imports them when they are wanted, as files of their own.
        advancedChunks: {
          groups: [
            { name: 'three', test: /node_modules[\\/](three[\\/](build|src)|three[\\/]examples[\\/]jsm[\\/](loaders[\\/]GLTFLoader|libs[\\/]meshopt|utils)|three-stdlib|@react-three)/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)/ },
          ],
        },
      } as Record<string, unknown>,
    },
  },
});
