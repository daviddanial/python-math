// Usage: node optimize.mjs in.glb out.glb
// Keeps the Building > Floor > Unit hierarchy, node extras and one material per unit.
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, weld, quantize, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
const [, , input, output] = process.argv;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(input);
await doc.transform(
  prune({ keepLeaves: true, keepExtras: true }),                       // never drop empty FLR_ nodes (e.g. Floor 4)
  dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }), // NOT materials: per-unit materials are picking/colour handles
  weld(),
  quantize(),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
// Deliberately NOT used: join(), flatten(), palette(), simplify() on unit meshes, instance() on units —
// each merges or re-parents nodes and breaks click-to-unit.
await io.write(output, doc);
