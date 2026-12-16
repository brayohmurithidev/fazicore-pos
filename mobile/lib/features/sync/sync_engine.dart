import 'dart:convert';

import '../settings/phone_settings.dart';
import 'package:dio/dio.dart';
import 'package:drift/drift.dart' show Value;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../core/api_client.dart';
import '../../core/db/app_database.dart';
import '../../core/providers.dart';
import '../printing/printer_service.dart';
import '../sell/catalog_providers.dart';
import 'catalog_delta.dart';
import 'outbox.dart';
import '../../core/qty.dart';

const _kProductsSync = 'products_last_sync';
const _kCustomersSync = 'customers_last_sync';
// Stores JSON: {"has_variants": [id,...], "is_variant": [id,...], "variants": {parentId: [{...}]}}
const _kVariantMeta = 'variant_meta';
// Stores JSON: {productId: [unit,...]} for products sold in more than one unit.
const _kUnitMeta = 'unit_meta';
const _kExpiryMeta = 'expiry_meta';
// Highest server change id applied locally; lets the next sync fetch only what changed.
const _kCatalogCursor = 'catalog_cursor';
const _uuid = Uuid();

class SyncState {
  final bool isSyncing;
  final int pendingCount;
  final int failedCount;
  final int outboxCount;
  final int outboxRejected;
  final DateTime? productsLastSync;
  final DateTime? customersLastSync;
  final String? lastError;

  const SyncState({
    this.isSyncing = false,
    this.pendingCount = 0,
    this.failedCount = 0,
    this.outboxCount = 0,
    this.outboxRejected = 0,
    this.productsLastSync,
    this.customersLastSync,
    this.lastError,
  });

  SyncState copyWith({
    bool? isSyncing,
    int? pendingCount,
    int? failedCount,
    int? outboxCount,
    int? outboxRejected,
    DateTime? productsLastSync,
    DateTime? customersLastSync,
    String? lastError,
    bool clearError = false,
  }) =>
      SyncState(
        isSyncing: isSyncing ?? this.isSyncing,
        pendingCount: pendingCount ?? this.pendingCount,
        failedCount: failedCount ?? this.failedCount,
        outboxCount: outboxCount ?? this.outboxCount,
        outboxRejected: outboxRejected ?? this.outboxRejected,
        productsLastSync: productsLastSync ?? this.productsLastSync,
        customersLastSync: customersLastSync ?? this.customersLastSync,
        lastError: clearError ? null : (lastError ?? this.lastError),
      );
}

final syncControllerProvider =
    StateNotifierProvider<SyncController, SyncState>((ref) => SyncController(ref));

/// Pulls catalog/customers from the API into drift, and replays queued offline
/// sales via POST /orders/ (idempotency_key = local row id, mirroring desktop).
class SyncController extends StateNotifier<SyncState> {
  final Ref ref;
  SyncController(this.ref) : super(const SyncState()) {
    refreshStatus();
  }

  AppDatabase get _db => ref.read(appDatabaseProvider);
  ApiClient get _api => ref.read(apiClientProvider);

  Future<void> refreshStatus() async {
    final count = await _db.pendingCount();
    final failed = await _db.failedCount();
    final box = Outbox(_db);
    final waiting = (await box.pending()).length;
    final refused = (await box.rejected()).length;
    final pAt = await _db.getMeta(_kProductsSync);
    final cAt = await _db.getMeta(_kCustomersSync);
    state = state.copyWith(
      pendingCount: count,
      failedCount: failed,
      outboxCount: waiting,
      outboxRejected: refused,
      productsLastSync: pAt != null ? DateTime.tryParse(pAt) : null,
      customersLastSync: cAt != null ? DateTime.tryParse(cAt) : null,
    );
  }

  /// Queue a sale created offline. [payload] is an OrderCreate-shaped map.
  /// Returns the local id (also used as the server idempotency_key).
  Future<String> enqueueOrder(Map<String, dynamic> payload) async {
    final id = _uuid.v4();
    await _db.enqueueOrder(id, jsonEncode(payload));
    ref.invalidate(cachedProductsProvider); // show the reduced stock straight away
    await refreshStatus();
    return id;
  }

  /// Branch changed: forget what we know about the catalogue so the next pull is a full one.
  Future<void> resetCatalogAndSync() async {
    await _db.setMeta(_kCatalogCursor, '');
    ref.invalidate(cachedProductsProvider);
    await syncNow();
  }

  /// Push queued sales, then pull catalog + customers. Safe to call repeatedly.
  bool _again = false;
  DateTime? _lastRun;

  /// Sync only when the last one is older than [maxAge]: for screen focus and app resume, so
  /// moving around never fires a request every time but data never stays old for long.
  Future<void> syncIfStale([Duration maxAge = const Duration(seconds: 30)]) async {
    final last = _lastRun;
    if (state.isSyncing || (last != null && DateTime.now().difference(last) < maxAge)) return;
    await syncNow();
  }

  Future<void> syncNow() async {
    if (state.isSyncing) {
      _again = true; // something changed while a sync was running: go once more when it ends
      return;
    }
    state = state.copyWith(isSyncing: true, clearError: true);
    String? error;
    try {
      await _pushPending();
      final slug = await ref.read(secureStoreProvider).orgSlug;
      if (slug != null) await Outbox(_db).flush(_api, slug);
      await _pullProducts();
      // Drift rows changed under these providers — force a fresh read on
      // next access instead of leaving screens stuck on whatever (possibly
      // empty) snapshot they first resolved to before this sync landed.
      ref.invalidate(variantMetaProvider);
      ref.invalidate(cachedProductsProvider);
      ref.invalidate(unitMetaProvider);
      ref.invalidate(expiryMetaProvider);
      ref.invalidate(cachedCategoriesProvider);
      await _pullCustomers();
      ref.invalidate(cachedCustomersProvider);
      await _pullOrgInfo();
      await ref.read(printerProvider.notifier).reload(); // refresh receipt header
    } catch (e) {
      error = apiError(e);
    }
    await refreshStatus();
    if (error == null) _lastRun = DateTime.now();
    state = state.copyWith(isSyncing: false, lastError: error);
    if (_again) {
      _again = false;
      await syncNow();
    }
  }

  // ── Push ──────────────────────────────────────────────────────────────────
  Future<void> _pushPending() async {
    final pending = await _db.pendingOrdersList();
    for (final order in pending) {
      final body = jsonDecode(order.payload) as Map<String, dynamic>;
      body['idempotency_key'] = order.id;
      try {
        final res = await _api.dio.post('/orders/', data: body);
        final code = res.statusCode ?? 0;
        if (code == 200 || code == 201) {
          await _db.deletePending(order.id);
        }
      } catch (e) {
        final status = _statusOf(e);
        if (status == 409) {
          // Server already has this idempotency_key — treat as synced.
          await _db.deletePending(order.id);
        } else if (status == 401) {
          rethrow; // token problem — abort the whole sync
        } else {
          await _db.bumpAttempt(order.id);
          await _db.markPendingFailed(order.id, apiError(e));
        }
      }
    }
  }

  int? _statusOf(Object e) {
    if (e is DioException) return e.response?.statusCode;
    return null;
  }

  // ── Pull ──────────────────────────────────────────────────────────────────
  Future<void> _pullProducts() async {
    final saved = int.tryParse(await _db.getMeta(_kCatalogCursor) ?? '');
    // No unit data yet (first run after this was added): pull everything once.
    final haveUnits = await _db.getMeta(_kUnitMeta) != null && await _db.getMeta(_kExpiryMeta) != null;
    if (saved != null && haveUnits && await _tryDeltaPull(saved)) return;
    await _fullPullProducts();
  }

  /// Asks the server what changed since [since] and applies it. Returns false
  /// when the whole catalog should be pulled instead (the server said so, a
  /// variant is involved, or the server is too old to know this endpoint).
  Future<bool> _tryDeltaPull(int since) async {
    try {
      final res = await _api.dio.get('/sync/catalog-changes', queryParameters: {'since': since});
      final delta = CatalogDelta.fromJson(res.data as Map<String, dynamic>);
      final meta = await _readVariantMeta();
      // Variant stock can change without the server listing the variant as changed
      // (a transfer or a sale on another device), so with variants always pull it all.
      if (meta.parents.isNotEmpty || delta.needsFullPull(variantParentIds: meta.parents, variantChildIds: meta.children)) {
        return false;
      }
      await _db.applyProductDelta(
        upserts: delta.products.map(_productRow).toList(),
        deleteIds: delta.deletedIds,
      );
      await _mergeUnitMeta(delta.products, delta.deletedIds);
      await _mergeExpiryMeta(delta.products, delta.deletedIds);
      await _db.setMeta(_kCatalogCursor, delta.cursor.toString());
      await _db.setMeta(_kProductsSync, DateTime.now().toIso8601String());
      return true;
    } catch (_) {
      return false; // any doubt: fall back to the full pull, which is always right
    }
  }

  /// Expiry dates of products that changed replace what was stored for them.
  Future<void> _mergeExpiryMeta(List<Map<String, dynamic>> changed, List<int> deleted) async {
    final raw = await _db.getMeta(_kExpiryMeta);
    final m = raw == null ? <String, dynamic>{} : (jsonDecode(raw) as Map<String, dynamic>);
    for (final id in deleted) {
      m.remove(id.toString());
    }
    for (final j in changed) {
      final d = j['expiry_date'] as String?;
      if (d == null || d.isEmpty) {
        m.remove(j['id'].toString());
      } else {
        m[j['id'].toString()] = d;
      }
    }
    await _db.setMeta(_kExpiryMeta, jsonEncode(m));
  }

  /// Units of products that changed replace what was stored for them.
  Future<void> _mergeUnitMeta(List<Map<String, dynamic>> changed, List<int> deleted) async {
    final raw = await _db.getMeta(_kUnitMeta);
    final m = raw == null ? <String, dynamic>{} : (jsonDecode(raw) as Map<String, dynamic>);
    for (final id in deleted) {
      m.remove(id.toString());
    }
    for (final j in changed) {
      final units = (j['units'] as List?) ?? const [];
      if (units.isEmpty) {
        m.remove(j['id'].toString());
      } else {
        m[j['id'].toString()] = units;
      }
    }
    await _db.setMeta(_kUnitMeta, jsonEncode(m));
  }

  Future<({Set<int> parents, Set<int> children})> _readVariantMeta() async {
    final raw = await _db.getMeta(_kVariantMeta);
    final parents = <int>{};
    final children = <int>{};
    if (raw != null) {
      final m = jsonDecode(raw) as Map<String, dynamic>;
      parents.addAll(((m['has_variants'] as List?) ?? const []).map((e) => (e as num).toInt()));
      final variants = (m['variants'] as Map?) ?? const {};
      for (final list in variants.values) {
        for (final v in (list as List)) {
          final id = (v as Map)['id'];
          if (id is num) children.add(id.toInt());
        }
      }
    }
    return (parents: parents, children: children);
  }

  /// One cursor read *before* the full pull, so a change that lands while we
  /// download is replayed on the next delta rather than lost.
  Future<int?> _fetchCursor() async {
    try {
      final res = await _api.dio.get('/sync/catalog-changes');
      return ((res.data as Map)['cursor'] as num?)?.toInt();
    } catch (_) {
      return null; // older server without the endpoint: keep full pulls
    }
  }

  LocalProductsCompanion _productRow(Map<String, dynamic> j) => LocalProductsCompanion.insert(
        id: Value(j['id'] as int),
        name: j['name'] as String,
        price: (j['price'] ?? 0).toDouble(),
        cost: Value((j['cost'] as num?)?.toDouble()),
        sku: Value(j['sku'] as String?),
        barcode: Value(j['barcode'] as String?),
        unit: Value((j['unit'] ?? 'pcs').toString()),
        categoryId: Value(j['category_id'] as int?),
        categoryName: Value(j['category_name'] as String?),
        stockQuantity: Value(parseQty(j['stock_quantity'])),
        minStock: Value(parseQty(j['min_stock'])),
        imageUrl: Value(j['image_url'] as String?),
        vatRate: Value((j['vat_rate'] ?? 0).toDouble()),
        isActive: Value((j['is_active'] ?? true) as bool),
        trackInventory: Value((j['track_inventory'] ?? true) as bool),
      );

  Future<void> _fullPullProducts() async {
    final cursor = await _fetchCursor();
    final rows = <LocalProductsCompanion>[];
    final allPages = <Map<String, dynamic>>[];
    var skip = 0;
    const limit = 200;
    while (true) {
      final res = await _api.dio.get('/products/', queryParameters: {'skip': skip, 'limit': limit});
      final page = (res.data as List).cast<Map<String, dynamic>>();
      allPages.addAll(page);
      for (final j in page) {
        // Skip child variants from the local catalog — they are only reachable via the picker
        if ((j['parent_product_id'] as int?) != null) continue;
        rows.add(_productRow(j));
      }
      if (page.length < limit) break;
      skip += limit;
    }
    await _db.replaceProducts(rows);
    await _db.setMeta(_kProductsSync, DateTime.now().toIso8601String());
    if (cursor != null) await _db.setMeta(_kCatalogCursor, cursor.toString());

    // Persist variant metadata so the sell screen can show the picker without extra API calls.
    final hasVariants = <int>[];
    final variantMap = <String, dynamic>{};
    for (final j in allPages) {
      final variantCount = (j['variant_count'] as int?) ?? 0;
      if (variantCount > 0) {
        final id = j['id'] as int;
        hasVariants.add(id);
        variantMap[id.toString()] = (j['variants'] as List? ?? []);
      }
    }
    await _db.setMeta(_kVariantMeta, jsonEncode({'has_variants': hasVariants, 'variants': variantMap}));

    // Same for units (crate, dozen...), which the sell screen offers at the till.
    final unitMap = <String, dynamic>{};
    for (final j in allPages) {
      final units = (j['units'] as List?) ?? const [];
      if (units.isNotEmpty && (j['parent_product_id'] as int?) == null) unitMap[(j['id'] as int).toString()] = units;
    }
    await _db.setMeta(_kUnitMeta, jsonEncode(unitMap));

    final expiryMap = <String, String>{};
    for (final j in allPages) {
      final d = j['expiry_date'] as String?;
      if (d != null && d.isNotEmpty) expiryMap[(j['id'] as int).toString()] = d;
    }
    await _db.setMeta(_kExpiryMeta, jsonEncode(expiryMap));
  }

  Future<void> _pullCustomers() async {
    final rows = <LocalCustomersCompanion>[];
    var skip = 0;
    const limit = 200;
    while (true) {
      final res = await _api.dio.get('/customers/', queryParameters: {'skip': skip, 'limit': limit});
      final page = (res.data as List).cast<Map<String, dynamic>>();
      for (final j in page) {
        rows.add(LocalCustomersCompanion.insert(
          id: Value(j['id'] as int),
          name: j['name'] as String,
          phone: Value(j['phone'] as String?),
          email: Value(j['email'] as String?),
          creditBalance: Value((j['credit_balance'] ?? 0).toDouble()),
          totalSpent: Value((j['total_spent'] ?? 0).toDouble()),
          totalOrders: Value((j['total_orders'] ?? 0) as int),
          loyaltyPoints: Value((j['loyalty_points'] ?? 0) as int),
        ));
      }
      if (page.length < limit) break;
      skip += limit;
    }
    await _db.replaceCustomers(rows);
    await _db.setMeta(_kCustomersSync, DateTime.now().toIso8601String());
  }

  /// Cache the business profile (GET /org/info) so receipts can print the same
  /// header as the web/desktop app, even offline.
  Future<void> _pullOrgInfo() async {
    final res = await _api.dio.get('/org/info');
    final j = res.data as Map<String, dynamic>;
    await _db.setMeta('org_name', (j['name'] ?? '').toString());
    await _db.setMeta('org_phone', (j['phone'] ?? '').toString());
    await _db.setMeta('org_email', (j['email'] ?? '').toString());
    await _db.setMeta('org_currency', (j['currency'] ?? 'KES').toString());
    final bs = j['business_settings'];
    await _db.setMeta('business_settings_v1', bs == null ? '' : jsonEncode(bs));
    await ref.read(phoneSettingsProvider.notifier).reload();
  }
}
