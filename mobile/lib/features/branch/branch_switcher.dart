import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../auth/auth_controller.dart';
import '../manage/manage_repository.dart';
import 'active_branch.dart';

/// App-bar chip for admins and head managers: which branch the screens show.
/// Hidden for everyone else and for single-branch shops.
class BranchSwitcher extends ConsumerWidget {
  const BranchSwitcher({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(authControllerProvider).user;
    if (user == null || !seesAllBranches(user.role, user.branchId)) return const SizedBox.shrink();
    final branches = (ref.watch(branchesProvider).valueOrNull ?? const <Branch>[]).where((b) => b.isActive).toList();
    if (branches.length < 2) return const SizedBox.shrink();
    final activeId = ref.watch(activeBranchIdProvider);
    final active = branches.where((b) => b.id == activeId).firstOrNull;
    return Padding(
      padding: const EdgeInsets.only(right: 4),
      child: ActionChip(
        avatar: const Icon(Icons.store_outlined, size: 16),
        label: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 110),
          child: Text(active?.name ?? 'All branches', maxLines: 1, overflow: TextOverflow.ellipsis),
        ),
        visualDensity: VisualDensity.compact,
        side: BorderSide(color: active == null ? Colors.grey.shade400 : AppColors.brand),
        onPressed: () => _pick(context, ref, branches, activeId),
      ),
    );
  }

  void _pick(BuildContext context, WidgetRef ref, List<Branch> branches, int? activeId) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Padding(
            padding: EdgeInsets.fromLTRB(20, 0, 20, 4),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text('Show which branch?', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            ),
          ),
          const Padding(
            padding: EdgeInsets.fromLTRB(20, 0, 20, 8),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text('Selling, stock, sales and reports follow this choice.',
                  style: TextStyle(fontSize: 13, color: Colors.grey)),
            ),
          ),
          for (final b in <Branch?>[null, ...branches])
            ListTile(
              leading: Icon(b == null ? Icons.apps : Icons.store_outlined),
              title: Text(b?.name ?? 'All branches'),
              trailing: (b?.id == activeId) ? const Icon(Icons.check, color: AppColors.brand) : null,
              onTap: () {
                Navigator.pop(ctx);
                if (b?.id != activeId) switchBranch(ref, b?.id);
              },
            ),
          const SizedBox(height: 8),
        ]),
      ),
    );
  }
}
