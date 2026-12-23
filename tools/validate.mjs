// Usage: node validate.mjs model.glb [expected.json]   -> exit 1 on any error
// expected.json: GET /api/v1/buildings/<code>/layout response, or a plain array of unit numbers
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { readFileSync } from 'node:fs';
const [, , file, expectedFile] = process.argv;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(file);
const errors = [], units = new Map(), unitFloor = new Map(), shops = [], parts = [];
const byHand = [];                         // units made from a drawing in the app's map editor: they are on its map, not in the model
const leftOut = new Set(), waiting = [];   // units that have no room in this plan (joined to a neighbour, still rented): BLD_ extras.left_out
const UNIT = /^UNIT_([0-9A-Z]{1,8})$/, FLR = /^FLR_(Ground|B?\d{1,2})$/;
for (const node of doc.getRoot().listNodes()) {
  const name = node.getName(), x = node.getExtras() ?? {};
  if (/\.\d{3}$/.test(name)) errors.push(`${name}: Blender duplicate suffix — rename`);
  if (x.kind === 'building' && x.left_out) for (const u of JSON.parse(x.left_out)) leftOut.add(u);
  if (name.startsWith('UNIT_')) {
    const m = UNIT.exec(name);
    if (!m) { errors.push(`${name}: bad unit name`); continue; }
    if (x.kind !== 'unit') errors.push(`${name}: extras.kind must be "unit"`);
    if (typeof x.unit_number !== 'string' || x.unit_number !== m[1]) errors.push(`${name}: extras.unit_number must be the string "${m[1]}"`);
    if (!node.getMesh()) errors.push(`${name}: has no mesh`);
    const parent = node.getParentNode();
    if (!parent || !FLR.test(parent.getName())) errors.push(`${name}: parent must be a FLR_ node`);
    else if (parent.getExtras()?.floor_key !== x.floor_key) errors.push(`${name}: floor_key differs from parent floor`);
    const mats = node.getMesh()?.listPrimitives().map(p => p.getMaterial()) ?? [];
    for (const mat of mats) if (mat && mat.listParents().filter(p => p.propertyType === 'Primitive').length > 1 && mats.length === 1)
      errors.push(`${name}: material "${mat.getName()}" is shared — mobile picking needs one material per unit`);
    if (x.part_of !== undefined) parts.push([name, m[1], x.part_of]);   // the upper floor of a shop on two floors: no unit of its own
    else units.set(m[1], name);
    unitFloor.set(m[1], x.floor_key);
  }
  if (name.startsWith('FLR_') && (!FLR.test(name) || x.kind !== 'floor' || !x.floor_key)) errors.push(`${name}: floor needs kind="floor" and floor_key`);
  if (name.startsWith('SHOP_')) {   // shop fronts from blender/facade_kit.py: clicking one selects extras.unit_number
    const parent = node.getParentNode();
    if (x.kind !== 'shopfront') errors.push(`${name}: extras.kind must be "shopfront"`);
    if (typeof x.unit_number !== 'string') errors.push(`${name}: extras.unit_number must be a string ("" = no unit behind it)`);
    if (parent && !FLR.test(parent.getName())) errors.push(`${name}: parent must be a FLR_ node`);
    shops.push([name, x.unit_number, x.floor_key]);
  }
  for (const k of ['tenant_id', 'tenant_name', 'rent_with_vat', 'status', 'bill_status'])
    if (k in x) errors.push(`${name}: extras.${k} is business data — serve it from the API, not the GLB`);
}
if (expectedFile) {
  // Either ["003","004",...] or the response of GET /api/v1/buildings/<code>/layout ({ floors: [{ floorKey, units }] })
  const raw = JSON.parse(readFileSync(expectedFile, 'utf8'));
  if (!Array.isArray(raw) && !(Array.isArray(raw.floors) && raw.floors.every((f) => Array.isArray(f.units) && 'floorKey' in f))) {
    console.error(`${expectedFile}: expected the response of GET /api/v1/buildings/<code>/layout or an array of unit numbers`);
    process.exit(2);
  }
  const floorOf = new Map(Array.isArray(raw) ? raw.map((u) => [u, null]) : raw.floors.flatMap((f) => f.units.map((u) => [u, f.floorKey])));
  const drawn = new Set(Array.isArray(raw) ? [] : raw.floors.flatMap((f) => f.drawn ?? []));
  for (const [u, fk] of floorOf) {
    if (!units.has(u) && drawn.has(u)) byHand.push(u);
    else if (leftOut.has(u)) waiting.push(u);
    else if (!units.has(u)) errors.push(`unit ${u} exists in the database but not in the model`);
    else if (fk !== null && unitFloor.get(u) !== fk) errors.push(`unit ${u} is on floor ${unitFloor.get(u)} in the model but floor ${fk} in the database`);
  }
  for (const u of units.keys()) if (!floorOf.has(u)) errors.push(`unit ${u} exists in the model but not in the database`);
}
for (const [name, , of] of parts) if (!units.has(of)) errors.push(`${name}: part_of "${of}": there is no UNIT_${of}`);
for (const [name, u, fk] of shops) if (u && unitFloor.has(u) && unitFloor.get(u) !== fk) errors.push(`${name}: unit ${u} is on floor ${unitFloor.get(u)}, not ${fk}`);
if (byHand.length) console.log(`drawn in the app, so not in the model: ${byHand.join(', ')}`);
if (waiting.length) console.log(`WARNING: in the app but without a room in this plan, so not in the model: ${waiting.join(', ')}`);
console.log(errors.length ? errors.join('\n') : `OK: ${units.size} units${parts.length ? ` (${parts.length} of them on two floors)` : ''}${shops.length ? `, ${shops.length} shop fronts` : ''}`);
process.exit(errors.length ? 1 : 0);
