import 'package:flutter_test/flutter_test.dart';
import 'package:fazipos_mobile/core/db/app_database.dart';
import 'package:fazipos_mobile/core/qty.dart';
import 'package:fazipos_mobile/features/sell/cart_controller.dart';

LocalProduct _kg({double stock = 10, String unit = 'kg', bool track = true}) => LocalProduct(
      id: 1,
      name: 'Sugar',
      price: 200,
      unit: unit,
      stockQuantity: stock,
      minStock: 1,
      vatRate: 0,
      isActive: true,
      trackInventory: track,
    );

void main() {
  group('parseQty', () {
    test('accepts ints, doubles and strings, rounded to 3 decimals', () {
      expect(parseQty(5), 5.0);
      expect(parseQty(2.5), 2.5);
      expect(parseQty('0.125'), 0.125);
      expect(parseQty(0.1 + 0.2), 0.3);
      expect(parseQty(2.00049), 2.0);
    });
    test('anything unreadable is zero', () {
      expect(parseQty(null), 0);
      expect(parseQty('abc'), 0);
    });
  });

  group('fmtQty', () {
    test('whole numbers have no decimals, fractions are trimmed', () {
      expect(fmtQty(5), '5');
      expect(fmtQty(5.0), '5');
      expect(fmtQty(2.5), '2.5');
      expect(fmtQty(0.125), '0.125');
      expect(fmtQty(0.1 + 0.2), '0.3');
    });
  });

  group('qtyForJson', () {
    test('whole stays an int so the server and older code see 3, not 3.0', () {
      expect(qtyForJson(3.0), isA<int>());
      expect(qtyForJson(3.0), 3);
      expect(qtyForJson(2.5), 2.5);
    });
  });

  test('isMeasuredUnit recognises weights and volumes only', () {
    expect(isMeasuredUnit('kg'), isTrue);
    expect(isMeasuredUnit(' Litres '), isTrue);
    expect(isMeasuredUnit('pcs'), isFalse);
    expect(isMeasuredUnit(null), isFalse);
  });

  group('cart with fractional quantities', () {
    test('setQty takes an exact weight and prices it', () {
      final c = CartController()..add(_kg());
      c.setQty('1:0', 2.5);
      final line = c.state.lines['1:0']!;
      expect(line.qty, 2.5);
      expect(line.lineTotal, 500);
    });

    test('is capped at stock, including fractional stock', () {
      final c = CartController()..add(_kg(stock: 2.5));
      c.setQty('1:0', 9);
      expect(c.state.lines['1:0']!.qty, 2.5);
    });

    test('untracked products have no ceiling', () {
      final c = CartController()..add(_kg(track: false));
      c.setQty('1:0', 40.25);
      expect(c.state.lines['1:0']!.qty, 40.25);
    });

    test('repeated small additions do not drift', () {
      final c = CartController();
      final p = _kg();
      for (var i = 0; i < 10; i++) {
        c.addWithQty(p, 0.1);
      }
      expect(c.state.lines['1:0']!.qty, 1.0);
    });

    test('zero or negative removes the line', () {
      final c = CartController()..add(_kg());
      c.setQty('1:0', 0);
      expect(c.state.isEmpty, isTrue);
    });
  });
}
