import 'package:flutter_test/flutter_test.dart';
import 'package:fazipos_mobile/core/db/app_database.dart';
import 'package:fazipos_mobile/features/sell/cart_controller.dart';
import 'package:fazipos_mobile/features/sell/sale_unit.dart';

LocalProduct soda({double stock = 100}) => LocalProduct(
      id: 7, name: 'Soda', price: 70, unit: 'bottle', stockQuantity: stock, minStock: 0,
      vatRate: 0, isActive: true, trackInventory: true,
    );

const crate = SaleUnit(id: 3, name: 'Crate', factor: 24, price: 1500);

void main() {
  test('a crate and a bottle are separate lines sharing one stock', () {
    final c = CartController();
    c.add(soda(stock: 30), crate);
    c.addWithQty(soda(stock: 30), 10); // only 6 bottles are left after a crate
    expect(c.state.lines.length, 2);
    expect(c.state.lines['7:0']!.qty, 6);
    expect(c.state.baseQtyOf(7), 30);
  });

  test('line total uses the unit price', () {
    final c = CartController()..add(soda(), crate);
    expect(c.state.total, 1500);
  });

  test('hint: 24 bottles at 70 beats a crate at 1500', () {
    final c = CartController()..addWithQty(soda(), 26);
    final line = c.state.lines['7:0']!;
    final hint = cheaperUnitHint(line, [SaleUnit.base(soda()), crate])!;
    expect(hint.count, 1);
    expect(hint.remainder, 2);
    expect(hint.saves, 180);
    c.switchUnit(line.key, hint.unit, hint.count, hint.remainder);
    expect(c.state.lines['7:0']!.qty, 2);
    expect(c.state.lines['7:3']!.qty, 1);
    expect(c.state.total, 1500 + 140);
  });

  test('no hint when the bigger unit is not cheaper', () {
    final c = CartController()..addWithQty(soda(), 24);
    const dear = SaleUnit(id: 4, name: 'Crate', factor: 24, price: 1700);
    expect(cheaperUnitHint(c.state.lines['7:0']!, [dear]), isNull);
  });
}
