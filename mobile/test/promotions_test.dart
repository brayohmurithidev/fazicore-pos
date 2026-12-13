import 'package:flutter_test/flutter_test.dart';
import 'package:fazipos_mobile/core/db/app_database.dart';
import 'package:fazipos_mobile/features/promotions/promotion.dart';
import 'package:fazipos_mobile/features/sell/cart_controller.dart';

// Saturday 12 Dec 2026, 10:00 (Dart weekday 6; the server's day number is also 6).
final _sat = DateTime(2026, 12, 12, 10);

Promotion _p({
  String type = 'percent_off',
  double value = 10,
  String scope = 'all',
  List<int> categoryIds = const [],
  List<int> productIds = const [],
  int? buyQty,
  int? getQty,
  double? minSpend,
  String? startsOn,
  String? endsOn,
  List<int> days = const [],
  String? startTime,
  String? endTime,
  bool isActive = true,
  int id = 1,
  String name = 'x',
}) =>
    Promotion(
      id: id, name: name, type: type, scope: scope, categoryIds: categoryIds,
      productIds: productIds, value: value, buyQty: buyQty, getQty: getQty,
      minSpend: minSpend, startsOn: startsOn, endsOn: endsOn, days: days, startTime: startTime, endTime: endTime, isActive: isActive,
    );

PromoLine _line({double qty = 3, double price = 100, num? net, bool manual = false}) => PromoLine(
      id: 1, productId: 1, categoryId: 5, unitPrice: price, qty: qty,
      hasManualDiscount: manual, netBeforeOffers: net ?? price * qty,
    );

PromoResult _apply(List<PromoLine> l, List<Promotion> p, {bool cartDisc = false}) =>
    applyPromotions(l, p, _sat, manualCartDiscount: cartDisc);

void main() {
  group('line offers', () {
    test('10% of 300', () => expect(_apply([_line()], [_p()]).lines[1]!.amount, 30));
    test('KES 20 off each x3',
        () => expect(_apply([_line()], [_p(type: 'amount_off', value: 20)]).lines[1]!.amount, 60));
    test('buy 2 get 1, qty 3 -> 1 free',
        () => expect(_apply([_line()], [_p(type: 'buy_x_get_y', buyQty: 2, getQty: 1)]).lines[1]!.amount, 100));
    test('buy 2 get 1, qty 5 -> still 1 free',
        () => expect(_apply([_line(qty: 5)], [_p(type: 'buy_x_get_y', buyQty: 2, getQty: 1)]).lines[1]!.amount, 100));
    test('3 for 250 with qty 7 -> 2 bundles save 100',
        () => expect(_apply([_line(qty: 7)], [_p(type: 'bundle_price', value: 250, buyQty: 3)]).lines[1]!.amount, 100));
    test('a bundle dearer than the normal price saves nothing',
        () => expect(_apply([_line()], [_p(type: 'bundle_price', value: 400, buyQty: 3)]).lines[1], isNull));
    test('the better of two offers wins', () {
      final r = _apply([_line()], [_p(), _p(id: 2, name: 'big', value: 50)]);
      expect(r.lines[1]!.label, 'big');
    });
    test('an item discounted by hand is left alone',
        () => expect(_apply([_line(manual: true, net: 270)], [_p()]).lines[1], isNull));
    test('category scope', () {
      expect(_apply([_line()], [_p(scope: 'category', categoryIds: [9])]).lines[1], isNull);
      expect(_apply([_line()], [_p(scope: 'category', categoryIds: [5])]).lines[1]!.amount, 30);
    });
    test('product scope',
        () => expect(_apply([_line()], [_p(scope: 'product', productIds: [1])]).lines[1]!.amount, 30));
  });

  group('when an offer is live', () {
    test('weekday', () {
      expect(isLive(_p(days: [6]), _sat), isTrue); // Saturday
      expect(isLive(_p(days: [1]), _sat), isFalse); // Monday
      expect(isLive(_p(days: [0]), DateTime(2026, 12, 13)), isTrue); // Sunday is 0, not 7
    });
    test('dates', () {
      expect(isLive(_p(startsOn: '2026-12-13'), _sat), isFalse);
      // happy hour: _sat is 10:00
      expect(isLive(_p(startTime: '09:00', endTime: '11:00'), _sat), isTrue);
      expect(isLive(_p(startTime: '17:00', endTime: '19:00'), _sat), isFalse);
      expect(isLive(_p(startTime: '22:00', endTime: '11:00'), _sat), isTrue); // runs past midnight
      expect(isLive(_p(endsOn: '2026-12-12'), _sat), isTrue);
      expect(isLive(_p(endsOn: '2026-12-11'), _sat), isFalse);
    });
    test('switched off', () => expect(isLive(_p(isActive: false), _sat), isFalse));
  });

  group('spend offers', () {
    final spend = _p(type: 'spend_discount', value: 5, minSpend: 500, id: 3, name: 'spend');
    test('5% of 600', () => expect(_apply([_line(qty: 6)], [spend]).cart!.amount, 30));
    test('below the threshold', () => expect(_apply([_line()], [spend]).cart, isNull));
    test('off when the cashier typed a cart discount',
        () => expect(_apply([_line(qty: 6)], [spend], cartDisc: true).cart, isNull));
    test('looks at what is left after line offers', () {
      final r = _apply([_line(qty: 6, price: 125)], [_p(value: 20), spend]);
      expect(r.cart!.amount, 30); // 750 - 150 = 600 -> 5%
    });
    test('not met once a line offer lowers the bill',
        () => expect(_apply([_line(qty: 6)], [_p(value: 20), spend]).cart, isNull));
  });

  group('in the cart', () {
    LocalProduct product() => LocalProduct(
          id: 1, name: 'Soda', price: 100.0, unit: 'pcs', stockQuantity: 50.0, minStock: 5.0,
          vatRate: 0, isActive: true, trackInventory: true, categoryId: 5,
        );

    test('offers flow into subtotal, total and the per-line discount', () {
      final line = CartLine(product(), 3);
      final cart = Cart({'1:0': line}, 0, [_p(type: 'buy_x_get_y', buyQty: 2, getQty: 1)]);
      expect(cart.offersTotal, 100); // buy 2 get 1 free on 3 x 100
      expect(cart.subtotal, 300 - cart.offersTotal);
      expect(cart.total, cart.subtotal);
      expect(cart.lineDiscountWithOffer(line), cart.offersTotal);
    });

    test('no offers means nothing changes', () {
      final cart = Cart({'1:0': CartLine(product(), 3)});
      expect(cart.total, 300);
      expect(cart.discountTotal, 0);
    });
  });

  test('Promotion.fromJson reads decimals sent as strings', () {
    final p = Promotion.fromJson({
      'id': 1, 'name': 'n', 'type': 'amount_off', 'scope': 'all', 'category_ids': [], 'product_ids': [],
      'value': '20.00', 'buy_qty': null, 'get_qty': null, 'min_spend': '500.00',
      'starts_on': null, 'ends_on': null, 'days': [6], 'is_active': true,
    });
    expect(p.value, 20);
    expect(p.minSpend, 500);
    expect(p.days, [6]);
  });
}
