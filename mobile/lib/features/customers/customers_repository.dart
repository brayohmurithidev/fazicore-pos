import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';

class Customer {
  final int id;
  final String name;
  final String? email;
  final String? phone;
  final String? address;
  final String? notes;
  final int loyaltyPoints;
  final num totalSpent;
  final int totalOrders;
  final num creditBalance;
  final bool isActive;

  Customer({
    required this.id,
    required this.name,
    this.email,
    this.phone,
    this.address,
    this.notes,
    required this.loyaltyPoints,
    required this.totalSpent,
    required this.totalOrders,
    required this.creditBalance,
    required this.isActive,
  });

  factory Customer.fromJson(Map<String, dynamic> j) => Customer(
        id: j['id'] as int,
        name: j['name'] as String,
        email: j['email'] as String?,
        phone: j['phone'] as String?,
        address: j['address'] as String?,
        notes: j['notes'] as String?,
        loyaltyPoints: (j['loyalty_points'] ?? 0) as int,
        totalSpent: (j['total_spent'] ?? 0) as num,
        totalOrders: (j['total_orders'] ?? 0) as int,
        creditBalance: (j['credit_balance'] ?? 0) as num,
        isActive: (j['is_active'] ?? true) as bool,
      );
}

/// Phone number in international form without "+" (Kenyan numbers: 0712... or 712... become 254712...).
String? intlPhone(String? raw) {
  if (raw == null) return null;
  var d = raw.replaceAll(RegExp(r'[^0-9]'), '');
  if (d.isEmpty) return null;
  if (d.startsWith('00')) d = d.substring(2);
  if (d.startsWith('0')) d = '254${d.substring(1)}';
  if (d.length == 9 && (d.startsWith('7') || d.startsWith('1'))) d = '254$d';
  return d.length >= 11 ? d : null;
}

final customerSearchProvider = StateProvider.autoDispose<String>((_) => '');

/// GET /customers/?q=<term>
final customersProvider = FutureProvider.autoDispose<List<Customer>>((ref) async {
  final api = ref.read(apiClientProvider);
  final q = ref.watch(customerSearchProvider).trim();
  final res = await api.dio.get('/customers/', queryParameters: {
    if (q.isNotEmpty) 'q': q,
    'limit': 200,
  });
  return (res.data as List)
      .map((e) => Customer.fromJson(e as Map<String, dynamic>))
      .toList();
});

/// GET /customers/{id}
final customerDetailProvider =
    FutureProvider.autoDispose.family<Customer, int>((ref, id) async {
  final api = ref.read(apiClientProvider);
  final res = await api.dio.get('/customers/$id');
  return Customer.fromJson(res.data as Map<String, dynamic>);
});

class CreditInvoice {
  final int id;
  final String orderNumber;
  final num total;
  final num amountPaid;
  final num outstanding;
  final DateTime createdAt;
  CreditInvoice({
    required this.id,
    required this.orderNumber,
    required this.total,
    required this.amountPaid,
    required this.outstanding,
    required this.createdAt,
  });
  factory CreditInvoice.fromJson(Map<String, dynamic> j) => CreditInvoice(
        id: j['id'] as int,
        orderNumber: (j['order_number'] ?? '') as String,
        total: (j['total'] ?? 0) as num,
        amountPaid: (j['amount_paid'] ?? 0) as num,
        outstanding: (j['outstanding'] ?? 0) as num,
        createdAt: DateTime.parse(j['created_at'] as String).toLocal(),
      );
}

class CreditPayment {
  final int id;
  final num amount;
  final String method;
  final String? ref;
  final DateTime createdAt;
  CreditPayment({required this.id, required this.amount, required this.method, this.ref, required this.createdAt});
  factory CreditPayment.fromJson(Map<String, dynamic> j) => CreditPayment(
        id: j['id'] as int,
        amount: (j['amount'] ?? 0) as num,
        method: (j['payment_method'] ?? 'cash') as String,
        ref: j['mpesa_ref'] as String?,
        createdAt: DateTime.parse(j['created_at'] as String).toLocal(),
      );
}

/// GET /customers/{id}/invoices - credit sales, newest first
final creditInvoicesProvider =
    FutureProvider.autoDispose.family<List<CreditInvoice>, int>((ref, id) async {
  final res = await ref.read(apiClientProvider).dio.get('/customers/$id/invoices');
  return (res.data as List).map((e) => CreditInvoice.fromJson(e as Map<String, dynamic>)).toList();
});

/// GET /customers/{id}/payments
final creditPaymentsProvider =
    FutureProvider.autoDispose.family<List<CreditPayment>, int>((ref, id) async {
  final res = await ref.read(apiClientProvider).dio.get('/customers/$id/payments');
  return (res.data as List).map((e) => CreditPayment.fromJson(e as Map<String, dynamic>)).toList();
});

/// Record money received from a customer. It goes against the oldest unpaid credit sales first,
/// one payment line per sale, so each receipt shows what is still owed. Anything left over is
/// recorded on the account.
Future<void> recordCreditPayment(
  WidgetRef ref, {
  required int customerId,
  required num amount,
  required String method,
  String? mpesaRef,
  required List<CreditInvoice> invoices,
}) async {
  final dio = ref.read(apiClientProvider).dio;
  var left = amount.toDouble();
  final open = invoices.where((i) => i.outstanding > 0).toList()
    ..sort((a, b) => a.createdAt.compareTo(b.createdAt));
  Future<void> post(num amt, int? orderId) => dio.post('/customers/$customerId/payments', data: {
        'amount': amt,
        'payment_method': method,
        if (orderId != null) 'order_id': orderId,
        if (mpesaRef != null && mpesaRef.isNotEmpty) 'mpesa_ref': mpesaRef,
      });
  for (final inv in open) {
    if (left <= 0) break;
    final part = left < inv.outstanding.toDouble() ? left : inv.outstanding.toDouble();
    await post(part, inv.id);
    left -= part;
  }
  if (left > 0.005) await post(left, null);
}
