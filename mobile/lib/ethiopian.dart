// Ethiopian (Amete Mihret) <-> Gregorian via Julian Day Number. Port of api/src/lib/ethcal.ts (exact, round-trip tested).
const int _ethEpoch = 1724221; // JDN of 1 መስከረም 1 E.C.
const List<String> amMonths = ['መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት', 'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜ'];

int gregToJdn(int y, int m, int d) {
  final a = (14 - m) ~/ 12, yy = y + 4800 - a, mm = m + 12 * a - 3;
  return d + (153 * mm + 2) ~/ 5 + 365 * yy + yy ~/ 4 - yy ~/ 100 + yy ~/ 400 - 32045;
}

({int y, int m, int d}) jdnToGreg(int j) {
  final a = j + 32044, b = (4 * a + 3) ~/ 146097, c = a - (146097 * b) ~/ 4;
  final d = (4 * c + 3) ~/ 1461, e = c - (1461 * d) ~/ 4, m = (5 * e + 2) ~/ 153;
  return (y: 100 * b + d - 4800 + m ~/ 10, m: m + 3 - 12 * (m ~/ 10), d: e - (153 * m + 2) ~/ 5 + 1);
}

int ethToJdn(int y, int m, int d) => _ethEpoch + 365 * (y - 1) + y ~/ 4 + 30 * (m - 1) + d - 1;

({int y, int m, int d}) jdnToEth(int j) {
  final off = j - (_ethEpoch - 365), r = off % 1461, n = (r % 365) + 365 * (r ~/ 1460);
  return (y: 4 * (off ~/ 1461) + r ~/ 365 - r ~/ 1460, m: n ~/ 30 + 1, d: n % 30 + 1);
}

/// "2026-12-16" -> "7 ታኅሣሥ 2019"
String ethLabel(String iso) {
  final p = iso.substring(0, 10).split('-').map(int.parse).toList();
  final e = jdnToEth(gregToJdn(p[0], p[1], p[2]));
  return '${e.d} ${amMonths[e.m - 1]} ${e.y}';
}

String daysLabel(int? days, {String empty = '—'}) {
  if (days == null) return empty;
  if (days < 0) return '${-days} day${days == -1 ? '' : 's'} passed';
  return '$days day${days == 1 ? '' : 's'} remaining';
}
