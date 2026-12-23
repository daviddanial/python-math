"""Join shops and add units as a building plan says (DESTABET): scripts/project.sh <name> lower-floors [--apply] [--end-leases]

CSV columns (lines starting with # are notes):
  floor_key, floor_name   ground | 1 | 2 ... | b1; the floor is created when it is not there yet
  unit_number             the shop or unit; empty = only the floor (a floor whose shops all belong to units below)
  shop_type               optional: what the 3D person view shows in it (web/src/three/shopKinds.ts)
  size_m2                 optional
  joins                   the units that became part of this one, separated by spaces

What it does, and never more than that:
  * creates a floor or a unit that is missing (rent 0: set it in the app);
  * for a shop that joins others: writes its size and, when nobody has chosen one yet, its shop type. Rent, tenant and
    lease stay as they are;
  * takes the joined units out of the app (they stay in the database, marked as deleted) - only while they have no
    running or draft lease. The others are listed: end or move the lease in the app, then run this again.
Units that are not named in the file are left alone. Running it twice changes nothing the second time.

--end-leases   FOR TEST DATA: ends the running leases on the joined units first (status "terminated", like the button on
               the tenant's page), so that nothing has to wait. Do not use it once real tenants are in the app.
Default is a DRY RUN. Needs only Python 3 (no packages); the wrapper logs in.
"""
import csv
import re
import sys

from import_units import API, BUILDING, FLOOR_RE, UNIT_RE, call, sort_order  # noqa: F401  (same API helper, same checks)


def read(path):
    rows, errors = [], []
    with open(path, newline="", encoding="utf-8-sig") as fh:
        lines = [(i, s) for i, s in enumerate(fh, start=1) if s.strip() and not s.lstrip().startswith("#")]
    for (i, _), r in zip(lines[1:], csv.DictReader([s for _, s in lines])):
        r = {k.strip().lower(): (v or "").strip() for k, v in r.items() if k}
        fk, num = r.get("floor_key", "").lower(), r.get("unit_number", "").upper()
        joins = [j.upper() for j in re.split(r"[\s;]+", r.get("joins", "")) if j]
        if not FLOOR_RE.match(fk):
            errors.append(f"line {i}: floor_key '{fk}' must be ground, 1, 2 ... or b1")
        for n in ([num] if num else []) + joins:
            if not UNIT_RE.match(n):
                errors.append(f"line {i}: '{n}' is not a unit number (1-8 digits/capital letters)")
        try:
            size = float(r["size_m2"]) if r.get("size_m2") else None
        except ValueError:
            errors.append(f"line {i}: size_m2 '{r['size_m2']}' is not a number")
            size = None
        rows.append({"floor": fk, "name": r.get("floor_name") or ("Ground Floor" if fk == "ground" else f"Floor {fk}"),
                     "unit": num, "type": r.get("shop_type", "").lower() or None, "size": size, "joins": joins})
    seen = {}
    for r in rows:
        for n in ([r["unit"]] if r["unit"] else []) + r["joins"]:
            if n in seen:
                errors.append(f"unit {n} is named twice in the file")
            seen[n] = 1
    if errors:
        sys.exit("\n".join("ERROR: " + e for e in errors))
    return rows


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    apply, end_leases = "--apply" in sys.argv, "--end-leases" in sys.argv
    if len(args) != 1:
        sys.exit(__doc__)
    rows = read(args[0])
    floors = {f["floorKey"]: f for f in call("GET", f"/floors?building={BUILDING}")}
    units = {u["unitNumber"]: u for u in call("GET", f"/units?building={BUILDING}")}
    if "--check" in sys.argv:          # before a model is built: has this been done at all?
        sys.exit(3 if any(r["floor"] not in floors for r in rows) else 0)
    do = "" if apply else "would "
    n = {"floor": 0, "unit": 0, "shop": 0, "gone": 0, "lease": 0}
    waiting, notes = [], []
    for r in rows:
        if r["floor"] not in floors:
            n["floor"] += 1
            print(f"{do}create floor {r['floor']} ({r['name']})")
            floors[r["floor"]] = call("POST", "/floors", {"building": BUILDING, "floorKey": r["floor"], "name": r["name"], "sortOrder": sort_order(r["floor"])}) if apply else {}
        if not r["unit"]:
            continue
        u = units.get(r["unit"])
        if u is None:
            n["unit"] += 1
            print(f"{do}create unit {r['unit']} on floor {r['floor']}" + (f", {r['size']:g} m²" if r["size"] else "") + (f", {r['type']}" if r["type"] else ""))
            if apply:
                call("POST", "/units", {"floorId": floors[r["floor"]]["id"], "unitNumber": r["unit"], "sizeM2": r["size"], "rentGross": 0, "shopType": r["type"]})
        elif u["floorKey"] != r["floor"]:
            notes.append(f"unit {r['unit']} is on floor {u['floorKey']} in the app, {r['floor']} in the file: left alone")
        elif r["joins"]:
            body = {}
            if r["size"] and (u["sizeM2"] is None or abs(float(u["sizeM2"]) - r["size"]) > 0.5):
                body["sizeM2"] = r["size"]
            if r["type"] and not u.get("shopType"):
                body["shopType"] = r["type"]
            if body:
                n["shop"] += 1
                print(f"{do}change unit {r['unit']}: " + ", ".join(f"size {u['sizeM2'] or '-'} -> {v:g} m²" if k == "sizeM2" else f"shown as {v}" for k, v in body.items()))
                if apply:
                    call("PATCH", f"/units/{u['id']}", body)
        out = []
        for j in r["joins"]:
            old = units.get(j)
            if old is None:
                continue                              # already gone (or never there)
            if old.get("leaseId") and end_leases:
                n["lease"] += 1
                print(f"{do}end the lease on unit {j} (tenant {old.get('tenantName')})")
                if apply:
                    call("PATCH", f"/leases/{old['leaseId']}", {"action": "terminate"})
            elif old.get("leaseId") or old["status"] == "occupied":
                waiting.append(f"{j} -> {r['unit']}" + (f" (tenant {old['tenantName']})" if old.get("tenantName") else ""))
                continue
            if apply:
                code = call("DELETE", f"/units/{old['id']}", ok=(204, 409))
                if code == 409:                       # a draft lease: the list does not show it
                    waiting.append(f"{j} -> {r['unit']} (a draft lease)")
                    continue
            out.append(j)
        if out:
            n["gone"] += len(out)
            print(f"{do}take out {len(out)} unit(s) that are part of {r['unit']} now: {' '.join(out)}")
    for t in notes:
        print("NOTE:", t)
    if waiting:
        print("\nSTILL RENTED, so not taken out. End the lease or move it to the joined shop in the app, then run this again")
        print("(only test data in the app? then add --end-leases):")
        print("  " + "\n  ".join(waiting))
        print("  (until then the 3D model cannot be built for them: they have no place of their own in the new plan)")
    what = f"{n['floor']} floor(s) and {n['unit']} unit(s) {'created' if apply else 'to create'}, {n['shop']} joined shop(s) {'changed' if apply else 'to change'}, {n['gone']} unit(s) {'taken out' if apply else 'to take out'}" \
        + (f", {n['lease']} lease(s) {'ended' if apply else 'to end'}" if n["lease"] else "")
    print(f"\n{'DONE' if apply else 'DRY RUN'}: {what}, {len(waiting)} waiting." + ("" if apply else " Re-run with --apply to write."))


if __name__ == "__main__":
    main()
