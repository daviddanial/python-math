// Ethiopian (Amete Mihret) <-> Gregorian conversion via Julian Day Number. Exact; round-trip tested.
const ETH_EPOCH = 1724221; // JDN of 1 መስከረም 1 E.C.
export const AM_MONTHS = ['መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት', 'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜ'];

export function gregToJdn(y: number, m: number, d: number): number {
  const a = Math.floor((14 - m) / 12), yy = y + 4800 - a, mm = m + 12 * a - 3;
  return d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
}
export function jdnToGreg(j: number) {
  const a = j + 32044, b = Math.floor((4 * a + 3) / 146097), c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461), e = c - Math.floor((1461 * d) / 4), m = Math.floor((5 * e + 2) / 153);
  return { y: 100 * b + d - 4800 + Math.floor(m / 10), m: m + 3 - 12 * Math.floor(m / 10), d: e - Math.floor((153 * m + 2) / 5) + 1 };
}
export const ethToJdn = (y: number, m: number, d: number) => ETH_EPOCH + 365 * (y - 1) + Math.floor(y / 4) + 30 * (m - 1) + d - 1;
export function jdnToEth(j: number) {
  const off = j - (ETH_EPOCH - 365), r = off % 1461, n = (r % 365) + 365 * Math.floor(r / 1460);
  return { y: 4 * Math.floor(off / 1461) + Math.floor(r / 365) - Math.floor(r / 1460), m: Math.floor(n / 30) + 1, d: (n % 30) + 1 };
}

export function isValidEth(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d) || y < 1 || m < 1 || m > 13 || d < 1) return false;
  if (m <= 12) return d <= 30;
  return d <= (y % 4 === 3 ? 6 : 5);
}

const pad = (n: number) => String(n).padStart(2, '0');

export function isoToEth(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  const e = jdnToEth(gregToJdn(y, m, d));
  return { ...e, label: `${e.d} ${AM_MONTHS[e.m - 1]} ${e.y}` };
}
export function ethToIso(y: number, m: number, d: number): string {
  if (!isValidEth(y, m, d)) throw new Error(`Invalid Ethiopian date ${d}/${m}/${y}`);
  const g = jdnToGreg(ethToJdn(y, m, d));
  return `${g.y}-${pad(g.m)}-${pad(g.d)}`;
}
