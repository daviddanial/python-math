// Usage: node optimize_site.mjs site.glb site_opt.glb
// The surroundings behind the building (roads, roundabout, neighbouring blocks, trees from cad/site_to_sculta.py).
// Nothing in it is clickable, so unlike optimize.mjs it MAY merge: a few hundred small meshes become one draw call
// per material (about 9), which keeps phones smooth. Never run this on the building model itself.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, instance, join, meshopt, prune, quantize, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [, , input, output] = process.argv;
if (!input || !output) { console.error('usage: node optimize_site.mjs site.glb site_opt.glb'); process.exit(2); }
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(input);
const root = doc.getRoot();
for (const n of root.listNodes()) n.setExtras({});   // Sculta's per-object notes are not needed in the browser
const before = root.listMeshes().length;
await doc.transform(
  dedup(),
  instance({ min: 2 }),          // every tree shares tree_0: one GPU-instanced mesh (EXT_mesh_gpu_instancing), not 300 copies
  flatten(),
  join({ keepNamed: false }),    // neighbours, roads, kerbs, islands: one mesh per material
  weld(),
  prune(),
  quantize(),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(output, doc);
console.log(`site: ${before} meshes -> ${root.listMeshes().length}, ${root.listMaterials().length} materials`);
