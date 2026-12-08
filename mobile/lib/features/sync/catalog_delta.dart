// Decides whether a server "what changed" answer can be applied on its own or
// the device should pull the whole catalog instead.
//
// The local catalog hides child variants (they are reached through their
// parent's picker, whose data is stored separately), so any change that
// touches a variant would leave that picker stale. Rather than patch it, such
// a change falls back to a full pull, which is always correct.

class CatalogDelta {
  final int cursor;
  final bool fullResync;
  final List<Map<String, dynamic>> products;
  final List<int> deletedIds;

  const CatalogDelta({
    required this.cursor,
    required this.fullResync,
    required this.products,
    required this.deletedIds,
  });

  factory CatalogDelta.fromJson(Map<String, dynamic> json) => CatalogDelta(
        cursor: (json['cursor'] as num?)?.toInt() ?? 0,
        fullResync: json['full_resync'] == true,
        products: ((json['products'] as List?) ?? const []).cast<Map<String, dynamic>>(),
        deletedIds: ((json['deleted_product_ids'] as List?) ?? const [])
            .map((e) => (e as num).toInt())
            .toList(),
      );

  /// [variantParentIds] and [variantChildIds] come from the stored variant data.
  bool needsFullPull({
    required Set<int> variantParentIds,
    required Set<int> variantChildIds,
  }) {
    if (fullResync) return true;
    for (final p in products) {
      if (p['parent_product_id'] != null) return true;
      if (p['is_variant'] == true) return true;
      if (((p['variant_count'] as num?) ?? 0) > 0) return true;
      if (variantParentIds.contains((p['id'] as num).toInt())) return true;
    }
    for (final id in deletedIds) {
      if (variantParentIds.contains(id) || variantChildIds.contains(id)) return true;
    }
    return false;
  }
}
