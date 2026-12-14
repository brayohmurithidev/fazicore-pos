import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';
import '../../core/qty.dart';
import '../sync/outbox.dart';

class InventoryItem {
  final int id;
  final int productId;
  final String? productName;
  final int? parentProductId;
  final int? branchId;
  final String? branchName;
  final double quantity;
  final double reservedQuantity;
  final double lowStockThreshold;

  InventoryItem({
    required this.id,
    required this.productId,
    this.productName,
    this.parentProductId,
    this.branchId,
    this.branchName,
    required this.quantity,
    required this.reservedQuantity,
    required this.lowStockThreshold,
  });

  bool get isLow => quantity <= lowStockThreshold;

  factory InventoryItem.fromJson(Map<String, dynamic> j) => InventoryItem(
        id: j['id'] as int,
        productId: j['product_id'] as int,
        productName: j['product_name'] as String?,
        parentProductId: j['parent_product_id'] as int?,
        branchId: j['branch_id'] as int?,
        branchName: j['branch_name'] as String?,
        quantity: parseQty(j['quantity']),
        reservedQuantity: parseQty(j['reserved_quantity']),
        lowStockThreshold: parseQty(j['low_stock_threshold']),
      );
}

/// Toggle for the low-stock-only filter.
final inventoryLowOnlyProvider = StateProvider.autoDispose<bool>((_) => false);

/// GET /inventory/?low_stock_only=<bool>
final inventoryProvider = FutureProvider.autoDispose<List<InventoryItem>>((ref) async {
  final api = ref.read(apiClientProvider);
  final lowOnly = ref.watch(inventoryLowOnlyProvider);
  final res = await api.dio.get('/inventory/', queryParameters: {
    if (lowOnly) 'low_stock_only': true,
    'limit': 300,
  });
  return (res.data as List)
      .map((e) => InventoryItem.fromJson(e as Map<String, dynamic>))
      .toList();
});

/// POST /inventory/adjust — qtyChange may be negative.
/// Returns true when it was saved on the server, false when there is no connection and it was
/// kept on this phone to send later.
Future<bool> adjustInventory(
  WidgetRef ref, {
  required int productId,
  int? branchId,
  required num qtyChange,
  String? notes,
}) async {
  final api = ref.read(apiClientProvider);
  final payload = {
    'product_id': productId,
    if (branchId != null) 'branch_id': branchId,
    'qty_change': qtyForJson(qtyChange),
    'type': 'adjustment',
    if (notes != null && notes.isNotEmpty) 'notes': notes,
  };
  try {
    await api.dio.post('/inventory/adjust', data: payload);
    return true;
  } catch (e) {
    if (!isNoConnection(e)) rethrow;
    final slug = await ref.read(secureStoreProvider).orgSlug;
    await Outbox(ref.read(appDatabaseProvider)).enqueue('stock.adjust', payload, orgSlug: slug ?? '');
    return false;
  }
}
