import 'package:flutter/material.dart';
import '../settings/phone_settings.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/expiry.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/qty.dart';
import '../../core/theme.dart';
import '../auth/auth_controller.dart';
import '../sell/catalog_providers.dart';
import '../sync/sync_engine.dart';

/// One thing that needs the owner's attention.
class AppAlert {
  final IconData icon;
  final Color color;
  final String title;
  final String subtitle;
  final String route;
  const AppAlert(this.icon, this.color, this.title, this.subtitle, this.route);
}

/// Everything worth a look: sales that did not sync, items that are out or low, and money customers owe.
/// Each source fails on its own (for example no signal), so a missing one never hides the others.
final alertsProvider = FutureProvider.autoDispose<List<AppAlert>>((ref) async {
  final sync = ref.watch(syncControllerProvider);
  final api = ref.read(apiClientProvider);
  final out = <AppAlert>[];

  if (sync.failedCount > 0) {
    out.add(AppAlert(Icons.sync_problem, Colors.red.shade700, '${sync.failedCount} sale${sync.failedCount == 1 ? '' : 's'} did not sync',
        'The server refused them. Tap to see why.', '/failed-sales'));
  }
  if (sync.pendingCount > 0) {
    out.add(AppAlert(Icons.cloud_upload_outlined, AppColors.warning, '${sync.pendingCount} sale${sync.pendingCount == 1 ? '' : 's'} waiting to send',
        'Kept on this phone until there is a connection.', ''));
  }

  try {
    final res = await api.dio.get('/inventory/', queryParameters: {'low_stock_only': true, 'limit': 300});
    final rows = (res.data as List).cast<Map<String, dynamic>>();
    final oversold = <String>[];
    final out0 = <String>[];
    final low = <String>[];
    for (final j in rows) {
      final q = parseQty(j['quantity']);
      final name = (j['product_name'] ?? 'Item').toString();
      if (q < 0) {
        oversold.add(name);
      } else if (q == 0) {
        out0.add(name);
      } else {
        low.add('$name (${fmtQty(q)})');
      }
    }
    String some(List<String> l) => l.take(3).join(', ') + (l.length > 3 ? ' and ${l.length - 3} more' : '');
    if (oversold.isNotEmpty) {
      out.add(AppAlert(Icons.error_outline, Colors.red.shade700, '${oversold.length} sold more than in stock', some(oversold), '/inventory'));
    }
    final lowOn = ref.read(phoneSettingsProvider).lowStockAlerts;
    if (lowOn && out0.isNotEmpty) {
      out.add(AppAlert(Icons.remove_shopping_cart_outlined, Colors.red.shade700, '${out0.length} out of stock', some(out0), '/inventory'));
    }
    if (lowOn && low.isNotEmpty) {
      out.add(AppAlert(Icons.warning_amber_rounded, AppColors.warning, '${low.length} running low', some(low), '/inventory'));
    }
  } catch (_) {}

  // Goods past or close to their expiry date. Read from this phone's copy, so it also works offline.
  try {
    final expiry = await ref.read(expiryMetaProvider.future);
    if (ref.read(phoneSettingsProvider).expiryAlerts && expiry.isNotEmpty) {
      final byId = {for (final p in await ref.read(appDatabaseProvider).allProducts()) p.id: p};
      final expired = <String>[];
      final soon = <String>[];
      for (final e in expiry.entries) {
        final p = byId[e.key];
        if (p == null || !p.isActive || (p.trackInventory && p.stockQuantity <= 0)) continue;
        final d = daysToExpiry(e.value);
        if (d == null) continue;
        if (d < 0) {
          expired.add(p.name);
        } else if (d <= expirySoonDays) {
          soon.add('${p.name} ($d d)');
        }
      }
      String some(List<String> l) => l.take(3).join(', ') + (l.length > 3 ? ' and ${l.length - 3} more' : '');
      if (expired.isNotEmpty) {
        out.add(AppAlert(Icons.event_busy_outlined, Colors.red.shade700, '${expired.length} expired and still in stock', some(expired), '/products'));
      }
      if (soon.isNotEmpty) {
        out.add(AppAlert(Icons.hourglass_bottom, AppColors.warning, '${soon.length} expiring within $expirySoonDays days', some(soon), '/products'));
      }
    }
  } catch (_) {}

  // Stock sent to this branch that nobody has received yet (the owner sees every branch's)
  try {
    final myBranch = ref.read(authControllerProvider).user?.branchId;
    final res = await api.dio.get('/stock-transfers/');
    final waiting = (res.data as List).cast<Map<String, dynamic>>().where((j) {
      final open = j['status'] == 'initiated' || j['status'] == 'in_transit';
      return open && (myBranch == null || j['to_branch_id'] == myBranch);
    }).toList();
    if (waiting.isNotEmpty) {
      final names = waiting.take(3).map((j) => '${j['product_name'] ?? 'Item'} to ${j['to_branch_name'] ?? 'a branch'}').join(', ');
      out.add(AppAlert(Icons.local_shipping_outlined, AppColors.warning,
          '${waiting.length} transfer${waiting.length == 1 ? '' : 's'} waiting to be received',
          names + (waiting.length > 3 ? ' and ${waiting.length - 3} more' : ''), '/stock-transfers'));
    }
  } catch (_) {} // no signal, or this role has no transfers

  try {
    final res = await api.dio.get('/customers/credit/summary');
    final rows = (res.data as List).cast<Map<String, dynamic>>();
    if (rows.isNotEmpty) {
      final total = rows.fold<num>(0, (s, j) => s + ((j['credit_balance'] ?? 0) as num));
      out.add(AppAlert(Icons.account_balance_wallet_outlined, AppColors.warning,
          '${rows.length} customer${rows.length == 1 ? '' : 's'} owe ${kes(total)}', 'Tap to see who and record payments.', '/customers'));
    }
  } catch (_) {}

  return out;
});

/// Bell for the app bar of the main tabs, with a count of what needs attention.
class AlertsBell extends ConsumerWidget {
  const AlertsBell({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final n = ref.watch(alertsProvider).valueOrNull?.length ?? 0;
    return IconButton(
      tooltip: 'Alerts',
      onPressed: () => context.push('/alerts'),
      icon: Badge(
        isLabelVisible: n > 0,
        label: Text('$n'),
        child: const Icon(Icons.notifications_outlined),
      ),
    );
  }
}

class AlertsScreen extends ConsumerWidget {
  const AlertsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(alertsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Alerts')),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(alertsProvider.future),
        child: async.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ListView(children: [const SizedBox(height: 120), Center(child: Text('$e'))]),
          data: (list) => list.isEmpty
              ? ListView(children: const [
                  SizedBox(height: 140),
                  Icon(Icons.check_circle_outline, size: 56, color: Colors.green),
                  SizedBox(height: 12),
                  Center(child: Text('Nothing needs your attention', style: TextStyle(fontWeight: FontWeight.w600))),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.all(16),
                  itemCount: list.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (_, i) {
                    final a = list[i];
                    return Card(
                      margin: EdgeInsets.zero,
                      child: ListTile(
                        leading: Icon(a.icon, color: a.color),
                        title: Text(a.title, style: const TextStyle(fontWeight: FontWeight.w600)),
                        subtitle: Text(a.subtitle),
                        trailing: a.route.isEmpty ? null : const Icon(Icons.chevron_right),
                        onTap: a.route.isEmpty ? null : () => context.push(a.route),
                      ),
                    );
                  },
                ),
        ),
      ),
    );
  }
}
