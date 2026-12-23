import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * What glass and metal reflect is prepared once per 3D view, by looking 256 times around each point. three.js reads from
 * ready-blurred steps of the picture and picks a coarser one when it looks less often, so 40 looks give the same reflections
 * for a sixth of the work: that is time before the first picture. (Only in the build; "npm run dev" keeps three.js as it is.)
 */
const lighterReflections: Plugin = {
  name: 'lighter-reflections',
  transform(code, id) {
    if (!/three[\\/]build[\\/]three\.module\.js/.test(id)) return null;
    const less = code.replace('const GGX_SAMPLES = 256;', 'const GGX_SAMPLES = 40;');
    if (less === code) this.warn('three.js has changed: GGX_SAMPLES was not found, the reflections cost what they cost');
    return { code: less, map: null };
  },
};

export default defineConfig({
  plugins: [react(), lighterReflections],
  server: { proxy: { '/api': process.env.API_URL ?? 'http://localhost:8080' } },
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // keep the heavy 3D stack (three.js + react-three) out of the entry bundle: it loads only when a 3D view opens
        // (rolldown/vite: advancedChunks groups). The parts of three.js that only some views need (the night's glow, the
        // Draco and KTX2 decoders) stay out of it: src/three/ imports them when they are wanted, as files of their own.
        // "react" goes first: a group takes what its files need with it, and three's would take React along. Then the sign-in
        // form would have to wait for all of three.js.
        advancedChunks: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 2 },
            { name: 'three', test: /node_modules[\\/](three[\\/](build|src)|three[\\/]examples[\\/]jsm[\\/](loaders[\\/]GLTFLoader|libs[\\/]meshopt|utils)|three-stdlib|@react-three)/, priority: 1 },
          ],
        },
      } as Record<string, unknown>,
    },
  },
});
