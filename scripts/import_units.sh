#!/usr/bin/env bash
# Load floors + units from a CSV (see scripts/import_units.py). Dry run unless --apply.
# Usage: scripts/import_units.sh projects/medhanialem/units.csv [--apply]
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
TOKEN=$(login)
export TOKEN API_URL BUILDING="${BUILDING:-${BUILDING_CODE:-destabet}}"
python3 scripts/import_units.py "$@"
