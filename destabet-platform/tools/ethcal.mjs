const ETH_EPOCH = 1724221; // JDN of 1 Meskerem 1 E.C. (Amete Mihret)
export function gregToJdn(y, m, d) {
  const a = Math.floor((14 - m) / 12), yy = y + 4800 - a, mm = m + 12 * a - 3;
  return d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
}
export function jdnToGreg(j) {
  const a = j + 32044, b = Math.floor((4 * a + 3) / 146097), c = a - Math.floor(146097 * b / 4);
  const d = Math.floor((4 * c + 3) / 1461), e = c - Math.floor(1461 * d / 4), m = Math.floor((5 * e + 2) / 153);
  return { y: 100 * b + d - 4800 + Math.floor(m / 10), m: m + 3 - 12 * Math.floor(m / 10), d: e - Math.floor((153 * m + 2) / 5) + 1 };
}
export function ethToJdn(y, m, d) {
  return ETH_EPOCH + 365 * (y - 1) + Math.floor(y / 4) + 30 * (m - 1) + d - 1;
}
export function jdnToEth(j) {
  const off = j - (ETH_EPOCH - 365); // 4-year cycle anchored one year before the epoch
  const r = off % 1461, n = (r % 365) + 365 * Math.floor(r / 1460);
  const y = 4 * Math.floor(off / 1461) + Math.floor(r / 365) - Math.floor(r / 1460);
  return { y, m: Math.floor(n / 30) + 1, d: (n % 30) + 1 };
}
