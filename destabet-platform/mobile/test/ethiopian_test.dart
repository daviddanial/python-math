import 'package:destabet_mobile/ethiopian.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('known dates', () {
    expect(ethLabel('2024-09-11'), '1 መስከረም 2017');
    expect(ethLabel('2023-09-12'), '1 መስከረም 2016');
    expect(ethLabel('2027-09-11'), '6 ጳጉሜ 2019');
    expect(ethLabel('2026-12-16'), '7 ታኅሣሥ 2019');
  });
  test('round trip 20 years', () {
    for (var j = gregToJdn(2015, 1, 1); j < gregToJdn(2035, 1, 1); j++) {
      final e = jdnToEth(j);
      expect(ethToJdn(e.y, e.m, e.d), j);
      final g = jdnToGreg(j);
      expect(gregToJdn(g.y, g.m, g.d), j);
    }
  });
  test('days label', () {
    expect(daysLabel(-68), '68 days passed');
    expect(daysLabel(21), '21 days remaining');
    expect(daysLabel(null, empty: 'No bill date'), 'No bill date');
  });
}
