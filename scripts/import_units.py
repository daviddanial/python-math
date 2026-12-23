"""Load a property's floors and units from a CSV into the API (onboarding a new mall).

CSV columns (header row required; extra columns are ignored):
  floor_key    ground | 1 | 2 ... | b1 (basement)
  floor_name   e.g. "Ground Floor" (used only when the floor is created)
  unit_number  exactly as on the door / in the lease: 1-8 digits or capital letters (e.g. 003, G12, 2A);
               empty = only the floor (all its rooms belong to shops of the floor below)
  size_m2      optional, >= 1
  rent_gross   monthly rent in ETB incl. VAT (0 if not rented out yet)

Default is a DRY RUN that prints what would change. Add --apply to write.
Existing units are never modified: differences are reported for you to fix in the web app.
Usage (via the wrapper, which logs in):  scripts/import_units.sh projects/medhanialem/units.csv [--apply]
"""
import csv
import json
import os
import re
import sys
import urllib.error
import urllib.request

API, TOKEN, BUILDING = (os.environ.get(k, "") for k in ("API_URL", "TOKEN", "BUILDING"))   # set by scripts/import_units.sh
FLOOR_RE = re.compile(r"^(ground|b?[0-9]{1,2})$")
UNIT_RE = re.compile(r"^[0-9A-Z]{1,8}$")


def call(method, path, body=None, ok=()):
    """One API request. `ok`: answers to give back as their number instead of stopping (e.g. 409 = the unit has a lease)."""
    head = {"authorization": "Bearer " + TOKEN, **({} if body is None else {"content-type": "application/json"})}
    req = urllib.request.Request(API + path, method=method, data=None if body is None else json.dumps(body).encode(), headers=head)
    try:
        with urllib.request.urlopen(req) as r:
            return r.status if ok else json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        if e.code in ok:
            return e.code
        sys.exit(f"API {method} {path} -> {e.code}: {e.read().decode()[:300]}")


def sort_order(key):
    return 0 if key == "ground" else -int(key[1:]) if key.startswith("b") else int(key)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    apply = "--apply" in sys.argv
    if len(args) != 1:
        sys.exit(__doc__)
    rows, errors, only_floors = [], [], {}
    with open(args[0], newline="", encoding="utf-8-sig") as fh:
        for i, r in enumerate(csv.DictReader(fh), start=2):
            r = {k.strip().lower(): (v or "").strip() for k, v in r.items() if k}
            if not any(r.values()) or r.get("floor_key", "").startswith("#"):
                continue
            fk, num = r.get("floor_key", "").lower(), r.get("unit_number", "").upper()
            if not FLOOR_RE.match(fk):
                errors.append(f"line {i}: floor_key '{fk}' must be ground, 1, 2 ... or b1")
            if fk and not num and FLOOR_RE.match(fk):          # a floor without units of its own
                only_floors[fk] = r.get("floor_name") or f"Floor {fk}"
                continue
            if not UNIT_RE.match(num):
                errors.append(f"line {i}: unit_number '{num}' must be 1-8 digits/capital letters (no spaces or dashes)")
            try:
                size = float(r["size_m2"]) if r.get("size_m2") else None
                rent = float(r.get("rent_gross") or 0)
                if size is not None and size < 1:
                    raise ValueError("size_m2 must be >= 1")
                if rent < 0:
                    raise ValueError("rent_gross must be >= 0")
            except ValueError as e:
                errors.append(f"line {i}: {e}")
                continue
            rows.append({"line": i, "floor_key": fk, "floor_name": r.get("floor_name") or ("Ground Floor" if fk == "ground" else f"Floor {fk}"),
                         "unit": num, "size": size, "rent": rent})
    seen = {}
    for r in rows:
        if r["unit"] in seen:
            errors.append(f"line {r['line']}: unit {r['unit']} already on line {seen[r['unit']]}")
        seen[r["unit"]] = r["line"]
    if errors:
        print("\n".join("ERROR: " + e for e in errors))
        sys.exit(1)

    floors = {f["floorKey"]: f for f in call("GET", f"/floors?building={BUILDING}")}
    units = {u["unitNumber"]: u for u in call("GET", f"/units?building={BUILDING}")}
    new_floors = {}
    for r in rows:
        if r["floor_key"] not in floors and r["floor_key"] not in new_floors:
            new_floors[r["floor_key"]] = r["floor_name"]
    new_floors.update({fk: name for fk, name in only_floors.items() if fk not in floors and fk not in new_floors})
    plan_units, notes = [], []
    for r in rows:
        u = units.get(r["unit"])
        if not u:
            plan_units.append(r)
            continue
        if u["floorKey"] != r["floor_key"]:
            notes.append(f"unit {r['unit']}: on floor {u['floorKey']} in the app, {r['floor_key']} in the CSV")
        if r["size"] is not None and (u["sizeM2"] is None or abs(float(u["sizeM2"]) - r["size"]) > 0.01):
            notes.append(f"unit {r['unit']}: size {u['sizeM2']} in the app, {r['size']} in the CSV")
        if abs(float(u["rentGross"]) - r["rent"]) > 0.01:
            notes.append(f"unit {r['unit']}: rent {u['rentGross']} in the app, {r['rent']} in the CSV")
    for fk, name in sorted(new_floors.items(), key=lambda kv: sort_order(kv[0])):
        print(f"{'CREATE' if apply else 'would create'} floor {fk} ({name})")
    for r in plan_units:
        size = ", %g m²" % r["size"] if r["size"] else ""
        print(f"{'CREATE' if apply else 'would create'} unit {r['unit']} on floor {r['floor_key']}{size}, rent {r['rent']:g} ETB")
    for n in notes:
        print("DIFFERS (not changed; fix in the web app if the CSV is right):", n)
    in_app_only = sorted(set(units) - set(seen))
    if in_app_only:
        print("In the app but not in the CSV (left alone):", ", ".join(in_app_only))
    if not apply:
        print(f"\nDRY RUN: {len(new_floors)} floor(s), {len(plan_units)} unit(s) to create. Re-run with --apply to write.")
        return
    for fk, name in sorted(new_floors.items(), key=lambda kv: sort_order(kv[0])):
        f = call("POST", "/floors", {"building": BUILDING, "floorKey": fk, "name": name, "sortOrder": sort_order(fk)})
        floors[fk] = {"id": f["id"], "floorKey": fk}
    for r in plan_units:
        call("POST", "/units", {"floorId": floors[r["floor_key"]]["id"], "unitNumber": r["unit"], "sizeM2": r["size"], "rentGross": r["rent"]})
    print(f"\nDONE: created {len(new_floors)} floor(s) and {len(plan_units)} unit(s) in building {BUILDING}.")


if __name__ == "__main__":
    main()
