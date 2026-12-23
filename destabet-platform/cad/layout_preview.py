"""Make a stand-alone 3D preview page (one .html file) from a layout.json, for looking at a building without the app.

    python cad/layout_preview.py 3d-build/layout.json preview.html --title "Medhanialem Mall" \
        --note "Outline: map data © OpenStreetMap contributors"

Open the .html by double-click: drag to orbit, scroll to zoom, click a unit, step floors with ▼ ▲.
It loads three.js from unpkg.com, so it needs internet the first time. It is a PREVIEW only:
the app's real 3D view uses the published .glb with live unit status colours.
"""
import argparse
import html
import json
import sys

PALETTE = ["#2e9d5b", "#4a7bd0", "#c77d2a", "#8a5cc2"]   # one colour per block of floors (podium, tower, ...)
THREE = "https://unpkg.com/three@0.187.0"

PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>__TITLE__ — 3D preview</title>
<style>html,body{margin:0;height:100%;background:#eef1f5;font:13px system-ui,sans-serif}#c{display:block;width:100vw;height:100vh}
#box{position:absolute;left:10px;bottom:10px;background:rgba(255,255,255,.93);color:#222;padding:8px 10px;border-radius:8px;max-width:330px;line-height:1.45}
#box button{margin:3px 4px 0 0;font:12px system-ui;cursor:pointer}#err{position:absolute;top:10px;left:10px;color:#a00}</style>
<script type="importmap">{"imports":{"three":"__THREE__/build/three.module.js","three/addons/":"__THREE__/examples/jsm/"}}</script>
</head><body><canvas id="c"></canvas><div id="box"></div><div id="err"></div>
<script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
const D = __DATA__;
const canvas = document.getElementById('c');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 5000);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(innerWidth, innerHeight); renderer.setClearColor(0xeef1f5);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true;
scene.add(new THREE.AmbientLight(0xffffff, 0.55));
const sun = new THREE.DirectionalLight(0xffffff, 0.9); sun.position.set(40, 80, 60); scene.add(sun);
const [CX, CY] = D.center;
// plan (x = along the front, y = backwards) -> world: x right, up = height, front faces the camera (+z)
function prism(pts, z0, h, mat) {
  const sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x - CX, y - CY)));
  const m = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false }), mat);
  m.rotation.x = -Math.PI / 2; m.position.y = z0; return m;
}
const slabMat = new THREE.MeshStandardMaterial({ color: 0xb4b8c0, roughness: 0.8 });
const commonMat = new THREE.MeshStandardMaterial({ color: 0xd6d6d2, roughness: 0.9 });
const roofMat = new THREE.MeshStandardMaterial({ color: 0x5a5c66, roughness: 0.7 });
const glassMat = new THREE.MeshStandardMaterial({ color: 0x8cb4d8, transparent: true, opacity: 0.16, depthWrite: false });
const floors = [], units = [];
for (const f of D.floors) {
  const g = new THREE.Group(); g.userData = { key: f.k, name: f.n };
  for (const p of f.s) g.add(prism(p, f.z, D.slab, slabMat));
  for (const p of f.c) g.add(prism(p, f.z + D.slab, 0.03, commonMat));
  for (const [n, p, a] of f.u) {
    const mat = new THREE.MeshStandardMaterial({ color: D.colors[f.b], roughness: 0.6 });
    const m = prism(p, f.z + D.slab, D.uh, mat); m.userData = { unit: n, floor: f.n, area: a };
    g.add(m); units.push(m);
  }
  scene.add(g); floors.push(g);
}
const shell = new THREE.Group();
for (const [z0, z1, p] of D.seg) shell.add(prism(p, z0, z1 - z0, glassMat));
for (const [z, p] of D.roof) shell.add(prism(p, z, 0.3, roofMat));
shell.visible = false; scene.add(shell);
const R = D.radius;
const lawn = new THREE.Shape().absarc(0, 0, R * 1.6, 0, Math.PI * 2);
for (const p of D.dug) lawn.holes.push(new THREE.Path(p.map(([x, y]) => new THREE.Vector2(x - CX, y - CY))));   // over the underground floor
const ground = new THREE.Mesh(new THREE.ShapeGeometry(lawn, 48), new THREE.MeshStandardMaterial({ color: 0x9aa58f, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.05; scene.add(ground);
camera.position.set(-R * 1.05, R * 0.85 + D.top * 0.45, R * 1.75); controls.target.set(0, D.top * 0.35, 0);

const box = document.getElementById('box');
box.innerHTML = `<b>${D.title}</b> — ${D.source}<br>` + D.legend.map(([c, t]) => `<span style="color:${c}">■</span> ${t}`).join(' &nbsp;')
  + (D.note ? `<br><span style="font-size:11px;color:#666">${D.note}</span>` : '') + '<div id="info">Click a unit</div><div id="row"></div>';
const info = document.getElementById('info'), row = document.getElementById('row');
const btn = (t, fn) => { const b = document.createElement('button'); b.textContent = t; b.onclick = fn; row.appendChild(b); return b; };
const fb = btn('Show facade', () => { shell.visible = !shell.visible; fb.textContent = shell.visible ? 'Hide facade' : 'Show facade'; });
let cut = floors.length - 1; const cutTxt = document.createElement('span');
const apply = () => { floors.forEach((g, i) => g.visible = i <= cut); cutTxt.textContent = ' up to ' + floors[cut].userData.name; };
btn('▼', () => { cut = Math.max(0, cut - 1); apply(); }); btn('▲', () => { cut = Math.min(floors.length - 1, cut + 1); apply(); });
row.appendChild(cutTxt); apply();

const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(); let picked = null;
canvas.addEventListener('click', (e) => {
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1); ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects(units.filter((u) => u.parent.visible), false)[0];
  picked = hit ? hit.object.userData.unit : null;
  const all = units.filter((u) => u.userData.unit === picked);   // a shop on two floors has a piece on each
  for (const u of units) u.material.emissive.setHex(u.userData.unit === picked ? 0x555555 : 0);
  info.textContent = all.length ? `Unit ${picked} · ${[...new Set(all.map((u) => u.userData.floor))].join(' + ')} · ≈${all.reduce((n, u) => n + u.userData.area, 0)} m²` : 'Click a unit';
});
(function animate() { requestAnimationFrame(animate); controls.update(); renderer.render(scene, camera); })();
window.__ok = true;
</script>
<script>setTimeout(() => { if (!window.__ok) document.getElementById('err').textContent =
  'Could not load three.js from unpkg.com: this preview needs internet. The app itself works offline.'; }, 8000);</script>
</body></html>
"""


def r(poly):
    return [[round(x, 2), round(y, 2)] for x, y in poly]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("layout"); ap.add_argument("out")
    ap.add_argument("--title", help="default: the building code")
    ap.add_argument("--note", default="", help="small print, e.g. data attribution")
    a = ap.parse_args()
    L = json.load(open(a.layout, encoding="utf-8"))
    segs = L.get("shell_segments") or []
    def block(z):   # which massing block (podium, tower, ...) a floor belongs to
        for i, s in enumerate(segs):
            if s["z0"] - 0.01 <= z < s["z1"] - 0.01:
                return min(i, len(PALETTE) - 1)
        return 0
    floors, legend = [], {}
    for f in L["floors"]:
        b = block(f["elevation_m"])
        floors.append({"k": f["key"], "n": f["name"], "z": round(f["elevation_m"], 3), "b": b,
                       "s": [r(p) for p in f.get("slabs") or [f["footprint"]]],
                       "c": [r(p) for p in f.get("common") or []],
                       "u": [[str(u.get("part_of") or u["number"]), r(u.get("polygon_inset") or u["polygon"]), round(u.get("area_m2") or 0)]
                             for u in f["units"]]})
        legend.setdefault(b, []).append(f["name"])
    pts = [p for f in L["floors"] for poly in (f.get("slabs") or [f["footprint"]]) for p in poly]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    top = max(f["elevation_m"] for f in L["floors"]) + L["floor_to_floor_m"]
    approx = L.get("geometry_source") == "rough"
    data = {
        "title": html.escape(a.title or L["building"]), "note": html.escape(a.note),
        "source": "approximate layout (not measured)" if approx else "from plans",
        "slab": L["slab_thickness_m"], "uh": L["unit_height_m"], "floors": floors,
        "seg": [[s["z0"], s["z1"], r(s["polygon"])] for s in segs],
        "roof": [[x["z"], r(x["polygon"])] for x in L.get("roofs") or []],
        "center": [round((min(xs) + max(xs)) / 2, 2), round((min(ys) + max(ys)) / 2, 2)],
        "dug": [r(p) for f in L["floors"] if f["elevation_m"] < 0 for p in f.get("slabs") or [f["footprint"]]],
        "radius": round(max(max(xs) - min(xs), max(ys) - min(ys), top) * 0.75, 1), "top": round(top, 1),
        "colors": PALETTE,
        "legend": [[PALETTE[b], names[0] if len(names) == 1 else f"{names[0]} – {names[-1]}"] for b, names in sorted(legend.items())],
    }
    page = PAGE.replace("__THREE__", THREE).replace("__TITLE__", data["title"]).replace("__DATA__", json.dumps(data, separators=(",", ":")))
    open(a.out, "w", encoding="utf-8").write(page)
    print(f"OK: {a.out} ({len({u[0] for f in floors for u in f['u']})} units, {len(floors)} floors). Open it in a browser (needs internet for three.js).")


if __name__ == "__main__":
    sys.exit(main())
