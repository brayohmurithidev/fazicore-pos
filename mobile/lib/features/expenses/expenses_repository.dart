import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';
import '../sync/outbox.dart';

const expenseCategories = [
  'rent', 'utilities', 'salaries', 'supplies', 'transport', 'marketing', 'maintenance', 'other',
];

class Expense {
  final int id;
  final String category;
  final double amount;
  final String? description;
  final DateTime date;
  final bool fromTill;

  Expense({
    required this.id,
    required this.category,
    required this.amount,
    this.description,
    required this.date,
    required this.fromTill,
  });

  factory Expense.fromJson(Map<String, dynamic> j) => Expense(
        id: j['id'] as int,
        category: (j['category'] ?? 'other').toString(),
        amount: (j['amount'] as num).toDouble(),
        description: j['description'] as String?,
        date: DateTime.parse(j['date'].toString()),
        fromTill: (j['from_till'] ?? false) as bool,
      );
}

/// 'month' (default), 'today' or 'all'.
final expensePeriodProvider = StateProvider.autoDispose<String>((_) => 'month');

String _d(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// GET /expenditures/ for the chosen period.
final expensesProvider = FutureProvider.autoDispose<List<Expense>>((ref) async {
  final api = ref.read(apiClientProvider);
  final period = ref.watch(expensePeriodProvider);
  final now = DateTime.now();
  final res = await api.dio.get('/expenditures/', queryParameters: {
    if (period == 'today') ...{'date_from': _d(now), 'date_to': _d(now)},
    if (period == 'month') ...{'date_from': _d(DateTime(now.year, now.month, 1)), 'date_to': _d(now)},
  });
  return (res.data as List).map((e) => Expense.fromJson(e as Map<String, dynamic>)).toList();
});

/// Expenses saved on this phone while offline, not sent yet.
final pendingExpensesProvider = FutureProvider.autoDispose<List<Map<String, dynamic>>>((ref) async {
  final all = await Outbox(ref.read(appDatabaseProvider)).pending();
  return [for (final o in all) if (o['type'] == 'expense.create') (o['payload'] as Map).cast<String, dynamic>()];
});

/// POST /expenditures/. Returns true when saved on the server, false when kept on this phone
/// because there is no connection.
Future<bool> addExpense(
  WidgetRef ref, {
  required String category,
  required double amount,
  String? description,
  required DateTime date,
  required bool fromTill,
}) async {
  final api = ref.read(apiClientProvider);
  final payload = {
    'category': category,
    'amount': amount,
    if (description != null && description.isNotEmpty) 'description': description,
    'date': _d(date),
    'from_till': fromTill,
  };
  try {
    await api.dio.post('/expenditures/', data: payload);
    return true;
  } catch (e) {
    if (!isNoConnection(e)) rethrow;
    final slug = await ref.read(secureStoreProvider).orgSlug;
    await Outbox(ref.read(appDatabaseProvider)).enqueue('expense.create', payload, orgSlug: slug ?? '');
    return false;
  }
}

/// PATCH /expenditures/{id}. Needs a connection.
Future<void> updateExpense(
  WidgetRef ref,
  int id, {
  required String category,
  required double amount,
  String? description,
  required DateTime date,
  required bool fromTill,
}) async {
  await ref.read(apiClientProvider).dio.patch('/expenditures/$id', data: {
    'category': category,
    'amount': amount,
    'description': description ?? '',
    'date': _d(date),
    'from_till': fromTill,
  });
}

/// DELETE /expenditures/{id}. Needs a connection.
Future<void> deleteExpense(WidgetRef ref, int id) async {
  await ref.read(apiClientProvider).dio.delete('/expenditures/$id');
}
