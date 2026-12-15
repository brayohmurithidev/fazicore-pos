import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/db/app_database.dart';
import '../../core/qty.dart';
import '../promotions/promotion.dart';
import 'sale_unit.dart';
import '../promotions/promotions_repository.dart';

class CartLine {
  final LocalProduct product;
  final double qty; // how many of [unit]
  final num discountPct; // 0–100, per-item percentage discount
  /// null = the product's own unit.
  final SaleUnit? unit;
  /// For a variant: the product it belongs to. Offers are set on that parent.
  final int? parentId;
  const CartLine(this.product, this.qty, [this.discountPct = 0, this.unit, this.parentId]);

  /// Cart key: the same product in two units makes two lines.
  String get key => lineKey(product.id, unit);
  static String lineKey(int productId, SaleUnit? unit) => '$productId:${unit?.id ?? 0}';

  int get promoId => product.id * 1000000 + (unit?.id ?? 0);
  double get factor => unit?.factor ?? 1;
  num get unitPrice => unit?.price ?? product.price;
  String get unitName => unit?.name ?? product.unit;
  /// Stock this line uses, in the product's own unit.
  double get baseQty => qty * factor;

  num get lineGross => unitPrice * qty;
  num get lineDiscount => discountPct > 0 ? (lineGross * discountPct / 100).round() : 0;
  num get lineTotal => lineGross - lineDiscount; // net of the item discount

  CartLine copyWith({double? qty, num? discountPct}) =>
      CartLine(product, qty ?? this.qty, discountPct ?? this.discountPct, unit, parentId);
}

class Cart {
  /// Keyed by [CartLine.key], insertion-ordered.
  final Map<String, CartLine> lines;
  final num cartDiscountPct; // 0–100, applied to the post-item-discount subtotal
  /// Automatic offers the till knows about (see features/promotions).
  final List<Promotion> promos;
  const Cart([this.lines = const {}, this.cartDiscountPct = 0, this.promos = const []]);

  Cart copyWith({Map<String, CartLine>? lines, num? cartDiscountPct, List<Promotion>? promos}) =>
      Cart(lines ?? this.lines, cartDiscountPct ?? this.cartDiscountPct, promos ?? this.promos);

  List<CartLine> get items => lines.values.toList();

  /// How many of a product are in the cart, in whatever units it was added.
  double qtyOf(int productId) =>
      lines.values.where((l) => l.product.id == productId).fold(0.0, (s, l) => s + l.qty);

  /// Stock the cart already uses for a product, in its own unit.
  double baseQtyOf(int productId, {String? except}) => lines.values
      .where((l) => l.product.id == productId && l.key != except)
      .fold(0.0, (s, l) => s + l.baseQty);
  bool get isEmpty => lines.isEmpty;
  double get itemCount => lines.values.fold(0.0, (s, l) => s + l.qty);

  // A cart never changes after it is built, so its offers are worked out once.
  static final Expando<PromoResult> _offersCache = Expando<PromoResult>();

  /// Offers that apply right now.
  PromoResult get offers => _offersCache[this] ??= _computeOffers();

  PromoResult _computeOffers() => applyPromotions(
    [
      for (final l in lines.values)
        PromoLine(
          id: l.promoId,
          productId: l.product.id,
          parentId: l.parentId,
          categoryId: l.product.categoryId,
          unitPrice: l.unitPrice.toDouble(),
          qty: l.qty,
          hasManualDiscount: l.discountPct > 0,
          netBeforeOffers: l.lineTotal,
        ),
    ],
    promos,
    DateTime.now(),
    manualCartDiscount: cartDiscountPct > 0,
  );

  /// The offer on one line, if any.
  LineOffer? offerFor(CartLine l) => offers.lines[l.promoId];

  /// What the line costs after its manual discount and any offer.
  num lineNet(CartLine l) => l.lineTotal - (offerFor(l)?.amount ?? 0);

  /// Everything taken off one line (manual discount or offer, never both).
  num lineDiscountWithOffer(CartLine l) => l.lineDiscount + (offerFor(l)?.amount ?? 0);

  /// Offers on lines, and the whole-sale "spend more" offer.
  num get offersTotal => offers.linesTotal;
  num get cartOfferAmt => offers.cart?.amount ?? 0;

  /// Gross of all lines, before any discount.
  num get grossSubtotal => lines.values.fold<num>(0, (s, l) => s + l.lineGross);

  /// Sum of per-item discounts.
  num get itemDiscountTotal => lines.values.fold<num>(0, (s, l) => s + l.lineDiscount);

  /// Net after per-item discounts and line offers (matches the backend `subtotal`).
  num get subtotal => lines.values.fold<num>(0, (s, l) => s + lineNet(l));

  /// Cart-level discount amount (percentage of [subtotal]).
  num get cartDiscountAmt => cartDiscountPct > 0 ? (subtotal * cartDiscountPct / 100).round() : 0;

  /// Final payable amount.
  num get total => subtotal - cartDiscountAmt - cartOfferAmt;

  /// Every discount combined (item + offers + cart), for display.
  num get discountTotal => itemDiscountTotal + offersTotal + cartDiscountAmt + cartOfferAmt;
}

final cartProvider = StateNotifierProvider<CartController, Cart>((ref) => CartController(ref));

class CartController extends StateNotifier<Cart> {
  /// [ref] is only missing in tests, which then work without offers.
  CartController([Ref? ref]) : super(const Cart()) {
    // Keep the cart's offers in step with what the shop has set up.
    ref?.listen<List<Promotion>>(
      promotionsProvider,
      (_, next) => state = state.copyWith(promos: next),
      fireImmediately: true,
    );
  }

  /// Caps at on-hand stock for tracked products; untracked products
  /// (services, etc.) have no ceiling. Stock is shared by every unit of the
  /// product, so what other lines already use comes off first.
  double _cap(LocalProduct p, double wanted, {SaleUnit? unit, String? except}) {
    final w = parseQty(wanted);
    if (!p.trackInventory) return w;
    final f = unit?.factor ?? 1;
    final free = p.stockQuantity - state.baseQtyOf(p.id, except: except);
    final max = f == 1 ? free : (free / f).floorToDouble();
    return w.clamp(0.0, max < 0 ? 0.0 : max).toDouble();
  }

  void add(LocalProduct p, [SaleUnit? unit]) => addWithQty(p, 1, unit);

  void addWithQty(LocalProduct p, num qty, [SaleUnit? unit, int? parentId]) {
    if (qty <= 0) return;
    final u = (unit == null || unit.isBase) ? null : unit;
    final key = CartLine.lineKey(p.id, u);
    final lines = Map<String, CartLine>.from(state.lines);
    final existing = lines[key];
    final wanted = (existing?.qty ?? 0) + qty.toDouble();
    final capped = _cap(p, wanted, unit: u, except: key);
    if (capped == (existing?.qty ?? 0)) return; // already at stock ceiling
    lines[key] = existing == null ? CartLine(p, capped, 0, u, parentId) : existing.copyWith(qty: capped);
    state = state.copyWith(lines: lines);
  }

  void setQty(String key, num qty) {
    final lines = Map<String, CartLine>.from(state.lines);
    if (qty <= 0) {
      lines.remove(key);
    } else if (lines.containsKey(key)) {
      final line = lines[key]!;
      lines[key] = line.copyWith(qty: _cap(line.product, qty.toDouble(), unit: line.unit, except: key));
    }
    state = state.copyWith(lines: lines);
  }

  /// Set a per-item percentage discount (0–100).
  void setItemDiscount(String key, num pct) {
    final lines = Map<String, CartLine>.from(state.lines);
    if (lines.containsKey(key)) {
      lines[key] = lines[key]!.copyWith(discountPct: pct.clamp(0, 100));
      state = state.copyWith(lines: lines);
    }
  }

  /// Set the cart-level percentage discount (0–100).
  void setCartDiscount(num pct) => state = state.copyWith(cartDiscountPct: pct.clamp(0, 100));

  void remove(String key) {
    final lines = Map<String, CartLine>.from(state.lines)..remove(key);
    state = state.copyWith(lines: lines);
  }

  /// Moves [count] of a line into a bigger [unit]; whatever does not fill a
  /// whole one stays on the original line. Stock used does not change.
  void switchUnit(String key, SaleUnit unit, int count, double remainder) {
    final line = state.lines[key];
    if (line == null) return;
    final lines = Map<String, CartLine>.from(state.lines);
    if (remainder > 0) {
      lines[key] = line.copyWith(qty: remainder);
    } else {
      lines.remove(key);
    }
    final target = CartLine.lineKey(line.product.id, unit);
    final ex = lines[target];
    lines[target] = ex == null
        ? CartLine(line.product, count.toDouble(), line.discountPct, unit, line.parentId)
        : ex.copyWith(qty: ex.qty + count);
    state = state.copyWith(lines: lines);
  }

  void clear() => state = state.copyWith(lines: const {}, cartDiscountPct: 0);
}
