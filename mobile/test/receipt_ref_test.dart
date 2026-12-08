import 'package:flutter_test/flutter_test.dart';
import 'package:fazipos_mobile/core/receipt_ref.dart';

void main() {
  group('deviceCode', () {
    test('is the first four hex digits of the device id, upper case', () {
      expect(deviceCode('a3f9c2d1-1111-4222-8333-444455556666'), 'A3F9');
    });

    test('ignores dashes and pads a short id', () {
      expect(deviceCode('a-3f9'), 'A3F9');
      expect(deviceCode('ab'), 'AB00');
    });
  });

  group('formatReceiptRef', () {
    const id = 'a3f9c2d1-1111-4222-8333-444455556666';

    test('pads the counter to six digits', () {
      expect(formatReceiptRef(id, 1), 'A3F9-000001');
      expect(formatReceiptRef(id, 123), 'A3F9-000123');
    });

    test('keeps counting past six digits', () {
      expect(formatReceiptRef(id, 1234567), 'A3F9-1234567');
    });

    test('two devices never share a code by accident for these ids', () {
      expect(
        formatReceiptRef('b7e1c2d1-0000-4000-8000-000000000000', 1),
        isNot(formatReceiptRef(id, 1)),
      );
    });
  });
}
