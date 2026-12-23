// Usage: node optimize.mjs in.glb out.glb
// Keeps the Building > Floor > Unit hierarchy, node extras and one material per unit.
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, weld, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
const [, , input, output] = process.argv;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(input);
// texture coordinates of surfaces without a picture are dead weight (the app draws its patterns from the place in the building)
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const m = p.getMaterial(), picture = m && (m.getBaseColorTexture() || m.getNormalTexture() || m.getMetallicRoughnessTexture() || m.getEmissiveTexture() || m.getOcclusionTexture());
  if (!picture) for (const name of p.listSemantics()) if (name.startsWith('TEXCOORD')) p.setAttribute(name, null);
}
await doc.transform(
  prune({ keepLeaves: true, keepExtras: true }),                       // never drop empty FLR_ nodes (e.g. Floor 4)
  dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }), // NOT materials: per-unit materials are picking/colour handles
  weld(),
  // 14 bits a side: 4 mm on the longest part (70 m). Normals in 8 bits: a third of a degree, nothing one can see on a building.
  meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 14, quantizeNormal: 8 }),
);
// Deliberately NOT used: join(), flatten(), palette(), simplify() on unit meshes, instance() on units —
// each merges or re-parents nodes and breaks click-to-unit.
await io.write(output, doc);
