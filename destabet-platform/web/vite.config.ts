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
        // (rolldown/vite: advancedChunks groups)
        advancedChunks: {
          groups: [
            { name: 'three', test: /node_modules[\\/](three|three-stdlib|@react-three)/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)/ },
          ],
        },
      } as Record<string, unknown>,
    },
  },
});
