import 'dart:convert';

import 'package:drift/drift.dart';
import 'package:drift_flutter/drift_flutter.dart';
import 'package:uuid/uuid.dart';

import '../receipt_ref.dart';

part 'app_database.g.dart';

/// Cached catalog (mirrors GET /products/).
class LocalProducts extends Table {
  IntColumn get id => integer()();
  TextColumn get name => text()();
  RealColumn get price => real()();
  RealColumn get cost => real().nullable()();
  TextColumn get sku => text().nullable()();
  TextColumn get barcode => text().nullable()();
  TextColumn get unit => text().withDefault(const Constant('pcs'))();
  IntColumn get categoryId => integer().nullable()();
  TextColumn get categoryName => text().nullable()();
  // Fractional so kg / litre stock fits (schema v2; v1 stored whole numbers).
  RealColumn get stockQuantity => real().withDefault(const Constant(0))();
  RealColumn get minStock => real().withDefault(const Constant(0))();
  TextColumn get imageUrl => text().nullable()();
  RealColumn get vatRate => real().withDefault(const Constant(0))();
  BoolColumn get isActive => boolean().withDefault(const Constant(true))();
  BoolColumn get trackInventory => boolean().withDefault(const Constant(true))();

  @override
  Set<Column> get primaryKey => {id};
}

/// Cached customers (mirrors GET /customers/).
class LocalCustomers extends Table {
  IntColumn get id => integer()();
  TextColumn get name => text()();
  TextColumn get phone => text().nullable()();
  TextColumn get email => text().nullable()();
  RealColumn get creditBalance => real().withDefault(const Constant(0))();
  RealColumn get totalSpent => real().withDefault(const Constant(0))();
  IntColumn get totalOrders => integer().withDefault(const Constant(0))();
  IntColumn get loyaltyPoints => integer().withDefault(const Constant(0))();

  @override
  Set<Column> get primaryKey => {id};
}

/// Queue of sales created while offline, replayed via POST /orders/.
/// [id] doubles as the server idempotency_key.
class PendingOrders extends Table {
  TextColumn get id => text()();
  TextColumn get payload => text()(); // JSON OrderCreate body
  TextColumn get status => text().withDefault(const Constant('pending'))(); // pending | failed
  IntColumn get attempts => integer().withDefault(const Constant(0))();
  TextColumn get lastError => text().nullable()();
  DateTimeColumn get createdAt => dateTime()();

  @override
  Set<Column> get primaryKey => {id};
}

/// Simple key/value store for sync timestamps etc.
class SyncMeta extends Table {
  TextColumn get key => text()();
  TextColumn get value => text()();

  @override
  Set<Column> get primaryKey => {key};
}

@DriftDatabase(tables: [LocalProducts, LocalCustomers, PendingOrders, SyncMeta])
class AppDatabase extends _$AppDatabase {
  AppDatabase() : super(driftDatabase(name: 'fazipos'));
  AppDatabase.forTesting(super.e);

  @override
  int get schemaVersion => 2;

  @override
  MigrationStrategy get migration => MigrationStrategy(
        onUpgrade: (m, from, to) async {
          if (from < 2) {
            // The catalog is only a cache of the server, so rebuild it with the
            // new column types and force the next sync to pull it in full.
            await m.deleteTable('local_products');
            await m.createTable(localProducts);
            await customStatement("DELETE FROM sync_meta WHERE key IN ('catalog_cursor', 'products_last_sync')");
          }
        },
      );

  // ── Catalog ────────────────────────────────────────────────────────────────
  Future<List<LocalProduct>> allProducts() =>
      (select(localProducts)..orderBy([(t) => OrderingTerm(expression: t.name)])).get();

  Future<List<LocalProduct>> searchProducts(String q) {
    final like = '%${q.toLowerCase()}%';
    return (select(localProducts)
          ..where((t) =>
              t.name.lower().like(like) |
              t.sku.lower().like(like) |
              t.barcode.lower().like(like))
          ..orderBy([(t) => OrderingTerm(expression: t.name)]))
        .get();
  }

  Future<LocalProduct?> productByBarcode(String barcode) =>
      (select(localProducts)..where((t) => t.barcode.equals(barcode))).getSingleOrNull();

  Future<void> replaceProducts(List<LocalProductsCompanion> rows) async {
    await batch((b) {
      b.deleteAll(localProducts);
      b.insertAll(localProducts, rows);
    });
  }

  /// Apply an incremental catalog change: replace the changed rows, drop the
  /// removed ones. Everything else stays as it was.
  Future<void> applyProductDelta({
    required List<LocalProductsCompanion> upserts,
    required List<int> deleteIds,
  }) async {
    await batch((b) {
      if (deleteIds.isNotEmpty) {
        b.deleteWhere(localProducts, (t) => t.id.isIn(deleteIds));
      }
      b.insertAllOnConflictUpdate(localProducts, upserts);
    });
  }

  Future<List<LocalCustomer>> allCustomers() =>
      (select(localCustomers)..orderBy([(t) => OrderingTerm(expression: t.name)])).get();

  Future<void> replaceCustomers(List<LocalCustomersCompanion> rows) async {
    await batch((b) {
      b.deleteAll(localCustomers);
      b.insertAll(localCustomers, rows);
    });
  }

  // ── Pending orders queue ─────────────────────────────────────────────────────
  /// Queues a sale and takes its quantities off the local stock in one step, so
  /// the till can't sell the same units again while offline. The server stays
  /// the source of truth: the next catalog pull after the sale uploads replaces
  /// these numbers.
  Future<void> enqueueOrder(String id, String payload) => transaction(() async {
        await into(pendingOrders).insert(
          PendingOrdersCompanion.insert(id: id, payload: payload, createdAt: DateTime.now()),
        );
        final items = (jsonDecode(payload) as Map<String, dynamic>)['items'];
        if (items is! List) return;
        for (final raw in items) {
          if (raw is! Map) continue;
          final pid = (raw['product_id'] as num?)?.toInt();
          final qty0 = (raw['quantity'] as num?)?.toDouble();
          if (pid == null || qty0 == null || qty0 <= 0) continue;
          // A crate leaves the shelf as 24 bottles: stock is kept in the base unit.
          final qty = qty0 * ((raw['conversion_factor'] as num?)?.toDouble() ?? 1);
          await customUpdate(
            'UPDATE local_products SET stock_quantity = MAX(0, ROUND(stock_quantity - ?, 3)) '
            'WHERE id = ? AND track_inventory = 1',
            variables: [Variable.withReal(qty), Variable.withInt(pid)],
            updates: {localProducts},
          );
        }
      });

  Future<List<PendingOrder>> pendingOrdersList() =>
      (select(pendingOrders)..orderBy([(t) => OrderingTerm(expression: t.createdAt)])).get();

  Future<List<PendingOrder>> failedOrdersList() =>
      (select(pendingOrders)
            ..where((t) => t.status.equals('failed'))
            ..orderBy([(t) => OrderingTerm(expression: t.createdAt)]))
          .get();

  Future<int> failedCount() async {
    final c = countAll();
    final row = await (selectOnly(pendingOrders)
          ..addColumns([c])
          ..where(pendingOrders.status.equals('failed')))
        .getSingle();
    return row.read(c) ?? 0;
  }

  Future<int> pendingCount() async {
    final c = countAll();
    final row = await (selectOnly(pendingOrders)..addColumns([c])).getSingle();
    return row.read(c) ?? 0;
  }

  Future<void> deletePending(String id) =>
      (delete(pendingOrders)..where((t) => t.id.equals(id))).go();

  Future<void> markPendingFailed(String id, String error) =>
      (update(pendingOrders)..where((t) => t.id.equals(id))).write(
        PendingOrdersCompanion(
          status: const Value('failed'),
          lastError: Value(error),
          attempts: const Value.absent(),
        ),
      );

  Future<void> bumpAttempt(String id) async {
    await customUpdate(
      'UPDATE pending_orders SET attempts = attempts + 1 WHERE id = ?',
      variables: [Variable.withString(id)],
      updates: {pendingOrders},
    );
  }

  // ── Sync meta ────────────────────────────────────────────────────────────────
  Future<void> setMeta(String key, String value) => into(syncMeta).insertOnConflictUpdate(
        SyncMetaCompanion.insert(key: key, value: value),
      );

  Future<String?> getMeta(String key) async {
    final row = await (select(syncMeta)..where((t) => t.key.equals(key))).getSingleOrNull();
    return row?.value;
  }

  // ── Device identity and receipt numbers ───────────────────────────────────
  /// A random id created on first use and kept for the life of the install.
  Future<String> deviceId() async {
    final existing = await getMeta('device_id');
    if (existing != null && existing.isNotEmpty) return existing;
    final id = const Uuid().v4();
    await setMeta('device_id', id);
    return id;
  }

  /// The next receipt number for this device. The counter is read and written
  /// in one transaction so two quick sales can never get the same number.
  Future<String> nextReceiptRef() async {
    final id = await deviceId();
    return transaction(() async {
      final last = int.tryParse(await getMeta('receipt_counter') ?? '') ?? 0;
      final next = last + 1;
      await setMeta('receipt_counter', next.toString());
      return formatReceiptRef(id, next);
    });
  }
}
