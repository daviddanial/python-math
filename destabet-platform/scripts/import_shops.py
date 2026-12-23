"""Say from a CSV what kind of business is in each unit: the 3D person view furnishes the shop by it (web/src/three/shopKinds.ts).

CSV columns (header row required; lines starting with # and extra columns are ignored):
  unit         exactly as in the app, e.g. 204 or G12
  shop_type    barber | hair | beauty | nails | menswear | womenswear | clothing | lounge | bank | fastfood | office | store | empty
               left empty = not said (the 3D shows an example)

Default is a DRY RUN that prints what would change. Add --apply to write. Units that are not in the list stay as they are.
Usage: scripts/project.sh medhanialem shops [--demo | FILE.csv] [--apply]
"""
import csv
import sys

from import_units import BUILDING, call

KINDS = ("barber", "hair", "beauty", "nails", "menswear", "womenswear", "clothing", "lounge", "bank", "fastfood", "office", "store", "empty")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    apply = "--apply" in sys.argv
    if len(args) != 1:
        sys.exit(__doc__)
    want, errors = {}, []
    with open(args[0], newline="", encoding="utf-8-sig") as fh:
        lines = [(i, s) for i, s in enumerate(fh, start=1) if s.strip() and not s.lstrip().startswith("#")]
    rows = csv.DictReader([s for _, s in lines])
    if not {"unit", "shop_type"} <= {(n or "").strip().lower() for n in rows.fieldnames or []}:
        sys.exit("ERROR: the first line must name the columns unit,shop_type")
    for (i, _), r in zip(lines[1:], rows):
        r = {k.strip().lower(): (v or "").strip() for k, v in r.items() if k}
        unit, kind = r["unit"].upper(), r["shop_type"].lower() or None
        if not unit:
            continue
        if kind and kind not in KINDS:
            errors.append(f"line {i}: '{kind}' is not a kind of business. Use one of: {', '.join(KINDS)}")
        if unit in want:
            errors.append(f"line {i}: unit {unit} is in the list twice")
        want[unit] = kind
    if errors:
        sys.exit("\n".join("ERROR: " + e for e in errors))

    units = {u["unitNumber"]: u for u in call("GET", f"/units?building={BUILDING}")}
    missing = [n for n in want if n not in units]
    change = [n for n in want if n in units and units[n]["shopType"] != want[n]]
    for n in change:
        print(f"{'SET' if apply else 'would set'} unit {n}: {units[n]['shopType'] or 'not said'} -> {want[n] or 'not said'}")
    if missing:
        print("NOT IN THE APP (left out):", ", ".join(missing))
    if apply:
        for n in change:
            call("PATCH", f"/units/{units[n]['id']}", {"shopType": want[n]})
        print(f"\nDONE: {len(change)} unit(s) changed in building {BUILDING}, {len(want) - len(change) - len(missing)} already right.")
    else:
        print(f"\nDRY RUN: {len(change)} unit(s) to change. Re-run with --apply to write.")


if __name__ == "__main__":
    main()
