/**
 * The next free number on a floor, in the way its units are numbered already: 227 after 226, G13 after G12, 005 after 004.
 * A floor without units starts at G01 (ground), U01 (underground) or 101, 201 …
 * `taken`: names that are in use for something else (pieces of the 3D model).
 */
export function nextNumber(floorKey: string, units: { unitNumber: string; floorKey: string }[], taken: Iterable<string> = []): string {
  const used = new Set([...units.map((u) => u.unitNumber), ...taken]);
  const rows = new Map<string, number[]>();   // the ways of numbering on this floor: "beginning|how many digits"
  for (const u of units) {
    const m = u.floorKey === floorKey ? /^(.*?)(\d+)$/.exec(u.unitNumber) : null;
    if (m) rows.set(`${m[1]}|${m[2].length}`, [...(rows.get(`${m[1]}|${m[2].length}`) ?? []), Number(m[2])]);
  }
  const first = floorKey === 'ground' ? ['G', 2, 1] : floorKey === 'b1' ? ['U', 2, 1] : /^b\d/.test(floorKey) ? [`U${floorKey.slice(1)}`, 2, 1] : [floorKey, 2, 1];
  const usual = [...rows].sort((a, b) => b[1].length - a[1].length)[0];
  const [begin, digits, from] = usual ? [usual[0].split('|')[0], Number(usual[0].split('|')[1]), Math.max(...usual[1]) + 1] : first as [string, number, number];
  for (let n = from; ; n++) {
    const s = `${begin}${String(n).padStart(digits, '0')}`;
    if (!used.has(s)) return s;
  }
}
