#!/usr/bin/env bash
# Black-box checks against the running stack. Exit 1 on the first failure.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
pass() { printf 'PASS %s\n' "$*"; }
fail() { printf 'FAIL %s\n' "$*"; exit 1; }
curl -fsS "$API_URL/health" | grep -q '"ok":true' && pass health || fail health
curl -fsS -o /dev/null "${API_URL%/api/v1}/" && pass "web index" || fail "web index"
curl -fsS -o /dev/null "${API_URL%/api/v1}/basis/basis_transcoder.wasm" && pass "basis decoder served" || fail "basis decoder"
TOKEN=$(login) && pass login || fail login
H="authorization: Bearer $TOKEN"
N=$(curl -fsS "$API_URL/floors" -H "$H" | python3 -c "import json,sys; print(len(json.load(sys.stdin)))"); [ "$N" -ge 1 ] && pass "floors ($N)" || fail floors
curl -fsS "$API_URL/units" -H "$H" | python3 -c "import json,sys; u=json.load(sys.stdin); assert all(abs(x['baseRent']*1.15-x['rentWithVat'])<0.02 for x in u)" && pass "VAT derivation" || fail VAT
curl -fsS "$API_URL/buildings/${BUILDING:-${BUILDING_CODE:-destabet}}/unit-status" -H "$H" | grep -q '"units"' && pass "unit-status" || fail unit-status
if M=$(curl -fsS "$API_URL/buildings/${BUILDING:-${BUILDING_CODE:-destabet}}/model" -H "$H" 2>/dev/null); then
  URL=$(echo "$M" | json "['url']")
  CT=$(curl -fsS -o /dev/null -w '%{content_type}' "${API_URL%/api/v1}$URL")
  [ "$CT" = "model/gltf-binary" ] && pass "model served ($URL, $CT)" || fail "model content-type $CT"
else
  echo "SKIP model (none registered yet — run scripts/build_3d.sh)"
fi
echo "ALL SMOKE TESTS PASSED"
