import 'package:flutter_test/flutter_test.dart';
import 'package:fazipos_mobile/features/customers/customers_repository.dart';

void main() {
  test('Kenyan numbers become international', () {
    expect(intlPhone('0712 345 678'), '254712345678');
    expect(intlPhone('+254 712 345678'), '254712345678');
    expect(intlPhone('712345678'), '254712345678');
    expect(intlPhone('0110123456'), '254110123456');
    expect(intlPhone('00254712345678'), '254712345678');
  });
  test('rubbish gives null', () {
    expect(intlPhone(null), isNull);
    expect(intlPhone(''), isNull);
    expect(intlPhone('abc'), isNull);
    expect(intlPhone('123'), isNull);
  });
}
