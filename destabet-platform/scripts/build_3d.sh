#!/usr/bin/env bash
# CAD (DXF per floor) -> layout.json -> Blender -> GLB -> optimize -> validate -> publish -> register in API.
# Usage:  scripts/build_3d.sh                      AutoCAD drawings in cad/drawings (cad/CAD_STANDARD.md)
#         scripts/build_3d.sh --sample             generate SAMPLE drawings first, for testing
#         scripts/build_3d.sh --rough-init [W D]   NO AutoCAD: write cad/rough_spec.yaml listing every DB unit
#                                                  (W x D = rough outside size in metres), then stop so you can edit it
#         scripts/build_3d.sh --rough-init TEMPLATE.yaml [OUT.yaml]   same, keeping the building settings of TEMPLATE
#                                                  (e.g. projects/medhanialem/rough_spec.draft.yaml)
#         scripts/build_3d.sh --rough [spec.yaml]  NO AutoCAD: build from the rough spec + facade photo(s)
#                                                  (default cad/rough_spec.yaml; see cad/ROUGH_MODE.md)
#         scripts/build_3d.sh --publish FILE.glb   NO Blender: check a ready-made model against the database units,
#                                                  then publish + register it (e.g. projects/medhanialem/3d/medhanialem_demo.glb)
# Env:    BLENDER   command to run Blender (default: blender). Use "python" mode with:  BLENDER_PY=/path/to/python-with-bpy
#         PYTHON    python with ezdxf, shapely, pyyaml, pillow (default: .venv-cad/bin/python, else python3)
#         KTX2=1    compress textures with KTX2 (needs `toktx` from KTX-Software); only matters with facade photos
#         BUILDING  building code (default: BUILDING_CODE from .env, else destabet)
#         FACADE_SPEC  detailed facade spec for blender/facade_kit.py (default: facade_spec.yaml next to the rough
#                   spec, e.g. projects/medhanialem/facade_spec.yaml; FACADE_SPEC=none to skip). See blender/FACADE_DETAIL.md
#         SITE_GLB     surroundings shown behind the building in the 3D view (roads, roundabout, neighbours, trees;
#                   from cad/site_from_map.py -> cad/site_to_sculta.py). Default: 3d/site.glb next to the rough spec,
#                   or site.glb next to the --publish FILE. SITE_GLB=none to leave it out. Never clickable.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
BUILDING="${BUILDING:-${BUILDING_CODE:-destabet}}"
PYTHON="${PYTHON:-$( [ -x .venv-cad/bin/python ] && echo .venv-cad/bin/python || echo python3 )}"
OUT=3d-build; mkdir -p "$OUT/published"

step() { printf '\n== %s\n' "$*"; }

step "1/8 login + fetch unit list from the API"
TOKEN=$(login)
curl -fsS "$API_URL/buildings/$BUILDING/layout" -H "authorization: Bearer $TOKEN" > "$OUT/api_layout.json"
echo "database units: $(python3 -c "import json,sys; print(sum(len(f['units']) for f in json.load(open(sys.argv[1]))['floors']))" "$OUT/api_layout.json")"

MODE="${1:-}"
case "$MODE" in
  --rough-init)
    SPEC=cad/rough_spec.yaml
    if [[ "${2:-}" == *.yaml || "${2:-}" == *.yml ]]; then   # keep the building settings of an existing spec
      "$PYTHON" cad/rough_to_layout.py init "$OUT/api_layout.json" "${3:-$SPEC}" --template "$2" --force
      SPEC="${3:-$SPEC}"
    else
      "$PYTHON" cad/rough_to_layout.py init "$OUT/api_layout.json" "$SPEC" --width "${2:-40}" --depth "${3:-20}"
    fi
    echo "Edit $SPEC (order, sizes, corridor, facade photo corners), then run: scripts/build_3d.sh --rough $SPEC"
    exit 0 ;;
  --rough)
    SPEC="${2:-cad/rough_spec.yaml}"
    [ -f "$SPEC" ] || { echo "ERROR: $SPEC not found. Start one with: scripts/build_3d.sh --rough-init 40 20" >&2; exit 1; }
    step "2/8 NO-AutoCAD mode: rough spec $SPEC (approximate geometry, real unit numbers)"
    step "3/8 rough spec -> layout.json (+ straightened facade photos; checks DB match)"
    "$PYTHON" cad/rough_to_layout.py build "$SPEC" "$OUT/layout.json" --expect "$OUT/api_layout.json"
    [ -z "${FACADE_SPEC:-}" ] && [ -f "$(dirname "$SPEC")/facade_spec.yaml" ] && FACADE_SPEC="$(dirname "$SPEC")/facade_spec.yaml"
    [ -z "${SITE_GLB:-}" ] && [ -f "$(dirname "$SPEC")/3d/site.glb" ] && SITE_GLB="$(dirname "$SPEC")/3d/site.glb" ;;
  --sample|"")
    if [ "$MODE" = "--sample" ]; then
      step "2/8 generate SAMPLE drawings (invented geometry, real unit numbers)"
      "$PYTHON" cad/make_sample_dxf.py cad/building.json cad/drawings
    else
      step "2/8 using drawings in cad/drawings (from AutoCAD, see cad/CAD_STANDARD.md)"
    fi
    step "3/8 DXF -> layout.json (checks closed outlines, labels, overlaps, DB match)"
    "$PYTHON" cad/dxf_to_layout.py cad/building.json cad/drawings "$OUT/layout.json" --expect "$OUT/api_layout.json" ;;
  --publish)
    SRC="${2:?usage: scripts/build_3d.sh --publish FILE.glb}"
    [ -f "$SRC" ] || { echo "ERROR: $SRC not found" >&2; exit 1; }
    step "2/8 ready-made model $SRC (no Blender, no optimize: it is already optimized)"
    cp "$SRC" "$OUT/${BUILDING}_final.glb"
    [ -z "${SITE_GLB:-}" ] && [ -f "$(dirname "$SRC")/site.glb" ] && SITE_GLB="$(dirname "$SRC")/site.glb"
    # geometry_source from the model's building node (rough | cad | manual)
    GEOM=$(python3 - "$SRC" <<'PY'
import json, struct, sys
b = open(sys.argv[1], "rb").read()
n = struct.unpack_from("<I", b, 12)[0]
g = json.loads(b[20:20 + n])
src = [x.get("extras", {}).get("geometry_source") for x in g.get("nodes", []) if x.get("extras", {}).get("kind") == "building"]
print(src[0] if src and src[0] in ("cad", "rough", "manual") else "manual")
PY
)
    BLD=$(python3 - "$SRC" <<'PY'
import json, struct, sys
b = open(sys.argv[1], "rb").read()
g = json.loads(b[20:20 + struct.unpack_from("<I", b, 12)[0]])
print(next((x.get("extras", {}).get("building_id", "") for x in g.get("nodes", []) if x.get("extras", {}).get("kind") == "building"), ""))
PY
)
    [ -z "$BLD" ] || [ "$BLD" = "$BUILDING" ] || { echo "ERROR: $SRC is a model of building '$BLD', not '$BUILDING'" >&2; exit 1; } ;;
  *) echo "unknown option $MODE (use --sample, --rough-init, --rough, --publish)" >&2; exit 2 ;;
esac

if [ "$MODE" != --publish ]; then
step "4/8 Blender: build semantic model and export GLB"
REF_ARGS=(); [ -n "${AI_REFERENCE:-}" ] && REF_ARGS=(--reference "$AI_REFERENCE")
if [ -n "${BLENDER_PY:-}" ]; then
  "$BLENDER_PY" blender/build_from_layout.py "$OUT/layout.json" "$OUT/${BUILDING}_raw.glb" --blend "$OUT/${BUILDING}.blend" "${REF_ARGS[@]}"
else
  "${BLENDER:-blender}" -b --factory-startup -P blender/build_from_layout.py -- "$OUT/layout.json" "$OUT/${BUILDING}_raw.glb" --blend "$OUT/${BUILDING}.blend" "${REF_ARGS[@]}"
fi

if [ -n "${FACADE_SPEC:-}" ] && [ "$FACADE_SPEC" != none ]; then
  step "4b/8 Blender: architectural facade from $FACADE_SPEC (glass, aluminium, shop fronts, galleries, roof) + underground + interior"
  BL="$OUT/${BUILDING}.blend"
  # underground_kit.py: the sunken walk, its stairs from the street, the stores (when the plan has a floor below the street)
  # interior_kit.py: atrium railings, columns, glass vault, marble corridors, entrance hall, stairs (when the spec has `interior:`)
  if [ -n "${BLENDER_PY:-}" ]; then
    "$BLENDER_PY" blender/facade_kit.py --blend "$BL" --layout "$OUT/layout.json" --spec "$FACADE_SPEC"
    "$BLENDER_PY" blender/underground_kit.py --blend "$BL" --layout "$OUT/layout.json" --spec "$FACADE_SPEC"
    "$BLENDER_PY" blender/interior_kit.py --blend "$BL" --layout "$OUT/layout.json" --spec "$FACADE_SPEC"
    "$BLENDER_PY" blender/stamp_and_export.py --blend "$BL" "$OUT/${BUILDING}_raw.glb" --building "$BUILDING"
  else
    "${BLENDER:-blender}" -b "$BL" -P blender/facade_kit.py -- --layout "$OUT/layout.json" --spec "$FACADE_SPEC"
    "${BLENDER:-blender}" -b "$BL" -P blender/underground_kit.py -- --layout "$OUT/layout.json" --spec "$FACADE_SPEC"
    "${BLENDER:-blender}" -b "$BL" -P blender/interior_kit.py -- --layout "$OUT/layout.json" --spec "$FACADE_SPEC"
    "${BLENDER:-blender}" -b "$BL" -P blender/stamp_and_export.py -- "$OUT/${BUILDING}_raw.glb" --building "$BUILDING"
  fi
  echo "   check renders (optional, about 5 min on 4 CPU cores): $([ -n "${BLENDER_PY:-}" ] && echo "\$BLENDER_PY" || echo python) blender/render_views.py --blend $BL --out $OUT/renders"
fi

step "5/8 optimize (quantize + meshopt; hierarchy and per-unit materials preserved)"
[ -d tools/node_modules ] || (cd tools && npm ci --no-audit --no-fund)
node tools/optimize.mjs "$OUT/${BUILDING}_raw.glb" "$OUT/${BUILDING}_opt.glb"
if [ "${KTX2:-0}" = "1" ]; then
  npx --prefix tools gltf-transform etc1s "$OUT/${BUILDING}_opt.glb" "$OUT/${BUILDING}_final.glb" --slots "baseColorTexture"
else
  cp "$OUT/${BUILDING}_opt.glb" "$OUT/${BUILDING}_final.glb"
fi
fi   # end of build steps (skipped by --publish)

step "6/8 validate against the database"
[ -d tools/node_modules ] || (cd tools && npm ci --no-audit --no-fund)
node tools/validate.mjs "$OUT/${BUILDING}_final.glb" "$OUT/api_layout.json"

step "7/8 publish immutable versioned file"
PREV=$(curl -fsS "$API_URL/buildings/$BUILDING/model" -H "authorization: Bearer $TOKEN" 2>/dev/null | json "['version']" 2>/dev/null || echo 0)
VERSION=$((PREV + 1))
FILE="${BUILDING}_v${VERSION}.glb"
cp "$OUT/${BUILDING}_final.glb" "$OUT/published/$FILE"
chmod 644 "$OUT/published/$FILE"   # nginx (web container) must be able to read it, whatever the umask
SHA=$(sha256sum "$OUT/published/$FILE" | cut -d' ' -f1)
BYTES=$(stat -c %s "$OUT/published/$FILE")
echo "$FILE  $BYTES bytes  sha256 $SHA"
# surroundings: merged + compressed (tools/optimize_site.mjs, ~700 KB -> ~150 KB, 9 draw calls) and published as
# <code>_site.glb next to the model; the 3D view finds it by that name (and adds ?v=<model version> against the cache)
if [ -n "${SITE_GLB:-}" ] && [ "$SITE_GLB" != none ]; then
  if [ -f "$SITE_GLB" ]; then
    node tools/optimize_site.mjs "$SITE_GLB" "$OUT/published/${BUILDING}_site.glb"
    chmod 644 "$OUT/published/${BUILDING}_site.glb"
    echo "${BUILDING}_site.glb  $(stat -c %s "$OUT/published/${BUILDING}_site.glb") bytes  (surroundings from $SITE_GLB)"
  else
    echo "WARNING: SITE_GLB=$SITE_GLB not found: the 3D view shows the building without its surroundings" >&2
  fi
fi
# .br and .gz copies: the web server sends these (web/nginx.conf), about a fifth of the model's size. They are made here and never go to git.
PACK=("$OUT/published/$FILE"); [ -f "$OUT/published/${BUILDING}_site.glb" ] && PACK+=("$OUT/published/${BUILDING}_site.glb")
node web/scripts/precompress.mjs "${PACK[@]}" && chmod 644 "$OUT/published/"*.br "$OUT/published/"*.gz 2>/dev/null \
  || echo "NOTE: no compressed copies (node 20.12+ makes them); the web server then compresses the model itself, a little less well" >&2

step "8/8 register as the active model"
GEOM=${GEOM:-$(python3 -c "import json,sys; print(json.load(open(sys.argv[1])).get('geometry_source','cad'))" "$OUT/layout.json")}
curl -fsS -X POST "$API_URL/buildings/$BUILDING/model" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"url\":\"/models/$FILE\",\"version\":$VERSION,\"sha256\":\"$SHA\",\"bytes\":$BYTES,\"geometrySource\":\"$GEOM\"}" > /dev/null
echo "DONE: model v$VERSION ($GEOM geometry) active. Open the web app -> 3D Building."
[ "$GEOM" = rough ] && echo "NOTE: approximate layout — the apps label it 'not measured'. Replace with AutoCAD plans later: scripts/build_3d.sh"
exit 0
