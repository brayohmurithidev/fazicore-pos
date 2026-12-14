import 'package:fazipos_mobile/features/import_products/product_import_screen.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('parseCsv handles quotes, commas in quotes and CRLF', () {
    final rows = parseCsv('name,price,description\r\nSoda,60,"Cold, fizzy ""500ml"""\r\nTea,40,\r\n');
    expect(rows.length, 3);
    expect(rows[1], ['Soda', '60', 'Cold, fizzy "500ml"']);
    expect(rows[2], ['Tea', '40', '']);
  });
}
