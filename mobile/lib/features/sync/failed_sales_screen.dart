import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import 'connectivity.dart';
import 'pending_summary.dart';
import 'sync_engine.dart';

/// Sales that are still on this device because the server refused them.
/// They are never discarded here: the cashier already handed over the goods, so
/// each one stays listed with the receipt number and the server's reason until
/// it syncs.
final failedSalesProvider = FutureProvider.autoDispose<List<PendingSummary>>((ref) async {
  ref.watch(syncControllerProvider.select((s) => '${s.failedCount}-${s.isSyncing}'));
  final rows = await ref.read(appDatabaseProvider).failedOrdersList();
  return rows.map(summarisePending).toList();
});

class FailedSalesScreen extends ConsumerWidget {
  const FailedSalesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final failed = ref.watch(failedSalesProvider);
    final sync = ref.watch(syncControllerProvider);
    final online = ref.watch(isOnlineProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Sales that did not sync')),
      body: failed.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(child: Text('Could not load: $e')),
        data: (sales) {
          if (sales.isEmpty) {
            return const Center(child: Text('All sales have synced.'));
          }
          return Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                child: Text(
                  'These sales are saved on this phone and were refused by the server. '
                  'Do not clear the app data. Fix the reason shown, then retry.',
                  style: TextStyle(color: Colors.grey.shade700, fontSize: 13),
                ),
              ),
              Expanded(
                child: ListView.separated(
                  padding: const EdgeInsets.all(16),
                  itemCount: sales.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (_, i) => _FailedTile(sale: sales[i]),
                ),
              ),
              SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                  child: SizedBox(
                    width: double.infinity,
                    child: FilledButton.icon(
                      icon: const Icon(Icons.sync),
                      label: Text(sync.isSyncing ? 'Syncing...' : 'Retry all'),
                      onPressed: online && !sync.isSyncing
                          ? () => ref.read(syncControllerProvider.notifier).syncNow()
                          : null,
                    ),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _FailedTile extends StatelessWidget {
  final PendingSummary sale;
  const _FailedTile({required this.sale});

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Text(sale.receiptRef, style: const TextStyle(fontWeight: FontWeight.w700)),
                const Spacer(),
                Text(kes(sale.total), style: const TextStyle(fontWeight: FontWeight.w600)),
              ],
            ),
            const SizedBox(height: 2),
            Text(
              '${sale.lines} item${sale.lines == 1 ? '' : 's'} · ${dateTimeShort(sale.createdAt.toLocal())}'
              ' · tried ${sale.attempts} time${sale.attempts == 1 ? '' : 's'}',
              style: TextStyle(color: Colors.grey.shade600, fontSize: 12),
            ),
            if (sale.error != null) ...[
              const SizedBox(height: 6),
              Text(sale.error!, style: const TextStyle(color: AppColors.warning, fontSize: 12)),
            ],
          ],
        ),
      ),
    );
  }
}
