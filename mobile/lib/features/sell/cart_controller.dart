import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/db/app_database.dart';
import '../../core/qty.dart';
import '../promotions/promotion.dart';
import '../promotions/promotions_repository.dart';

class CartLine {
  final LocalProduct product;
  final double qty;
  final num discountPct; // 0–100, per-item percentage discount
  const CartLine(this.product, this.qty, [this.discountPct = 0]);

  num get lineGross => product.price * qty;
  num get lineDiscount => discountPct > 0 ? (lineGross * discountPct / 100).round() : 0;
  num get lineTotal => lineGross - lineDiscount; // net of the item discount

  CartLine copyWith({double? qty, num? discountPct}) =>
      CartLine(product, qty ?? this.qty, discountPct ?? this.discountPct);
}

class Cart {
  /// Keyed by product id, insertion-ordered.
  final Map<int, CartLine> lines;
  final num cartDiscountPct; // 0–100, applied to the post-item-discount subtotal
  /// Automatic offers the till knows about (see features/promotions).
  final List<Promotion> promos;
  const Cart([this.lines = const {}, this.cartDiscountPct = 0, this.promos = const []]);

  Cart copyWith({Map<int, CartLine>? lines, num? cartDiscountPct, List<Promotion>? promos}) =>
      Cart(lines ?? this.lines, cartDiscountPct ?? this.cartDiscountPct, promos ?? this.promos);

  List<CartLine> get items => lines.values.toList();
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
          id: l.product.id,
          productId: l.product.id,
          categoryId: l.product.categoryId,
          unitPrice: l.product.price.toDouble(),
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
  LineOffer? offerFor(CartLine l) => offers.lines[l.product.id];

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
  /// (services, etc.) have no ceiling.
  double _cap(LocalProduct p, double wanted) {
    final w = parseQty(wanted);
    return p.trackInventory ? w.clamp(0.0, p.stockQuantity).toDouble() : w;
  }

  void add(LocalProduct p) {
    final lines = Map<int, CartLine>.from(state.lines);
    final existing = lines[p.id];
    final wanted = (existing?.qty ?? 0) + 1;
    final qty = _cap(p, wanted);
    if (qty == (existing?.qty ?? 0)) return; // already at stock ceiling
    lines[p.id] = existing == null ? CartLine(p, qty) : existing.copyWith(qty: qty);
    state = state.copyWith(lines: lines);
  }

  void addWithQty(LocalProduct p, num qty) {
    if (qty <= 0) return;
    final lines = Map<int, CartLine>.from(state.lines);
    final existing = lines[p.id];
    final wanted = (existing?.qty ?? 0) + qty.toDouble();
    final capped = _cap(p, wanted);
    if (capped == (existing?.qty ?? 0)) return;
    lines[p.id] = existing == null ? CartLine(p, capped) : existing.copyWith(qty: capped);
    state = state.copyWith(lines: lines);
  }

  void setQty(int productId, num qty) {
    final lines = Map<int, CartLine>.from(state.lines);
    if (qty <= 0) {
      lines.remove(productId);
    } else if (lines.containsKey(productId)) {
      final line = lines[productId]!;
      lines[productId] = line.copyWith(qty: _cap(line.product, qty.toDouble()));
    }
    state = state.copyWith(lines: lines);
  }

  /// Set a per-item percentage discount (0–100).
  void setItemDiscount(int productId, num pct) {
    final lines = Map<int, CartLine>.from(state.lines);
    if (lines.containsKey(productId)) {
      lines[productId] = lines[productId]!.copyWith(discountPct: pct.clamp(0, 100));
      state = state.copyWith(lines: lines);
    }
  }

  /// Set the cart-level percentage discount (0–100).
  void setCartDiscount(num pct) => state = state.copyWith(cartDiscountPct: pct.clamp(0, 100));

  void remove(int productId) {
    final lines = Map<int, CartLine>.from(state.lines)..remove(productId);
    state = state.copyWith(lines: lines);
  }

  void clear() => state = state.copyWith(lines: const {}, cartDiscountPct: 0);
}
