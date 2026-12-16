import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../auth/auth_controller.dart';
import '../auth/permissions.dart';
import '../manage/manage_repository.dart';
import '../sell/catalog_providers.dart';
import '../suppliers/suppliers_repository.dart';

class ManageStoreScreen extends ConsumerWidget {
  const ManageStoreScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(authControllerProvider).user;
    final canManageInventory = ref.watch(capsProvider).canManageInventory;
    final canManageProducts = user?.canManageProducts ?? false;
    final isAdmin = user?.isAdmin ?? false;

    final products = ref.watch(cachedProductsProvider).valueOrNull;
    final categories = ref.watch(cachedCategoriesProvider).valueOrNull;
    final customers = ref.watch(cachedCustomersProvider).valueOrNull;
    final users = ref.watch(orgUsersProvider).valueOrNull;
    final branches = ref.watch(branchesProvider).valueOrNull;
    final suppliers = ref.watch(suppliersProvider).valueOrNull;

    return Scaffold(
      appBar: AppBar(title: const Text('Manage store')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          _quick(context, [
            if (canManageInventory) _Quick(Icons.inventory_2_outlined, 'Products', products == null ? null : '${products.length}', '/products'),
            if (canManageInventory) _Quick(Icons.warehouse_outlined, 'Stock', null, '/inventory'),
            if (!(user?.isStock ?? false)) _Quick(Icons.people_outline, 'Customers', customers == null ? null : '${customers.length}', '/customers'),
            if (canManageInventory) _Quick(Icons.fact_check_outlined, 'Stock take', null, '/stock-take'),
          ]),
          const SizedBox(height: 20),
          if (canManageInventory) ...[
            _section('Catalogue'),
            _group([
              if (canManageProducts)
                _Row(
                  icon: Icons.category_outlined,
                  title: 'Categories',
                  trailing: categories == null ? null : '${categories.length}',
                  onTap: () => context.push('/categories'),
                ),
            ]),
            const SizedBox(height: 20),
          ],
          if (isAdmin) ...[
            _section('Selling'),
            _group([
              _Row(
                icon: Icons.tune,
                title: 'Selling & alerts',
                onTap: () => context.push('/selling-settings'),
              ),
            ]),
            const SizedBox(height: 20),
          ],
          _section('Printer & receipt'),
          _group([
            _Row(
              icon: Icons.print_outlined,
              title: 'Receipt printer',
              onTap: () => context.push('/printer'),
            ),
          ]),
          const SizedBox(height: 20),
          if (isAdmin || canManageProducts) ...[
            _section('Payments'),
            _group([
              _Row(
                icon: Icons.fact_check_outlined,
                title: 'M-Pesa check',
                onTap: () => context.push('/mpesa-check'),
              ),
              if (isAdmin)
                _Row(
                  icon: Icons.phone_iphone_outlined,
                  title: 'M-Pesa Daraja API',
                  onTap: () => context.push('/mpesa-settings'),
                ),
            ]),
            const SizedBox(height: 20),
          ],
          _section('People'),
          _group([
            if (canManageProducts) ...[
              _Row(
                icon: Icons.badge_outlined,
                title: 'Employees',
                trailing: users == null ? null : '${users.length}',
                onTap: () => context.push('/users'),
              ),
              _Row(
                icon: Icons.store_outlined,
                title: 'Branches',
                trailing: branches == null ? null : '${branches.length}',
                onTap: () => context.push('/branches'),
              ),
            ],
          ]),
          if (canManageInventory) ...[
            const SizedBox(height: 20),
            _section('Operations'),
            _group([
              if (canManageProducts)
                _Row(
                  icon: Icons.payments_outlined,
                  title: 'Expenses',
                  onTap: () => context.push('/expenses'),
                ),
              _Row(
                icon: Icons.local_shipping_outlined,
                title: 'Suppliers',
                trailing: suppliers == null ? null : '${suppliers.length}',
                onTap: () => context.push('/suppliers'),
              ),
              _Row(
                icon: Icons.receipt_long_outlined,
                title: 'Purchase Orders',
                onTap: () => context.push('/purchase-orders'),
              ),
              if ((branches?.length ?? 0) > 1)
                _Row(
                  icon: Icons.swap_horiz,
                  title: 'Stock Transfers',
                  onTap: () => context.push('/stock-transfers'),
                ),
            ]),
          ],
          if (canManageProducts) ...[
            const SizedBox(height: 20),
            _section('Compliance & Programs'),
            _group([
              _Row(
                icon: Icons.receipt_outlined,
                title: 'eTIMS',
                onTap: () => context.push('/etims'),
              ),
              _Row(
                icon: Icons.local_offer_outlined,
                title: 'Offers',
                onTap: () => context.push('/offers'),
              ),
              _Row(
                icon: Icons.card_giftcard_outlined,
                title: 'Loyalty Program',
                onTap: () => context.push('/loyalty'),
              ),
              if (canManageProducts)
                _Row(
                  icon: Icons.schedule_outlined,
                  title: 'Attendance',
                  onTap: () => context.push('/attendance'),
                ),
            ]),
          ],
        ],
      ),
    );
  }

  Widget _quick(BuildContext context, List<_Quick> items) {
    if (items.isEmpty) return const SizedBox.shrink();
    return GridView.count(
      crossAxisCount: 2,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      mainAxisSpacing: 10,
      crossAxisSpacing: 10,
      childAspectRatio: 2.2,
      children: [
        for (final q in items)
          Card(
            margin: EdgeInsets.zero,
            child: InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: () => context.push(q.route),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14),
                child: Row(children: [
                  Icon(q.icon, color: Theme.of(context).colorScheme.primary),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(q.title, style: const TextStyle(fontWeight: FontWeight.w600)),
                        if (q.count != null)
                          Text(q.count!, style: const TextStyle(color: Colors.grey, fontSize: 12)),
                      ],
                    ),
                  ),
                ]),
              ),
            ),
          ),
      ],
    );
  }

  Widget _section(String t) => Padding(
        padding: const EdgeInsets.only(left: 4, bottom: 8),
        child: Text(t, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: Colors.grey)),
      );

  Widget _group(List<Widget> rows) => Card(
        child: Column(
          children: [
            for (var i = 0; i < rows.length; i++) ...[
              rows[i],
              if (i != rows.length - 1) const Divider(height: 1, indent: 56),
            ],
          ],
        ),
      );
}

class _Row extends StatelessWidget {
  final IconData icon;
  final String title;
  final String? trailing;
  final VoidCallback onTap;
  const _Row({required this.icon, required this.title, this.trailing, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return ListTile(
      leading: Icon(icon),
      title: Text(title),
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (trailing != null)
            Text(trailing!, style: const TextStyle(color: Colors.grey)),
          const SizedBox(width: 4),
          const Icon(Icons.chevron_right, color: Colors.grey),
        ],
      ),
      onTap: onTap,
    );
  }
}

class _Quick {
  final IconData icon;
  final String title;
  final String? count;
  final String route;
  const _Quick(this.icon, this.title, this.count, this.route);
}
