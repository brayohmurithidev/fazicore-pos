import 'dart:convert';

import '../../core/db/app_database.dart';

/// A short, human-readable view of a queued sale, for the failed-sales screen.
/// The queued payload is the raw OrderCreate body, so the cashier needs the
/// receipt number and total pulled out of it to recognise which sale this is.
class PendingSummary {
  final String id;
  final String receiptRef;
  final double total;
  final int lines;
  final DateTime createdAt;
  final int attempts;
  final String? error;

  const PendingSummary({
    required this.id,
    required this.receiptRef,
    required this.total,
    required this.lines,
    required this.createdAt,
    required this.attempts,
    required this.error,
  });
}

PendingSummary summarisePending(PendingOrder row) {
  Map<String, dynamic> body;
  try {
    body = jsonDecode(row.payload) as Map<String, dynamic>;
  } catch (_) {
    body = const {};
  }
  final items = (body['items'] as List? ?? const []).whereType<Map>();
  var total = 0.0;
  for (final i in items) {
    final qty = (i['quantity'] as num?)?.toDouble() ?? 0;
    final price = (i['unit_price'] as num?)?.toDouble() ?? 0;
    final discount = (i['discount_amount'] as num?)?.toDouble() ?? 0;
    total += qty * price - discount;
  }
  total -= (body['discount_amount'] as num?)?.toDouble() ?? 0;
  return PendingSummary(
    id: row.id,
    receiptRef: (body['receipt_ref'] as String?) ?? row.id.substring(0, 8).toUpperCase(),
    total: total < 0 ? 0 : total,
    lines: items.length,
    createdAt: row.createdAt,
    attempts: row.attempts,
    error: row.lastError,
  );
}
