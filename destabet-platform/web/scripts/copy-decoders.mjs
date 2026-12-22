// Serve Draco + Basis (KTX2) decoders from our own origin: no CDN dependency on the VPS or offline.
import { cpSync, mkdirSync } from 'node:fs';
const libs = 'node_modules/three/examples/jsm/libs';
mkdirSync('public/draco', { recursive: true });
mkdirSync('public/basis', { recursive: true });
cpSync(`${libs}/draco/gltf`, 'public/draco', { recursive: true });
cpSync(`${libs}/basis`, 'public/basis', { recursive: true });
console.log('decoders copied to public/draco and public/basis');
