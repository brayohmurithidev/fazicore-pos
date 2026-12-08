import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';
import '../auth/auth_controller.dart';
import 'promotion.dart';

String _cacheKey(String slug) => 'promotions_cache:$slug';

/// The offers the till applies. Loaded from the device cache first so they work
/// offline, then refreshed from the server whenever it can be reached.
class PromotionsNotifier extends StateNotifier<List<Promotion>> {
  final Ref _ref;
  PromotionsNotifier(this._ref) : super(const []) {
    _load();
  }

  Future<void> _load() async {
    final store = _ref.read(secureStoreProvider);
    final slug = await store.orgSlug ?? '';
    try {
      final cached = await store.read(_cacheKey(slug));
      if (cached != null && cached.isNotEmpty) {
        state = _parse(jsonDecode(cached) as List);
      }
    } catch (_) {/* a bad cache is ignored; the refresh below replaces it */}
    await refresh();
  }

  Future<void> refresh() async {
    try {
      final res = await _ref.read(apiClientProvider).dio.get('/promotions/current');
      final list = res.data as List;
      state = _parse(list);
      final slug = await _ref.read(secureStoreProvider).orgSlug ?? '';
      await _ref.read(secureStoreProvider).write(_cacheKey(slug), jsonEncode(list));
    } catch (_) {/* offline or signed out: keep what we have */}
  }

  List<Promotion> _parse(List raw) =>
      raw.map((e) => Promotion.fromJson(e as Map<String, dynamic>)).toList();
}

final promotionsProvider = StateNotifierProvider<PromotionsNotifier, List<Promotion>>((ref) {
  // Start over when someone else signs in (another shop has other offers).
  ref.watch(authControllerProvider.select((s) => s.user?.id));
  return PromotionsNotifier(ref);
});
