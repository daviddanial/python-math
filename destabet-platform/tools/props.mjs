#!/usr/bin/env node
/**
 * Ready-made models for the shops of the 3D person view (web/src/three/shops.ts), made small.
 *
 *   node tools/props.mjs <folder with the downloaded models> [set …]
 *
 * tools/props.json lists them: where each comes from, its author and licence, its real size, and how many triangles it may
 * keep. For every set this writes web/src/three/props/<set>.glb (one mesh per prop, named), and the credits: docs/CREDITS_3D.md
 * and web/src/three/props/credits.json ("3D credits" in the app: some licences ask that people can see them).
 * A prop gets its real size in metres, stands on the floor in the middle of its place with its front to +z, and carries its
 * colours at its corners instead of in pictures (alpha = how shiny), so all the goods of a shop are drawn as one.
 * Materials say where a colour comes from: "own" = the model's; "first", "second" = the colour the shop gives that copy.
 *
 * To use a model of your own: add it to props.json, run this, and call it by its name in web/src/three/shops.ts.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), OUT = join(ROOT, 'web/src/three/props');
const [from, ...only] = process.argv.slice(2);
if (!from) { console.error('usage: node tools/props.mjs <folder with the downloaded models> [set …]'); process.exit(1); }
const list = JSON.parse(readFileSync(join(ROOT, 'tools/props.json'), 'utf8'));

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
try { io.registerDependencies({ 'draco3d.decoder': await (await import('draco3dgltf')).default.createDecoderModule() }); } catch { /* only for files with Draco */ }

const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const pictures = new Map();
/** A texture as numbers 0 … 1, made smaller first so that one look at it is the average of a small area. */
async function picture(t) {
  if (!t) return null;
  if (!pictures.has(t)) {
    const sharp = (await import('sharp')).default, { data, info } = await sharp(Buffer.from(t.getImage())).resize({ width: 256, withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    pictures.set(t, (u, v) => {
      const x = Math.min(info.width - 1, Math.floor((u - Math.floor(u)) * info.width)), y = Math.min(info.height - 1, Math.floor((v - Math.floor(v)) * info.height)), i = (y * info.width + x) * 4;
      return [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, data[i + 3] / 255];
    });
  }
  return pictures.get(t);
}
const mul = (m, p, w) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12] * w, m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13] * w, m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14] * w];
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

/** All corners and triangles of a model, in one list per tint, with colour and shine at the corners. */
async function read(file, want) {
  const doc = await io.read(file), corners = [], tris = {}, into = (tint, part, t) => (tris[`${tint} ${part}`] ??= []).push(t);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0], nodes = [];
  scene.traverse((n) => { if (n.getMesh() && !want.without?.some((w) => new RegExp(w, 'i').test(`${n.getName()} ${n.getMesh().getName()}`))) nodes.push(n); });
  for (const n of nodes) {
    const m = n.getWorldMatrix();
    for (const p of n.getMesh().listPrimitives()) {
      if (p.getMode() !== 4) continue;
      const mat = p.getMaterial(), name = mat?.getName() ?? '', P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), I = p.getIndices(), base = corners.length;
      if (want.without?.some((w) => new RegExp(w, 'i').test(name))) continue;
      const uv = (info) => p.getAttribute(`TEXCOORD_${info?.getTexCoord() ?? 0}`);
      const look = { c: await picture(mat?.getBaseColorTexture()), uc: uv(mat?.getBaseColorTextureInfo()), r: await picture(mat?.getMetallicRoughnessTexture()), ur: uv(mat?.getMetallicRoughnessTextureInfo()), o: await picture(mat?.getOcclusionTexture()), uo: uv(mat?.getOcclusionTextureInfo()) };
      const part = Object.keys(want.keep ?? {}).find((k) => new RegExp(k, 'i').test(`${n.getName()} ${name}`)) ?? '', tint = ['first', 'second'].find((k) => Array.isArray(want[k]) && want[k].some((w) => typeof w === 'string' && new RegExp(w, 'i').test(name))) ?? 'own', e = [], hue = [];
      for (let i = 0; i < P.getCount(); i++) {
        const at = mul(m, P.getElement(i, e), 1), nn = N ? unit(mul(m, N.getElement(i, e), 0)) : [0, 1, 0], c = [...(mat?.getBaseColorFactor() ?? [1, 1, 1, 1])].slice(0, 3).map((v) => (want.screen ? linear(v) : v));   // screen: the file holds screen colours where light belongs
        let rough = mat?.getRoughnessFactor() ?? 1, metal = mat?.getMetallicFactor() ?? 0, dark = 1;
        const see = (pic, a) => { const q = a.getElement(i, e); return pic(q[0], q[1]); };
        if (look.c && look.uc) see(look.c, look.uc).slice(0, 3).forEach((v, k) => { c[k] *= linear(v); });
        if (look.r && look.ur) { const q = see(look.r, look.ur); rough *= q[1]; metal *= q[2]; }
        if (look.o && look.uo) dark = 1 - (1 - see(look.o, look.uo)[0]) * 0.8;
        const gloss = want.gloss ?? (metal > 0.5 ? 0.75 + 0.2 * (1 - rough) : 0.55 * (1 - rough) ** 1.2);
        const top = Math.max(...c), low = Math.min(...c), h = top - low < 1e-4 ? -1 : c[0] === top ? (((c[1] - c[2]) / (top - low) + 6) % 6) * 60 : c[1] === top ? ((c[2] - c[0]) / (top - low) + 2) * 60 : ((c[0] - c[1]) / (top - low) + 4) * 60;
        hue.push(top > 0.01 && (top - low) / top > 0.35 && want.hue && h >= want.hue[0] && h <= want.hue[1]);
        corners.push({ p: at, n: nn, c: c.map((v) => v * dark), g: gloss });
      }
      const id = (i) => (I ? I.getScalar(i) : i);
      for (let i = 0, k = I ? I.getCount() : P.getCount(); i + 2 < k; i += 3) {
        const t = [id(i), id(i + 1), id(i + 2)];
        into(want.hue && t.filter((j) => hue[j]).length > 1 ? 'first' : tint, part, t.map((j) => base + j));   // hue: the parts of that colour (degrees, from … to) take the shop's
      }
    }
  }
  // a tinted part keeps its lights and darks; its colour comes from the shop
  for (const k of Object.keys(tris).filter((k) => !k.startsWith('own'))) {
    const grey = (c) => Math.max(...c.c), top = tris[k].flat().map((i) => grey(corners[i])).sort((a, b) => a - b).at(Math.floor(tris[k].length * 2.7)) || 1;
    tris[k] = tris[k].map((t) => t.map((i) => { const v = Math.min(1, (0.85 * grey(corners[i])) / top); return corners.push({ ...corners[i], c: [v, v, v] }) - 1; }));
  }
  return { corners, tris };
}

/** Turned, brought to its real size, set on the floor in the middle of its place. */
function place(corners, want) {
  const a = ((want.turn ?? 0) * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a), spin = ([x, y, z]) => [x * c + z * s, y, z * c - x * s];
  for (const q of corners) { q.p = spin(q.p); q.n = spin(q.n); }
  const lo = [0, 1, 2].map((k) => Math.min(...corners.map((q) => q.p[k]))), hi = [0, 1, 2].map((k) => Math.max(...corners.map((q) => q.p[k])));
  const f = want.high ? want.high / (hi[1] - lo[1]) : want.wide ? want.wide / (hi[0] - lo[0]) : want.long ? want.long / (hi[2] - lo[2]) : 1;
  for (const q of corners) q.p = [(q.p[0] - (lo[0] + hi[0]) / 2) * f, (q.p[1] - lo[1]) * f, (q.p[2] - (lo[2] + hi[2]) / 2) * f];
  return hi.map((v, k) => (v - lo[k]) * f);
}

/** Corners at the same place that look alike become one; then triangles go until `most` are left. */
function reduce(corners, tris, most, size) {
  const key = (q) => [...q.p.map((v) => Math.round(v / size / 0.0004)), ...q.n.map((v) => Math.round(v * 12)), ...q.c.map((v) => Math.round(Math.sqrt(v) * 24)), Math.round(q.g * 10)].join();
  const seen = new Map(), use = [], ids = [];
  for (const t of tris) for (const i of t) { const k = key(corners[i]); if (!seen.has(k)) { seen.set(k, use.length); use.push(corners[i]); } ids.push(seen.get(k)); }
  let index = new Uint32Array(ids);
  if (index.length / 3 > most) {
    const pos = new Float32Array(use.flatMap((q) => q.p)), more = new Float32Array(use.flatMap((q) => [...q.n, ...q.c.map((v) => Math.sqrt(v)), q.g]));
    [index] = MeshoptSimplifier.simplifyWithAttributes(index, pos, 3, more, 7, [0.35, 0.35, 0.35, 0.5, 0.5, 0.5, 0.2], null, most * 3, 0.08, ['Permissive']);
  }
  const [order, count] = MeshoptEncoder.reorderMesh(index, true, true), kept = new Array(count);
  use.forEach((q, i) => { if (order[i] !== 0xffffffff) kept[order[i]] = q; });
  return { kept, index };
}

const credits = [];
mkdirSync(OUT, { recursive: true });
for (const [set, props] of Object.entries(list.sets)) {
  for (const [name, w] of Object.entries(props)) credits.push([set, name, w, { ...list.sources[w.source], ...w }]);
  if (only.length && !only.includes(set)) continue;
  const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene(set);
  const mats = Object.fromEntries(['own', 'first', 'second'].map((k) => [k, doc.createMaterial(k).setRoughnessFactor(0.6).setMetallicFactor(0)]));
  let all = 0;
  for (const [name, want] of Object.entries(props)) {
    const file = join(from, want.file);
    if (!existsSync(file)) { console.error(`${name}: ${file} is not there; get it from ${want.url ?? list.sources[want.source]?.url}`); process.exitCode = 1; continue; }
    want.screen ??= list.sources[want.source]?.screen;
    const { corners, tris } = await read(file, want), size = place(corners, want), mesh = doc.createMesh(name), total = Object.values(tris).reduce((n, t) => n + t.length, 0);
    let left = 0;
    for (const [group, t] of Object.entries(tris)) {
      const [tint, part] = group.split(' '), { kept, index } = reduce(corners, t, want.keep?.[part] ?? Math.max(8, Math.round(((want.tris ?? 1e9) * t.length) / total)), Math.max(...size));
      left += index.length / 3;
      const acc = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
      mesh.addPrimitive(doc.createPrimitive().setMaterial(mats[tint]).setIndices(acc('SCALAR', kept.length < 65536 ? new Uint16Array(index) : index))
        .setAttribute('POSITION', acc('VEC3', new Float32Array(kept.flatMap((q) => q.p)))).setAttribute('NORMAL', acc('VEC3', new Float32Array(kept.flatMap((q) => unit(q.n)))))
        .setAttribute('COLOR_0', acc('VEC4', new Uint16Array(kept.flatMap((q) => [...q.c, q.g].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 65535)))), true)));
    }
    scene.addChild(doc.createNode(name).setMesh(mesh));
    all += left;
    console.log(`${set.padEnd(8)} ${name.padEnd(16)} ${size.map((v) => v.toFixed(2)).join(' × ')} m  ${total} → ${left} triangles`);
  }
  doc.createExtension(EXTMeshoptCompression).setRequired(true); doc.createExtension(KHRMeshQuantization).setRequired(true);
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 12, quantizeNormal: 8, quantizeColor: 12 }));
  const file = join(OUT, `${set}.glb`);
  await io.write(file, doc);
  console.log(`${file}: ${all} triangles, ${statSync(file).size} bytes`);
}

const LICENCES = { 'CC0 1.0': 'https://creativecommons.org/publicdomain/zero/1.0/', 'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/' };
const by = new Map();
for (const [set, name, w, s] of credits) { const k = `${s.author}|${s.licence}|${s.url}`; if (!by.has(k)) by.set(k, { s, names: [], note: w.note }); by.get(k).names.push(`${name} (${set})`); }
writeFileSync(join(ROOT, 'docs/CREDITS_3D.md'), `# 3D models by others

Written by \`tools/props.mjs\` from \`tools/props.json\`. Everything else in the shops is made by the app itself (\`web/src/three/props.ts\`).
All were made smaller for the web: fewer triangles, colours at the corners instead of pictures.

| Models | Author | Licence | From |
|---|---|---|---|
${[...by.values()].map(({ s, names }) => `| ${names.join(', ')} | ${s.author} | [${s.licence}](${LICENCES[s.licence]}) | ${s.url} |`).join('\n')}
`);
writeFileSync(join(OUT, 'credits.json'), JSON.stringify([...by.values()].map(({ s }) => ({ by: s.author, licence: s.licence, terms: LICENCES[s.licence], url: s.url.split(' ')[0] })), null, 1) + '\n');
