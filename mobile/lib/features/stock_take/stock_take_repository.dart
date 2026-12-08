import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';
import '../../core/qty.dart';

class CountLine {
  final int id;
  final String productName;
  final String? sku;
  final String? barcode;
  final String? unit;
  final double expected;
  double? counted;
  final double? appliedChange;

  CountLine({
    required this.id,
    required this.productName,
    this.sku,
    this.barcode,
    this.unit,
    required this.expected,
    this.counted,
    this.appliedChange,
  });

  factory CountLine.fromJson(Map<String, dynamic> j) => CountLine(
        id: j['id'] as int,
        productName: (j['product_name'] ?? '') as String,
        sku: j['sku'] as String?,
        barcode: j['barcode'] as String?,
        unit: j['unit'] as String?,
        expected: parseQty(j['expected_qty']),
        counted: j['counted_qty'] == null ? null : parseQty(j['counted_qty']),
        appliedChange: j['applied_change'] == null ? null : parseQty(j['applied_change']),
      );

  double? get difference => counted == null ? null : parseQty(counted! - expected);
}

class StockCountInfo {
  final int id;
  final String? name;
  final String status; // open | completed | cancelled
  final String? createdByName;
  final DateTime createdAt;
  final int linesTotal;
  final int linesCounted;
  final List<CountLine> lines;

  StockCountInfo({
    required this.id,
    this.name,
    required this.status,
    this.createdByName,
    required this.createdAt,
    required this.linesTotal,
    required this.linesCounted,
    this.lines = const [],
  });

  bool get isOpen => status == 'open';

  factory StockCountInfo.fromJson(Map<String, dynamic> j) => StockCountInfo(
        id: j['id'] as int,
        name: j['name'] as String?,
        status: (j['status'] ?? '').toString(),
        createdByName: j['created_by_name'] as String?,
        createdAt: DateTime.parse(j['created_at'] as String).toLocal(),
        linesTotal: (j['lines_total'] ?? 0) as int,
        linesCounted: (j['lines_counted'] ?? 0) as int,
        lines: ((j['lines'] ?? []) as List)
            .map((e) => CountLine.fromJson(e as Map<String, dynamic>))
            .toList(),
      );
}

/// GET /stock-counts/
final stockCountsProvider = FutureProvider.autoDispose<List<StockCountInfo>>((ref) async {
  final res = await ref.read(apiClientProvider).dio.get('/stock-counts/');
  return (res.data as List)
      .map((e) => StockCountInfo.fromJson(e as Map<String, dynamic>))
      .toList();
});

/// GET /stock-counts/{id}, with all lines.
final stockCountProvider =
    FutureProvider.autoDispose.family<StockCountInfo, int>((ref, id) async {
  final res = await ref.read(apiClientProvider).dio.get('/stock-counts/$id');
  return StockCountInfo.fromJson(res.data as Map<String, dynamic>);
});

Future<int> startStockCount(WidgetRef ref) async {
  final res = await ref.read(apiClientProvider).dio.post('/stock-counts/', data: {});
  ref.invalidate(stockCountsProvider);
  return (res.data as Map<String, dynamic>)['id'] as int;
}

/// Saves the counts typed so far. A null count clears that line.
Future<void> saveStockCount(WidgetRef ref, int id, List<CountLine> lines) async {
  await ref.read(apiClientProvider).dio.put('/stock-counts/$id/lines', data: {
    'lines': [
      for (final l in lines) {'line_id': l.id, 'counted_qty': l.counted},
    ],
  });
}

Future<void> finishStockCount(WidgetRef ref, int id) async {
  await ref.read(apiClientProvider).dio.post('/stock-counts/$id/complete');
  ref.invalidate(stockCountsProvider);
  ref.invalidate(stockCountProvider(id));
}

Future<void> cancelStockCount(WidgetRef ref, int id) async {
  await ref.read(apiClientProvider).dio.post('/stock-counts/$id/cancel');
  ref.invalidate(stockCountsProvider);
  ref.invalidate(stockCountProvider(id));
}
