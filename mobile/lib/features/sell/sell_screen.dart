import '../../core/widgets/clear_suffix.dart';
import '../branch/branch_switcher.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../auth/permissions.dart';
import '../../core/api_client.dart';
import '../../core/db/app_database.dart';
import '../../core/expiry.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../sync/sync_engine.dart';
import 'cart_controller.dart';
import 'cart_sheet.dart';
import 'catalog_providers.dart';
import 'sale_unit.dart';
import 'scan_screen.dart';
import '../../core/qty.dart';

class SellScreen extends ConsumerStatefulWidget {
  const SellScreen({super.key});

  @override
  ConsumerState<SellScreen> createState() => _SellScreenState();
}

class _SellScreenState extends ConsumerState<SellScreen> {
  final _controller = TextEditingController();
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    _controller.dispose();
    super.dispose();
  }

  void _onChanged(String value) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 250), () {
      ref.read(sellSearchProvider.notifier).state = value;
    });
  }

  @override
  Widget build(BuildContext context) {
    final products = ref.watch(cachedProductsProvider);
    final cart = ref.watch(cartProvider);
    final grid = ref.watch(sellGridViewProvider);
    if (!ref.watch(capsProvider).canSell) {
      return const PermissionOff(title: 'Sell', message: 'Selling is turned off for your role. Ask the owner.');
    }

    return Scaffold(
      appBar: AppBar(title: const Text('Sell'), actions: const [BranchSwitcher()]),
      body: Column(
        children: [
          _FilterRow(
            controller: _controller,
            onSearch: _onChanged,
            grid: grid,
            onToggleView: () => ref.read(sellGridViewProvider.notifier).state = !grid,
            onScan: () => Navigator.of(context).push(
              MaterialPageRoute(builder: (_) => const ScanScreen()),
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () async {
                await ref.read(syncControllerProvider.notifier).syncNow();
                ref.invalidate(unitMetaProvider);
                ref.invalidate(cachedProductsProvider);
                await ref.read(cachedProductsProvider.future);
              },
              child: products.when(
                loading: () => const Center(child: CircularProgressIndicator()),
                error: (e, _) => ListView(children: [const SizedBox(height: 120), Center(child: Text(apiError(e)))]),
                data: (items) {
                  if (items.isEmpty) {
                    return ListView(
                      children: const [
                        SizedBox(height: 120),
                        Padding(
                          padding: EdgeInsets.all(32),
                          child: Text(
                            'No products cached yet.\nSync from the More tab while online.',
                            textAlign: TextAlign.center,
                            style: TextStyle(color: Colors.grey),
                          ),
                        ),
                      ],
                    );
                  }
                  return grid ? _ProductGrid(items: items) : _ProductList(items: items);
                },
              ),
            ),
          ),
          if (!cart.isEmpty) _CartBar(cart: cart),
        ],
      ),
    );
  }
}

class _FilterRow extends ConsumerWidget {
  final TextEditingController controller;
  final ValueChanged<String> onSearch;
  final bool grid;
  final VoidCallback onToggleView;
  final VoidCallback onScan;
  const _FilterRow({
    required this.controller,
    required this.onSearch,
    required this.grid,
    required this.onToggleView,
    required this.onScan,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final categories = ref.watch(cachedCategoriesProvider).valueOrNull ?? const [];
    final selected = ref.watch(sellCategoryProvider);
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(top: 12, bottom: 4),
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: controller,
                    onChanged: onSearch,
                    decoration: InputDecoration(
                      hintText: 'Search products',
                      prefixIcon: const Icon(Icons.search),
                      suffixIcon: clearSuffix(controller, onChanged: onSearch),
                      isDense: true,
                      filled: true,
                      fillColor: scheme.surfaceContainerHighest.withValues(alpha: 0.5),
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide.none,
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                IconButton.filledTonal(
                  icon: const Icon(Icons.qr_code_scanner),
                  tooltip: 'Scan barcode',
                  onPressed: onScan,
                ),
                IconButton(
                  icon: Icon(grid ? Icons.view_list_outlined : Icons.grid_view_outlined),
                  tooltip: grid ? 'List view' : 'Grid view',
                  onPressed: onToggleView,
                ),
              ],
            ),
          ),
          if (categories.isNotEmpty) ...[
            const SizedBox(height: 8),
            SizedBox(
              height: 38,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 16),
                itemCount: categories.length + 1,
                separatorBuilder: (_, __) => const SizedBox(width: 8),
                itemBuilder: (_, i) {
                  final label = i == 0 ? 'All' : categories[i - 1];
                  final value = i == 0 ? null : categories[i - 1];
                  return ChoiceChip(
                    label: Text(label),
                    selected: selected == value,
                    showCheckmark: false,
                    selectedColor: AppColors.brand,
                    labelStyle: TextStyle(
                      fontWeight: FontWeight.w600,
                      color: selected == value ? Colors.white : null,
                    ),
                    onSelected: (_) => ref.read(sellCategoryProvider.notifier).state = value,
                  );
                },
              ),
            ),
          ],
        ],
      ),
    );
  }
}

Future<void> _onProductTap(BuildContext context, WidgetRef ref, LocalProduct p) async {
  // Expired goods are not sold (the desktop till does the same).
  final expiry = (await ref.read(expiryMetaProvider.future))[p.id];
  if (!context.mounted) return;
  if (expiryLabel(expiry) == 'Expired') {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text('${p.name} expired on ${expiry!.substring(0, 10)}. Take it off the shelf, or change the date in Products if it is wrong.')));
    return;
  }
  final unitRaw = (await ref.read(unitMetaProvider.future))[p.id] ?? const <Map<String, dynamic>>[];
  if (!context.mounted) return;
  // Use watch result already present in the widget tree; fall back to read for
  // the rare case this is called before the provider has resolved.
  final metaAsync = ref.read(variantMetaProvider);

  if (metaAsync.isLoading) {
    // Variant data is still loading from DB — wait for it before deciding.
    final meta = await ref.read(variantMetaProvider.future);
    if (!context.mounted) return;
    final variants = meta.variants[p.id] ?? [];
    if (variants.isNotEmpty) {
      await showModalBottomSheet(
        context: context,
        isScrollControlled: true,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        ),
        builder: (_) => _VariantPickerSheet(parent: p, variants: variants, ref: ref, units: unitRaw),
      );
      return;
    }
  } else {
    final meta = metaAsync.valueOrNull;
    if (meta != null && meta.hasVariants.contains(p.id)) {
      final variants = meta.variants[p.id] ?? [];
      if (variants.isNotEmpty) {
        await showModalBottomSheet(
          context: context,
          isScrollControlled: true,
          shape: const RoundedRectangleBorder(
            borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
          ),
          builder: (_) => _VariantPickerSheet(parent: p, variants: variants, ref: ref, units: unitRaw),
        );
        return;
      }
    }
  }
  // Sold in more than one unit (bottle / crate): ask which one.
  if (unitRaw.isNotEmpty) {
    if (!context.mounted) return;
    final units = unitsFor(p, unitRaw);
    final chosen = await showModalBottomSheet<SaleUnit>(
      context: context,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (_) => _UnitPickerSheet(product: p, units: units, cart: ref.read(cartProvider)),
    );
    if (chosen != null) ref.read(cartProvider.notifier).add(p, chosen);
    return;
  }
  ref.read(cartProvider.notifier).add(p);
}

class _UnitPickerSheet extends StatelessWidget {
  final LocalProduct product;
  final List<SaleUnit> units;
  final Cart cart;
  const _UnitPickerSheet({required this.product, required this.units, required this.cart});

  @override
  Widget build(BuildContext context) {
    final free = product.trackInventory
        ? product.stockQuantity - cart.baseQtyOf(product.id)
        : double.infinity;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(product.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            const SizedBox(height: 2),
            Text('Sell it by the…', style: TextStyle(color: Colors.grey.shade600)),
            const SizedBox(height: 10),
            for (final u in units)
              Builder(builder: (_) {
                final left = free == double.infinity ? double.infinity : (free / u.factor).floorToDouble();
                final out = left < 1;
                return Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Material(
                    color: out ? Colors.grey.shade100 : Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                      side: BorderSide(color: Colors.grey.shade300),
                    ),
                    child: ListTile(
                      enabled: !out,
                      onTap: () => Navigator.of(context).pop(u),
                      title: Text(u.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                      subtitle: Text(
                        '${u.isBase ? '' : '1 = ${parseQty(u.factor)} ${product.unit} · '}'
                        '${out ? 'not enough stock' : left == double.infinity ? 'no stock limit' : '${parseQty(left)} available'}',
                      ),
                      trailing: Text(kes(u.price), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                    ),
                  ),
                );
              }),
          ],
        ),
      ),
    );
  }
}

double _totalVariantQty(Cart cart, dynamic variantMeta, int parentId) {
  final variants = (variantMeta?.variants[parentId] as List?) ?? const [];
  return variants.fold<double>(0.0, (sum, v) {
    final vid = v['id'] as int?;
    return sum + (vid != null ? (cart.qtyOf(vid)) : 0);
  });
}

String _variantPriceLabel(dynamic variantMeta, LocalProduct p) {
  final variants = (variantMeta?.variants[p.id] as List?) ?? const [];
  if (variants.isEmpty) return kes(p.price);
  final prices = variants
      .map((v) => (v['price'] as num?)?.toDouble() ?? p.price)
      .toList();
  final minP = prices.reduce((a, b) => a < b ? a : b);
  final maxP = prices.reduce((a, b) => a > b ? a : b);
  if ((maxP - minP).abs() < 0.01) return kes(minP);
  return 'from ${kes(minP)}';
}

const _tilePalette = <List<Color>>[
  [Color(0xFFFFE9C7), Color(0xFFB45309)],
  [Color(0xFFDCEBFF), Color(0xFF1D4ED8)],
  [Color(0xFFDDF5E4), Color(0xFF15803D)],
  [Color(0xFFFCE0EC), Color(0xFFBE185D)],
  [Color(0xFFEADFFC), Color(0xFF6D28D9)],
  [Color(0xFFD9F3F5), Color(0xFF0E7490)],
  [Color(0xFFFFE1DB), Color(0xFFC2410C)],
  [Color(0xFFEFF3D1), Color(0xFF4D7C0F)],
];

String _initials(String name) {
  final parts = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
  if (parts.isEmpty) return '?';
  if (parts.length == 1) {
    final w = parts.first;
    return (w.length >= 2 ? w.substring(0, 2) : w).toUpperCase();
  }
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

/// Product picture, or (when there is none) a soft coloured tile with the
/// product's initials. The colour comes from the name, so it stays the same.
class _ProductThumb extends StatelessWidget {
  final String? url;
  final String name;
  final double fontSize;
  const _ProductThumb({required this.url, required this.name, this.fontSize = 28});

  @override
  Widget build(BuildContext context) {
    final c = _tilePalette[name.codeUnits.fold<int>(0, (a, b) => a + b) % _tilePalette.length];
    final fallback = Container(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [c[0], Color.lerp(c[0], c[1], 0.18)!],
        ),
      ),
      alignment: Alignment.center,
      child: Text(_initials(name),
          style: TextStyle(fontSize: fontSize, fontWeight: FontWeight.w800, color: c[1].withValues(alpha: 0.85), letterSpacing: 1)),
    );
    if (url == null || !url!.startsWith('http')) return fallback;
    return Image.network(
      url!,
      fit: BoxFit.cover,
      errorBuilder: (_, __, ___) => fallback,
      loadingBuilder: (ctx, child, progress) => progress == null ? child : fallback,
    );
  }
}

class _Pill extends StatelessWidget {
  final String text;
  final Color bg;
  final Color fg;
  const _Pill(this.text, {required this.bg, required this.fg});

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8)),
        child: Text(text, style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: fg)),
      );
}

/// Small status badges for a product: variants, low stock, out of stock.
/// True when a product has variants and every one of them is sold out.
bool _allVariantsOut(dynamic variantMeta, LocalProduct p) {
  if (!p.trackInventory) return false;
  final list = variantMeta?.variants[p.id] as List<Map<String, dynamic>>?;
  if (list == null || list.isEmpty) return false;
  return list.every((v) => parseQty(v['stock_quantity']) <= 0);
}

List<Widget> _badges(LocalProduct p, bool hasVariants, int variantCount, {bool allVariantsOut = false, String? expiry}) {
  final exp = expiryLabel(expiry);
  final out = p.trackInventory && ((!hasVariants && p.stockQuantity <= 0) || allVariantsOut);
  final low = p.trackInventory && !hasVariants && !out && p.minStock > 0 && p.stockQuantity <= p.minStock;
  return [
    if (hasVariants)
      _Pill(variantCount > 0 ? '$variantCount options' : 'Options',
          bg: const Color(0xFFEEF2FF), fg: const Color(0xFF4F46E5)),
    if (out) const _Pill('Out of stock', bg: Color(0xFFFEE2E2), fg: Color(0xFFB91C1C)),
    if (low) _Pill('Low · ${fmtQty(p.stockQuantity)} left', bg: const Color(0xFFFEF3C7), fg: const Color(0xFFB45309)),
    if (exp != null)
      exp == 'Expired'
          ? const _Pill('Expired', bg: Color(0xFFFEE2E2), fg: Color(0xFFB91C1C))
          : _Pill(exp, bg: const Color(0xFFFFEDD5), fg: const Color(0xFFC2410C)),
  ];
}

String _unitSuffix(LocalProduct p) => (p.unit.isEmpty || p.unit == 'pcs') ? '' : ' / ${p.unit}';

class _ProductGrid extends ConsumerWidget {
  final List<LocalProduct> items;
  const _ProductGrid({required this.items});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cart = ref.watch(cartProvider);
    final variantMeta = ref.watch(variantMetaProvider).valueOrNull;
    final expiryMeta = ref.watch(expiryMetaProvider).valueOrNull ?? const <int, String>{};
    return GridView.builder(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
      // 2 columns on a phone, more as the screen gets wider (tablets, landscape).
      gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
        maxCrossAxisExtent: 220,
        mainAxisSpacing: 12,
        crossAxisSpacing: 12,
        childAspectRatio: 0.8,
      ),
      itemCount: items.length,
      itemBuilder: (_, i) {
        final p = items[i];
        final hasVariants = variantMeta?.hasVariants.contains(p.id) ?? false;
        final qty = hasVariants ? _totalVariantQty(cart, variantMeta, p.id) : cart.qtyOf(p.id);
        final variantCount = variantMeta?.variants[p.id]?.length ?? 0;
        final badges = _badges(p, hasVariants, variantCount, allVariantsOut: _allVariantsOut(variantMeta, p), expiry: expiryMeta[p.id]);
        final inCart = qty > 0;
        return Material(
          color: Colors.white,
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(18),
            side: BorderSide(color: inCart ? AppColors.brand : Colors.grey.shade200, width: inCart ? 2 : 1),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: () => _onProductTap(context, ref, p),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      _ProductThumb(url: p.imageUrl, name: p.name),
                      if (badges.isNotEmpty)
                        Positioned(
                          left: 8,
                          bottom: 8,
                          right: 44,
                          child: Wrap(spacing: 4, runSpacing: 4, children: badges),
                        ),
                      if (inCart)
                        Positioned(
                          top: 8,
                          right: 8,
                          child: Container(
                            constraints: const BoxConstraints(minWidth: 26),
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                            decoration: BoxDecoration(color: AppColors.brand, borderRadius: BorderRadius.circular(14)),
                            child: Text('×${fmtQty(qty)}',
                                textAlign: TextAlign.center,
                                style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 12)),
                          ),
                        ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(10, 8, 8, 10),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(p.name,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13, height: 1.15)),
                            const SizedBox(height: 4),
                            Text.rich(
                              TextSpan(children: [
                                TextSpan(
                                    text: hasVariants ? _variantPriceLabel(variantMeta, p) : kes(p.price),
                                    style: const TextStyle(
                                        color: AppColors.brand, fontWeight: FontWeight.w800, fontSize: 15)),
                                if (!hasVariants && _unitSuffix(p).isNotEmpty)
                                  TextSpan(
                                      text: _unitSuffix(p),
                                      style: TextStyle(color: Colors.grey.shade500, fontSize: 11)),
                              ]),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 4),
                      _AddButton(qty: qty, onAdd: () => _onProductTap(context, ref, p)),
                    ],
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}

class _ProductList extends ConsumerWidget {
  final List<LocalProduct> items;
  const _ProductList({required this.items});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cart = ref.watch(cartProvider);
    final variantMeta = ref.watch(variantMetaProvider).valueOrNull;
    final expiryMeta = ref.watch(expiryMetaProvider).valueOrNull ?? const <int, String>{};
    return ListView.separated(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
      itemCount: items.length,
      separatorBuilder: (_, __) => const SizedBox(height: 8),
      itemBuilder: (_, i) {
        final p = items[i];
        final hasVariants = variantMeta?.hasVariants.contains(p.id) ?? false;
        final qty = hasVariants ? _totalVariantQty(cart, variantMeta, p.id) : cart.qtyOf(p.id);
        final variantCount = variantMeta?.variants[p.id]?.length ?? 0;
        final badges = _badges(p, hasVariants, variantCount, allVariantsOut: _allVariantsOut(variantMeta, p), expiry: expiryMeta[p.id]);
        final inCart = qty > 0;
        return Material(
          color: Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
            side: BorderSide(color: inCart ? AppColors.brand : Colors.grey.shade200, width: inCart ? 2 : 1),
          ),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: () => _onProductTap(context, ref, p),
            child: Padding(
              padding: const EdgeInsets.all(8),
              child: Row(
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: SizedBox(
                        width: 60, height: 60, child: _ProductThumb(url: p.imageUrl, name: p.name, fontSize: 20)),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(p.name,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontWeight: FontWeight.w600, height: 1.15)),
                        const SizedBox(height: 3),
                        Text.rich(TextSpan(children: [
                          TextSpan(
                              text: hasVariants ? _variantPriceLabel(variantMeta, p) : kes(p.price),
                              style: const TextStyle(color: AppColors.brand, fontWeight: FontWeight.w800)),
                          if (!hasVariants && _unitSuffix(p).isNotEmpty)
                            TextSpan(text: _unitSuffix(p), style: TextStyle(color: Colors.grey.shade500, fontSize: 12)),
                        ])),
                        if (badges.isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Wrap(spacing: 4, runSpacing: 4, children: badges),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  _AddButton(qty: qty, onAdd: () => _onProductTap(context, ref, p)),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

class _AddButton extends StatelessWidget {
  final num qty;
  final VoidCallback onAdd;
  const _AddButton({required this.qty, required this.onAdd});

  @override
  Widget build(BuildContext context) {
    if (qty > 0) {
      return Container(
        width: 34,
        height: 34,
        decoration: const BoxDecoration(color: AppColors.brand, shape: BoxShape.circle),
        alignment: Alignment.center,
        child: Text(fmtQty(qty), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 13)),
      );
    }
    return InkWell(
      onTap: onAdd,
      customBorder: const CircleBorder(),
      child: Container(
        width: 34,
        height: 34,
        decoration: const BoxDecoration(color: AppColors.brand, shape: BoxShape.circle),
        child: const Icon(Icons.add, color: Colors.white, size: 22),
      ),
    );
  }
}

class _VariantPickerSheet extends StatefulWidget {
  final LocalProduct parent;
  final List<Map<String, dynamic>> variants;
  final WidgetRef ref;
  /// The parent's extra units (pack, crate...), applied to whichever variant is picked.
  final List<Map<String, dynamic>> units;
  const _VariantPickerSheet({required this.parent, required this.variants, required this.ref, this.units = const []});

  @override
  State<_VariantPickerSheet> createState() => _VariantPickerSheetState();
}

class _VariantPickerSheetState extends State<_VariantPickerSheet> {
  final Map<String, String> _selected = {};
  int _qty = 1;
  SaleUnit? _unit; // null = the variant's own unit

  /// Ways to sell the chosen variant, base first.
  List<SaleUnit> _unitsFor(Map<String, dynamic> v) {
    final price = (v['price'] as num).toDouble();
    return [
      SaleUnit(id: null, name: widget.parent.unit, factor: 1, price: price),
      for (final j in widget.units) SaleUnit.fromJson(j, price),
    ]..sort((a, b) => a.factor.compareTo(b.factor));
  }

  @override
  void initState() {
    super.initState();
    // Auto-select attributes that have only one possible value.
    for (final key in _keysFor()) {
      final vals = _valuesFor(key);
      if (vals.length == 1) _selected[key] = vals.first;
    }
  }

  List<String> _keysFor() {
    final keys = <String>{};
    for (final v in widget.variants) {
      final attrs = (v['attributes'] as Map?)?.cast<String, String>() ?? {};
      keys.addAll(attrs.keys);
    }
    return keys.toList();
  }

  List<String> _valuesFor(String key) {
    final prior = Map<String, String>.from(_selected)..remove(key);
    return widget.variants
        .where((v) {
          final attrs = (v['attributes'] as Map?)?.cast<String, String>() ?? {};
          return prior.entries.every((e) => attrs[e.key] == e.value);
        })
        .map((v) => ((v['attributes'] as Map?)?.cast<String, String>() ?? {})[key] ?? '')
        .where((s) => s.isNotEmpty)
        .toSet()
        .toList();
  }

  bool _inStock(String key, String val) {
    final trial = Map<String, String>.from(_selected)..[key] = val;
    return widget.variants.any((v) {
      final attrs = (v['attributes'] as Map?)?.cast<String, String>() ?? {};
      return trial.entries.every((e) => attrs[e.key] == e.value) &&
          parseQty(v['stock_quantity']) > 0;
    });
  }

  Map<String, dynamic>? get _chosenVariant {
    final keys = _keysFor();
    if (_selected.length < keys.length) return null;
    return widget.variants.firstWhere(
      (v) {
        final attrs = (v['attributes'] as Map?)?.cast<String, String>() ?? {};
        return keys.every((k) => attrs[k] == _selected[k]);
      },
      orElse: () => {},
    );
  }

  String _priceRangeLabel() {
    if (widget.variants.isEmpty) return kes(widget.parent.price);
    final prices = widget.variants
        .map((v) => (v['price'] as num?)?.toDouble() ?? widget.parent.price)
        .toList();
    final minP = prices.reduce((a, b) => a < b ? a : b);
    final maxP = prices.reduce((a, b) => a > b ? a : b);
    if ((maxP - minP).abs() < 0.01) return kes(minP);
    return '${kes(minP)} – ${kes(maxP)}';
  }

  void _confirm() {
    final v = _chosenVariant;
    if (v == null || v.isEmpty) return;
    final stock = parseQty(v['stock_quantity']).floor();
    if (stock == 0) return;
    final f = _unit?.factor ?? 1;
    final maxQty = (stock / f).floor();
    if (maxQty < 1) return;
    final qty = _qty.clamp(1, maxQty);

    final synthetic = LocalProduct(
      id: v['id'] as int,
      name: v['name'] as String,
      price: (v['price'] as num).toDouble(),
      cost: (v['cost'] as num?)?.toDouble(),
      sku: v['sku'] as String?,
      barcode: v['barcode'] as String?,
      unit: widget.parent.unit,
      categoryId: widget.parent.categoryId,
      categoryName: widget.parent.categoryName,
      stockQuantity: stock.toDouble(),
      minStock: widget.parent.minStock,
      imageUrl: widget.parent.imageUrl,
      vatRate: widget.parent.vatRate,
      isActive: true,
      trackInventory: widget.parent.trackInventory,
    );
    widget.ref.read(cartProvider.notifier).addWithQty(synthetic, qty, _unit, widget.parent.id);
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final keys = _keysFor();
    final chosen = _chosenVariant;
    final chosenStock = parseQty(chosen?['stock_quantity']).floor();
    final canAdd = chosen != null && chosen.isNotEmpty && chosenStock > 0;
    final unitFactor = _unit?.factor ?? 1;
    final maxQty = canAdd ? (chosenStock / unitFactor).floor() : 0;
    final cappedQty = canAdd && maxQty >= 1 ? _qty.clamp(1, maxQty) : 1;

    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.58,
      maxChildSize: 0.92,
      builder: (_, controller) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Drag handle
          Center(
            child: Padding(
              padding: const EdgeInsets.only(top: 12, bottom: 8),
              child: Container(
                width: 40, height: 4,
                decoration: BoxDecoration(
                  color: Colors.grey.shade300,
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),
          ),
          // Header: image + product name + price range
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
            child: Row(children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: SizedBox(width: 60, height: 60, child: _ProductThumb(url: widget.parent.imageUrl, name: widget.parent.name, fontSize: 20)),
              ),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(
                  widget.parent.name,
                  style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: 2),
                Text(
                  _priceRangeLabel(),
                  style: const TextStyle(color: AppColors.brand, fontWeight: FontWeight.w600, fontSize: 13),
                ),
              ])),
            ]),
          ),
          const Divider(height: 1),
          // Scrollable: attribute chips + selected summary + qty stepper
          Expanded(
            child: ListView(
              controller: controller,
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 12),
              children: [
                ...keys.map((key) {
                  final values = _valuesFor(key);
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(key, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                        const SizedBox(height: 8),
                        Wrap(spacing: 8, runSpacing: 8, children: values.map((val) {
                          final isActive = _selected[key] == val;
                          final inStock = _inStock(key, val);
                          return GestureDetector(
                            onTap: inStock
                                ? () => setState(() {
                                      _selected[key] = val;
                                      _qty = 1;
                                      _unit = null;
                                    })
                                : null,
                            child: AnimatedContainer(
                              duration: const Duration(milliseconds: 150),
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                              decoration: BoxDecoration(
                                color: isActive ? Colors.grey.shade900 : Colors.white,
                                border: Border.all(
                                  color: isActive
                                      ? Colors.grey.shade900
                                      : inStock
                                          ? Colors.grey.shade300
                                          : Colors.grey.shade100,
                                ),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                val,
                                style: TextStyle(
                                  color: isActive
                                      ? Colors.white
                                      : inStock
                                          ? Colors.grey.shade800
                                          : Colors.grey.shade300,
                                  fontWeight: FontWeight.w500,
                                  decoration: inStock ? null : TextDecoration.lineThrough,
                                ),
                              ),
                            ),
                          );
                        }).toList()),
                      ],
                    ),
                  );
                }),
                if (chosen != null && chosen.isNotEmpty) ...[
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                    decoration: BoxDecoration(
                      color: Colors.grey.shade50,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: Colors.grey.shade200),
                    ),
                    child: Row(children: [
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        const Text('Selected', style: TextStyle(fontSize: 11, color: Colors.grey)),
                        Text(
                          _selected.values.join(' · '),
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                      ])),
                      Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                        Text(
                          kes(_unit?.price ?? (chosen['price'] as num).toDouble()),
                          style: const TextStyle(
                              fontWeight: FontWeight.bold, fontSize: 15, color: AppColors.brand),
                        ),
                        Text(
                          chosenStock == 0 ? 'Out of stock' : '$chosenStock in stock',
                          style: TextStyle(
                              fontSize: 11, color: chosenStock == 0 ? Colors.red : Colors.grey),
                        ),
                      ]),
                    ]),
                  ),
                  if (chosenStock > 0 && widget.units.isNotEmpty) ...[
                    const SizedBox(height: 16),
                    const Text('Sell by', style: TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                    const SizedBox(height: 8),
                    Wrap(spacing: 8, runSpacing: 8, children: [
                      for (final u in _unitsFor(chosen))
                        Builder(builder: (_) {
                          final enough = chosenStock >= u.factor;
                          final active = (_unit?.id) == u.id;
                          return GestureDetector(
                            onTap: enough ? () => setState(() { _unit = u.isBase ? null : u; _qty = 1; }) : null,
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                              decoration: BoxDecoration(
                                color: active ? Colors.grey.shade900 : Colors.white,
                                border: Border.all(color: active ? Colors.grey.shade900 : Colors.grey.shade300),
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Text(
                                '${u.name} · ${kes(u.price)}',
                                style: TextStyle(
                                  color: active ? Colors.white : (enough ? Colors.black87 : Colors.grey.shade400),
                                  fontWeight: FontWeight.w500,
                                ),
                              ),
                            ),
                          );
                        }),
                    ]),
                  ],
                  if (chosenStock > 0) ...[
                    const SizedBox(height: 16),
                    Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      _QtyButton(
                        icon: Icons.remove,
                        onTap: cappedQty > 1 ? () => setState(() => _qty = cappedQty - 1) : null,
                      ),
                      const SizedBox(width: 12),
                      SizedBox(
                        width: 52,
                        child: Center(
                          child: Text(
                            '$cappedQty',
                            style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold),
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      _QtyButton(
                        icon: Icons.add,
                        onTap: cappedQty < maxQty ? () => setState(() => _qty = cappedQty + 1) : null,
                      ),
                    ]),
                  ],
                ],
                const SizedBox(height: 8),
              ],
            ),
          ),
          // Fixed bottom buttons
          Padding(
            padding: EdgeInsets.fromLTRB(20, 8, 20, MediaQuery.of(context).padding.bottom + 16),
            child: Row(children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: () => Navigator.of(context).pop(),
                  child: const Text('Cancel'),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: ElevatedButton(
                  onPressed: canAdd ? _confirm : null,
                  style: ElevatedButton.styleFrom(backgroundColor: Colors.grey.shade900),
                  child: Text(
                    canAdd ? 'Add $cappedQty to cart' : 'Add to cart',
                    style: const TextStyle(color: Colors.white),
                  ),
                ),
              ),
            ]),
          ),
        ],
      ),
    );
  }
}

class _QtyButton extends StatelessWidget {
  final IconData icon;
  final VoidCallback? onTap;
  const _QtyButton({required this.icon, this.onTap});

  @override
  Widget build(BuildContext context) {
    final enabled = onTap != null;
    return InkWell(
      onTap: onTap,
      customBorder: const CircleBorder(),
      child: Container(
        width: 44,
        height: 44,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          border: Border.all(
            color: enabled ? Colors.grey.shade400 : Colors.grey.shade200,
          ),
        ),
        child: Icon(
          icon,
          size: 20,
          color: enabled ? Colors.grey.shade800 : Colors.grey.shade300,
        ),
      ),
    );
  }
}

class _CartBar extends StatelessWidget {
  final Cart cart;
  const _CartBar({required this.cart});

  @override
  Widget build(BuildContext context) {
    return Material(
      color: AppColors.brand,
      child: InkWell(
        onTap: () => showCartSheet(context),
        child: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
            child: Row(
              children: [
                const Icon(Icons.shopping_cart_outlined, color: Colors.white, size: 22),
                const SizedBox(width: 12),
                Text('${fmtQty(cart.itemCount)} item${cart.itemCount == 1 ? '' : 's'}',
                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 16)),
                const Spacer(),
                Text('Total: ${kes(cart.total)}',
                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 16)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
