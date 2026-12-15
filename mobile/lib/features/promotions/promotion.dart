/// Automatic offers. Pure Dart, so the till can apply them offline.
///
/// The rules match the desktop app (frontend/src/lib/promotions.ts):
///  - one offer per item: the one that saves the customer the most wins;
///  - an item the cashier already discounted by hand is left alone;
///  - a "spend X, get Y% off" offer then looks at what is left to pay;
///  - a hand-typed cart discount switches the spend offer off.
library;

class Promotion {
  final int id;
  final String name;
  final String type; // percent_off | amount_off | buy_x_get_y | bundle_price | spend_discount
  final String scope; // all | category | product
  final List<int> categoryIds;
  final List<int> productIds;
  final double value;
  final int? buyQty;
  final int? getQty;
  final double? minSpend;
  final String? startsOn; // yyyy-MM-dd
  final String? endsOn;
  final List<int> days; // 0 = Sunday … 6 = Saturday; empty = every day
  final String? startTime; // happy hour 'HH:MM', with endTime
  final String? endTime;
  final bool isActive;

  const Promotion({
    required this.id,
    required this.name,
    required this.type,
    this.scope = 'all',
    this.categoryIds = const [],
    this.productIds = const [],
    this.value = 0,
    this.buyQty,
    this.getQty,
    this.minSpend,
    this.startsOn,
    this.endsOn,
    this.days = const [],
    this.startTime,
    this.endTime,
    this.isActive = true,
  });

  factory Promotion.fromJson(Map<String, dynamic> j) => Promotion(
        id: j['id'] as int,
        name: (j['name'] ?? '') as String,
        type: (j['type'] ?? '') as String,
        scope: (j['scope'] ?? 'all') as String,
        categoryIds: ((j['category_ids'] ?? const []) as List).map((e) => (e as num).toInt()).toList(),
        productIds: ((j['product_ids'] ?? const []) as List).map((e) => (e as num).toInt()).toList(),
        value: _d(j['value']) ?? 0,
        buyQty: (j['buy_qty'] as num?)?.toInt(),
        getQty: (j['get_qty'] as num?)?.toInt(),
        minSpend: _d(j['min_spend']),
        startsOn: j['starts_on'] as String?,
        endsOn: j['ends_on'] as String?,
        days: ((j['days'] ?? const []) as List).map((e) => (e as num).toInt()).toList(),
        startTime: j['start_time'] as String?,
        endTime: j['end_time'] as String?,
        isActive: (j['is_active'] ?? true) as bool,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'type': type,
        'scope': scope,
        'category_ids': categoryIds,
        'product_ids': productIds,
        'value': value,
        'buy_qty': buyQty,
        'get_qty': getQty,
        'min_spend': minSpend,
        'starts_on': startsOn,
        'ends_on': endsOn,
        'days': days,
        'start_time': startTime,
        'end_time': endTime,
        'is_active': isActive,
      };

  // The API sends money as a number or, for decimals, a string.
  static double? _d(Object? v) => v == null ? null : (v is num ? v.toDouble() : double.tryParse(v.toString()));
}

/// One cart line, as the offer rules see it.
class PromoLine {
  final int id;
  final int productId;
  final int? parentId; // a variant's parent: offers are set on the parent
  final int? categoryId;
  final double unitPrice;
  final double qty;
  final bool hasManualDiscount;

  /// What the line costs after any manual discount.
  final num netBeforeOffers;

  const PromoLine({
    required this.id,
    required this.productId,
    this.parentId,
    required this.categoryId,
    required this.unitPrice,
    required this.qty,
    required this.hasManualDiscount,
    required this.netBeforeOffers,
  });
}

class LineOffer {
  final num amount;
  final String label;
  const LineOffer(this.amount, this.label);
}

class PromoResult {
  final Map<int, LineOffer> lines;
  final LineOffer? cart;
  final num linesTotal;
  const PromoResult(this.lines, this.cart, this.linesTotal);
  static const none = PromoResult({}, null, 0);
}

String _pad(int n) => n.toString().padLeft(2, '0');
String localDate(DateTime d) => '${d.year}-${_pad(d.month)}-${_pad(d.day)}';

bool isLive(Promotion p, DateTime now) {
  if (!p.isActive) return false;
  final today = localDate(now);
  if (p.startsOn != null && today.compareTo(p.startsOn!) < 0) return false;
  if (p.endsOn != null && today.compareTo(p.endsOn!) > 0) return false;
  // Dart: Monday = 1 … Sunday = 7. The server counts Sunday = 0.
  if (p.days.isNotEmpty && !p.days.contains(now.weekday % 7)) return false;
  final s = p.startTime, e = p.endTime;
  if (s != null && e != null) {
    final t = '${_pad(now.hour)}:${_pad(now.minute)}';
    final inside = s.compareTo(e) <= 0
        ? (t.compareTo(s) >= 0 && t.compareTo(e) < 0)
        : (t.compareTo(s) >= 0 || t.compareTo(e) < 0); // runs past midnight
    if (!inside) return false;
  }
  return true;
}

bool _matches(Promotion p, PromoLine l) {
  if (p.scope == 'all') return true;
  if (p.scope == 'category') return l.categoryId != null && p.categoryIds.contains(l.categoryId);
  return p.productIds.contains(l.productId) || (l.parentId != null && p.productIds.contains(l.parentId));
}

double _round2(double v) => (v * 100).round() / 100;

double _lineSaving(Promotion p, PromoLine l) {
  final gross = _round2(l.unitPrice * l.qty);
  double saving = 0;
  switch (p.type) {
    case 'percent_off':
      saving = (gross * p.value / 100).roundToDouble();
    case 'amount_off':
      saving = p.value * l.qty;
      if (saving > gross) saving = gross;
    case 'buy_x_get_y':
      final group = (p.buyQty ?? 0) + (p.getQty ?? 0);
      if (group > 0) saving = (l.qty / group).floor() * (p.getQty ?? 0) * l.unitPrice;
    case 'bundle_price':
      final n = p.buyQty ?? 0;
      if (n >= 2) {
        final per = n * l.unitPrice - p.value;
        saving = (l.qty / n).floor() * (per > 0 ? per : 0);
      }
  }
  if (saving > gross) saving = gross;
  if (saving < 0) saving = 0;
  return _round2(saving);
}

String describePromotion(Promotion p) {
  String n(double v) => v == v.roundToDouble() ? v.toInt().toString() : v.toString();
  switch (p.type) {
    case 'percent_off':
      return '${n(p.value)}% off';
    case 'amount_off':
      return 'KES ${n(p.value)} off each';
    case 'buy_x_get_y':
      return 'Buy ${p.buyQty} get ${p.getQty} free';
    case 'bundle_price':
      return '${p.buyQty} for KES ${n(p.value)}';
    case 'spend_discount':
      return '${n(p.value)}% off when you spend KES ${n(p.minSpend ?? 0)}';
  }
  return p.name;
}

PromoResult applyPromotions(
  List<PromoLine> lines,
  List<Promotion> promos,
  DateTime now, {
  required bool manualCartDiscount,
}) {
  if (promos.isEmpty || lines.isEmpty) return PromoResult.none;
  final live = promos.where((p) => isLive(p, now)).toList();
  final lineOffers = live.where((p) => p.type != 'spend_discount').toList();
  final offers = <int, LineOffer>{};
  num linesTotal = 0;
  num remaining = 0;

  for (final l in lines) {
    LineOffer? best;
    if (!l.hasManualDiscount) {
      for (final p in lineOffers) {
        if (!_matches(p, l)) continue;
        final amount = _lineSaving(p, l);
        if (amount > 0 && (best == null || amount > best.amount)) best = LineOffer(amount, p.name);
      }
    }
    if (best != null) {
      offers[l.id] = best;
      linesTotal += best.amount;
    }
    remaining += l.netBeforeOffers - (best?.amount ?? 0);
  }

  LineOffer? cart;
  if (!manualCartDiscount) {
    for (final p in live) {
      final min = p.minSpend;
      if (p.type != 'spend_discount' || min == null || min <= 0 || remaining < min) continue;
      final amount = (remaining * p.value / 100).round();
      if (amount > 0 && (cart == null || amount > cart.amount)) cart = LineOffer(amount, p.name);
    }
  }
  return PromoResult(offers, cart, linesTotal);
}
