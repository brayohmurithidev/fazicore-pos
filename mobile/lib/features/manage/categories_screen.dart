import 'package:flutter/material.dart';
import '../../core/text.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/providers.dart';
import '../products/products_repository.dart';
import '../../core/format.dart';
import '../../core/qty.dart';
import '../../core/theme.dart';
import 'category_form_screen.dart';

class CategoriesScreen extends ConsumerWidget {
  const CategoriesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(categoriesProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Categories')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => Navigator.of(context).push(
          MaterialPageRoute(builder: (_) => const CategoryFormScreen()),
        ),
        icon: const Icon(Icons.add),
        label: const Text('Add category'),
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(categoriesProvider.future),
        child: async.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ListView(children: [const SizedBox(height: 120), Center(child: Text(apiError(e)))]),
          data: (items) {
            if (items.isEmpty) {
              return ListView(children: const [
                SizedBox(height: 120),
                Center(child: Text('No categories yet', style: TextStyle(color: Colors.grey))),
              ]);
            }
            return ListView.separated(
              padding: const EdgeInsets.all(16),
              itemCount: items.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (_, i) => Card(
                margin: EdgeInsets.zero,
                child: ListTile(
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(
                      builder: (_) => CategoryProductsScreen(category: items[i]))),
                  leading: const Icon(Icons.category_outlined),
                  title: Text(items[i].name),
                  trailing: Text(plural(items[i].productCount, 'product'),
                      style: const TextStyle(color: Colors.grey)),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}

final _categoryProductsProvider =
    FutureProvider.autoDispose.family<List<Product>, int>((ref, categoryId) async {
  final res = await ref.read(apiClientProvider).dio.get('/products/', queryParameters: {
    'category_id': categoryId,
    'limit': 200,
    'parents_only': true,
  });
  return (res.data as List).map((e) => Product.fromJson(e as Map<String, dynamic>)).toList();
});

/// Products in one category, opened by tapping the category.
class CategoryProductsScreen extends ConsumerWidget {
  final Category category;
  const CategoryProductsScreen({super.key, required this.category});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(_categoryProductsProvider(category.id));
    return Scaffold(
      appBar: AppBar(title: Text(category.name)),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(_categoryProductsProvider(category.id).future),
        child: async.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ListView(children: [const SizedBox(height: 120), Center(child: Text(apiError(e)))]),
          data: (items) => items.isEmpty
              ? ListView(children: const [
                  SizedBox(height: 120),
                  Center(child: Text('No products in this category yet', style: TextStyle(color: Colors.grey))),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.all(16),
                  itemCount: items.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (_, i) {
                    final p = items[i];
                    return Card(
                      margin: EdgeInsets.zero,
                      child: ListTile(
                        title: Text(p.name, maxLines: 1, overflow: TextOverflow.ellipsis),
                        subtitle: p.sku != null && p.sku!.isNotEmpty ? Text(p.sku!) : null,
                        trailing: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Text(kes(p.price), style: const TextStyle(fontWeight: FontWeight.w600)),
                            if (p.trackInventory)
                              Text('${fmtQty(p.stockQuantity)} ${p.unit}',
                                  style: TextStyle(
                                      fontSize: 12,
                                      color: p.stockQuantity <= 0
                                          ? Colors.red
                                          : (p.isLowStock ? AppColors.warning : Colors.grey))),
                          ],
                        ),
                      ),
                    );
                  },
                ),
        ),
      ),
    );
  }
}
