import '../../core/db/app_database.dart';
import 'cart_controller.dart';

/// One way a product can be sold (bottle, crate, dozen...). The base unit is
/// the product itself, with a factor of 1.
class SaleUnit {
  /// Server id of the unit; null for the product's own (base) unit.
  final int? id;
  final String name;
  final double factor; // how many base units one of these holds
  final double price; // price of one of these
  final bool isDefault;
  const SaleUnit({
    required this.id,
    required this.name,
    required this.factor,
    required this.price,
    this.isDefault = false,
  });

  bool get isBase => id == null;

  /// The product sold in its own unit.
  factory SaleUnit.base(LocalProduct p) =>
      SaleUnit(id: null, name: p.unit, factor: 1, price: p.price);

  /// [j] is a unit as the server sends it. A unit with no price of its own costs
  /// the base price times its factor.
  factory SaleUnit.fromJson(Map<String, dynamic> j, double basePrice) {
    final factor = (j['conversion_factor'] as num?)?.toDouble() ?? 1;
    return SaleUnit(
      id: (j['id'] as num?)?.toInt(),
      name: (j['name'] ?? '').toString(),
      factor: factor,
      price: (j['price'] as num?)?.toDouble() ?? basePrice * factor,
      isDefault: j['is_default'] == true,
    );
  }

  @override
  bool operator ==(Object other) => other is SaleUnit && other.id == id;
  @override
  int get hashCode => id.hashCode;
}

/// The base unit first, then the product's other units, smallest first.
List<SaleUnit> unitsFor(LocalProduct p, List<Map<String, dynamic>>? raw) {
  final extra = [for (final j in raw ?? const <Map<String, dynamic>>[]) SaleUnit.fromJson(j, p.price)]
    ..sort((a, b) => a.factor.compareTo(b.factor));
  return [SaleUnit.base(p), ...extra];
}

/// A bigger unit that would cost the customer less for what is in the cart.
class UnitHint {
  final SaleUnit unit;
  final int count;
  final double remainder; // left on the original line, in its own unit
  final num saves;
  const UnitHint(this.unit, this.count, this.remainder, this.saves);
}

/// e.g. 24 bottles at 70 = 1,680 while one crate of 24 is 1,500: say so.
UnitHint? cheaperUnitHint(CartLine line, List<SaleUnit> units) {
  final cur = line.factor;
  final perBase = line.unitPrice / cur;
  UnitHint? best;
  for (final u in units) {
    if (u.factor <= cur || u.id == line.unit?.id) continue;
    final ratio = u.factor / cur;
    if ((ratio - ratio.round()).abs() > 1e-9) continue; // must fit a whole number of this line's units
    final count = (line.baseQty / u.factor).floor();
    if (count < 1) continue;
    final saves = (count * u.factor * perBase - count * u.price).round();
    if (saves > 0 && (best == null || saves > best.saves)) {
      final rem = double.parse(((line.baseQty - count * u.factor) / cur).toStringAsFixed(3));
      best = UnitHint(u, count, rem, saves);
    }
  }
  return best;
}
