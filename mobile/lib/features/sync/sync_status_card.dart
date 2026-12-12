import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/providers.dart';
import 'connectivity.dart';
import 'outbox.dart';
import 'sync_engine.dart';

class SyncStatusCard extends ConsumerWidget {
  const SyncStatusCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final sync = ref.watch(syncControllerProvider);
    final online = ref.watch(isOnlineProvider);

    final lastSync = sync.productsLastSync;
    return Card(
      margin: const EdgeInsets.all(16),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(online ? Icons.cloud_done_outlined : Icons.cloud_off_outlined,
                    size: 20, color: online ? Colors.grey.shade600 : AppColors.warning),
                const SizedBox(width: 8),
                Text(online ? 'Online' : 'Offline',
                    style: const TextStyle(fontWeight: FontWeight.w600)),
                const Spacer(),
                if (sync.isSyncing)
                  const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                else
                  TextButton.icon(
                    icon: const Icon(Icons.sync, size: 18),
                    label: const Text('Sync now'),
                    onPressed: online
                        ? () => ref.read(syncControllerProvider.notifier).syncNow()
                        : null,
                  ),
              ],
            ),
            const SizedBox(height: 8),
            _line('Pending sales', sync.pendingCount > 0 ? '${sync.pendingCount}' : 'None',
                highlight: sync.pendingCount > 0),
            if (sync.outboxCount > 0)
              _line('Stock changes waiting', '${sync.outboxCount}', highlight: true),
            if (sync.outboxRejected > 0)
              InkWell(
                onTap: () => _showRejected(context, ref),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      Icon(Icons.error_outline, size: 18, color: Theme.of(context).colorScheme.error),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          '${sync.outboxRejected} change${sync.outboxRejected == 1 ? '' : 's'} could not be saved. Tap to review.',
                          style: TextStyle(
                              color: Theme.of(context).colorScheme.error, fontWeight: FontWeight.w600),
                        ),
                      ),
                      const Icon(Icons.chevron_right, size: 18),
                    ],
                  ),
                ),
              ),
            if (sync.failedCount > 0)
              InkWell(
                onTap: () => context.push('/failed-sales'),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      Icon(Icons.error_outline, size: 18, color: Theme.of(context).colorScheme.error),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          '${sync.failedCount} sale${sync.failedCount == 1 ? '' : 's'} did not sync. Tap to review.',
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      const Icon(Icons.chevron_right, size: 18),
                    ],
                  ),
                ),
              ),
            _line('Last synced', lastSync != null ? dateTimeShort(lastSync) : 'Never'),
            if (sync.lastError != null) ...[
              const SizedBox(height: 8),
              Text(sync.lastError!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error, fontSize: 12)),
            ],
          ],
        ),
      ),
    );
  }

  Future<void> _showRejected(BuildContext context, WidgetRef ref) async {
    final box = Outbox(ref.read(appDatabaseProvider));
    final items = await box.rejected();
    if (!context.mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Changes that could not be saved'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final o in items)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Text('${o['type']}: ${o['detail'] ?? 'Rejected'}'),
                ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () async {
              for (final o in items) {
                await box.dismissRejected(o['op_id'] as String);
              }
              await ref.read(syncControllerProvider.notifier).refreshStatus();
              if (ctx.mounted) Navigator.of(ctx).pop();
            },
            child: const Text('Clear'),
          ),
          TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close')),
        ],
      ),
    );
  }

  Widget _line(String label, String value, {bool highlight = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(label, style: const TextStyle(color: Colors.grey)),
            Text(value,
                style: TextStyle(
                  fontWeight: highlight ? FontWeight.w700 : FontWeight.w500,
                  color: highlight ? AppColors.warning : null,
                )),
          ],
        ),
      );
}
