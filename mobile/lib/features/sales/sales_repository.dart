import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../core/providers.dart';
import '../../core/qty.dart';

class OrderItem {
  final int id;
  final String productName;
  final String? productSku;
  final double quantity;
  final num unitPrice;
  final num total;
  final String? unitName;
  final double returnedQuantity;

  OrderItem({
    required this.id,
    required this.productName,
    this.productSku,
    required this.quantity,
    required this.unitPrice,
    required this.total,
    this.unitName,
    this.returnedQuantity = 0,
  });

  double get returnable => quantity - returnedQuantity;

  factory OrderItem.fromJson(Map<String, dynamic> j) => OrderItem(
        id: j['id'] as int,
        productName: (j['product_name'] ?? '') as String,
        productSku: j['product_sku'] as String?,
        quantity: parseQty(j['quantity']),
        unitPrice: (j['unit_price'] ?? 0) as num,
        total: (j['total'] ?? 0) as num,
        unitName: j['unit_name'] as String?,
        returnedQuantity: parseQty(j['returned_quantity'] ?? 0),
      );
}

class Order {
  final int id;
  final String orderNumber;
  final String status;
  final String paymentMethod;
  final String paymentStatus;
  final num subtotal;
  final num taxAmount;
  final num discountAmount;
  final num total;
  final String? cashierName;
  final String? creditCustomerName;
  final num amountPaid;
  final String? notes;
  final DateTime createdAt;
  final List<OrderItem> items;

  Order({
    required this.id,
    required this.orderNumber,
    required this.status,
    required this.paymentMethod,
    required this.paymentStatus,
    required this.subtotal,
    required this.taxAmount,
    required this.discountAmount,
    required this.total,
    this.cashierName,
    this.creditCustomerName,
    this.amountPaid = 0,
    this.notes,
    required this.createdAt,
    required this.items,
  });

  /// Sold on credit and not fully paid yet.
  bool get owesMoney => paymentMethod == 'credit' && !isVoided && amountPaid + 0.005 < total;
  bool get hasReturns => items.any((i) => i.returnedQuantity > 0);

  bool get isVoided => status == 'voided' || status == 'cancelled' || status == 'refunded';

  factory Order.fromJson(Map<String, dynamic> j) => Order(
        id: j['id'] as int,
        orderNumber: (j['order_number'] ?? '') as String,
        status: (j['status'] ?? '').toString(),
        paymentMethod: (j['payment_method'] ?? '').toString(),
        paymentStatus: (j['payment_status'] ?? '').toString(),
        subtotal: (j['subtotal'] ?? 0) as num,
        taxAmount: (j['tax_amount'] ?? 0) as num,
        discountAmount: (j['discount_amount'] ?? 0) as num,
        total: (j['total'] ?? 0) as num,
        cashierName: j['cashier_name'] as String?,
        creditCustomerName: j['credit_customer_name'] as String?,
        amountPaid: (j['amount_paid'] ?? 0) as num,
        notes: j['notes'] as String?,
        createdAt: DateTime.parse(j['created_at'] as String).toLocal(),
        items: ((j['items'] ?? []) as List)
            .map((e) => OrderItem.fromJson(e as Map<String, dynamic>))
            .toList(),
      );
}

class SalesFilter {
  final String search;
  final String? paymentMethod; // null = all
  final DateTime? from;
  final DateTime? to;

  const SalesFilter({this.search = '', this.paymentMethod, this.from, this.to});

  bool get isActive => search.isNotEmpty || paymentMethod != null || from != null || to != null;
  int get activeCount =>
      (paymentMethod != null ? 1 : 0) + ((from != null || to != null) ? 1 : 0);

  SalesFilter copyWith({
    String? search,
    String? paymentMethod,
    DateTime? from,
    DateTime? to,
    bool clearPayment = false,
    bool clearDates = false,
  }) =>
      SalesFilter(
        search: search ?? this.search,
        paymentMethod: clearPayment ? null : (paymentMethod ?? this.paymentMethod),
        from: clearDates ? null : (from ?? this.from),
        to: clearDates ? null : (to ?? this.to),
      );
}

final salesFilterProvider = StateProvider.autoDispose<SalesFilter>((_) => const SalesFilter());

final _ymd = DateFormat('yyyy-MM-dd');

/// GET /orders/ with the active filters applied.
final salesProvider = FutureProvider.autoDispose<List<Order>>((ref) async {
  final api = ref.read(apiClientProvider);
  final f = ref.watch(salesFilterProvider);
  final res = await api.dio.get('/orders/', queryParameters: {
    'limit': 200,
    if (f.search.trim().isNotEmpty) 'search': f.search.trim(),
    if (f.paymentMethod != null) 'payment_method': f.paymentMethod,
    if (f.from != null) 'date_from': _ymd.format(f.from!),
    if (f.to != null) 'date_to': _ymd.format(f.to!),
  });
  return (res.data as List)
      .map((e) => Order.fromJson(e as Map<String, dynamic>))
      .toList();
});

/// GET /orders/{id}
final saleDetailProvider =
    FutureProvider.autoDispose.family<Order, int>((ref, id) async {
  final api = ref.read(apiClientProvider);
  final res = await api.dio.get('/orders/$id');
  return Order.fromJson(res.data as Map<String, dynamic>);
});

/// POST /orders/{id}/return. [lines] maps order item id -> quantity to return.
/// Cashiers need a manager/admin [pin].
Future<void> returnOrderItems(
  WidgetRef ref,
  int orderId,
  Map<int, double> lines, {
  String? reason,
  bool restock = true,
  String? pin,
}) async {
  final api = ref.read(apiClientProvider);
  await api.dio.post('/orders/$orderId/return', data: {
    'items': [
      for (final e in lines.entries) {'order_item_id': e.key, 'quantity': e.value},
    ],
    if (reason != null && reason.trim().isNotEmpty) 'reason': reason.trim(),
    'restock': restock,
    if (pin != null && pin.isNotEmpty) 'pin': pin,
  });
  ref.invalidate(saleDetailProvider(orderId));
  ref.invalidate(salesProvider);
}
