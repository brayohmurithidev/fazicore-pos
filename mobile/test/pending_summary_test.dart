import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:fazipos_mobile/core/db/app_database.dart';
import 'package:fazipos_mobile/features/sync/pending_summary.dart';

PendingOrder _row(Object payload, {String id = 'abcdef12-0000'}) => PendingOrder(
      id: id,
      payload: payload is String ? payload : jsonEncode(payload),
      status: 'failed',
      attempts: 2,
      lastError: 'HTTP 400',
      createdAt: DateTime(2026, 12, 8, 9),
    );

void main() {
  test('pulls receipt ref, total and line count out of the queued payload', () {
    final s = summarisePending(_row({
      'receipt_ref': 'A3F9-000123',
      'discount_amount': 10,
      'items': [
        {'quantity': 2, 'unit_price': 100},
        {'quantity': 1, 'unit_price': 50, 'discount_amount': 5},
      ],
    }));
    expect(s.receiptRef, 'A3F9-000123');
    expect(s.total, 235);
    expect(s.lines, 2);
    expect(s.attempts, 2);
    expect(s.error, 'HTTP 400');
  });

  test('copes with an old or corrupt payload without throwing', () {
    final s = summarisePending(_row('not json'));
    expect(s.receiptRef, 'ABCDEF12');
    expect(s.total, 0);
    expect(s.lines, 0);
  });
}
