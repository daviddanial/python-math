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
/** Takes away what nobody can see: undersides (everything stands on the ground), and the edges of painted lines. */
function hidden() {
  let gone = 0;
  for (const node of root.listNodes()) {
    if (!node.getMesh() || node.getExtension('EXT_mesh_gpu_instancing')) continue;
    const m = node.getWorldMatrix();
    for (const p of node.getMesh().listPrimitives()) {
      const pos = p.getAttribute('POSITION'), idx = p.getIndices();
      if (!idx || p.getMode() !== 4) continue;
      const from = idx.getArray(), keep = [], painted = p.getMaterial()?.getName() === 'marking', at = (i) => {
        const [x, y, z] = pos.getElement(i, []);
        return [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
      };
      for (let i = 0; i < from.length; i += 3) {
        const [a, b, c] = [at(from[i]), at(from[i + 1]), at(from[i + 2])], u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]);
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], up = n[1] / (Math.hypot(...n) || 1);
        if (up < -0.9 || (painted && up < 0.9)) { gone++; continue; }
        keep.push(from[i], from[i + 1], from[i + 2]);
      }
      p.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(keep)).setBuffer(root.listBuffers()[0]));
    }
  }
  return gone;
}
await doc.transform(
  dedup(),
  instance({ min: 2 }),          // every tree shares tree_0: one GPU-instanced mesh (EXT_mesh_gpu_instancing), not 300 copies
  flatten(),
  join({ keepNamed: false }),    // neighbours, roads, kerbs, islands: one mesh per material
);
const gone = hidden();
await doc.transform(
  weld(),
  prune(),
  quantize(),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(output, doc);
console.log(`site: ${before} meshes -> ${root.listMeshes().length}, ${root.listMaterials().length} materials, ${gone} hidden triangles left out`);
