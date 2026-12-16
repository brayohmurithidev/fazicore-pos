import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/providers.dart';
import '../auth/auth_controller.dart';
import '../sync/sync_engine.dart';

const _kActiveBranch = 'active_branch';

/// Admins, and managers with no branch of their own (head managers), can look at any branch.
/// Everyone else is pinned to their own branch by the server.
bool seesAllBranches(String? role, int? branchId) =>
    role == 'admin' || (role == 'manager' && branchId == null);

/// The branch an admin / head manager picked on this phone (null = all branches).
class _PickedBranch extends StateNotifier<int?> {
  final Ref ref;
  _PickedBranch(this.ref) : super(null) {
    _load();
  }

  Future<void> _load() async {
    final raw = await ref.read(appDatabaseProvider).getMeta(_kActiveBranch);
    final id = int.tryParse(raw ?? '');
    if (id != null && mounted) state = id;
  }

  Future<void> set(int? id) async {
    state = id;
    await ref.read(appDatabaseProvider).setMeta(_kActiveBranch, id?.toString() ?? '');
  }
}

final _pickedBranchProvider = StateNotifierProvider<_PickedBranch, int?>((ref) => _PickedBranch(ref));

/// The branch the phone is scoped to right now: the pick for admins / head managers,
/// null for everyone else (the server pins them to their own branch).
final activeBranchIdProvider = Provider<int?>((ref) {
  final user = ref.watch(authControllerProvider).user;
  final picked = ref.watch(_pickedBranchProvider);
  final id = (user != null && seesAllBranches(user.role, user.branchId)) ? picked : null;
  activeBranchForApi = id; // the API client adds it to branch-aware requests
  return id;
});

/// Switch branch, then pull that branch's catalogue and stock.
Future<void> switchBranch(WidgetRef ref, int? id) async {
  await ref.read(_pickedBranchProvider.notifier).set(id);
  activeBranchForApi = id;
  await ref.read(syncControllerProvider.notifier).resetCatalogAndSync();
}
