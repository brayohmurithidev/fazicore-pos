import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/providers.dart';
import 'auth_controller.dart';
import 'auth_models.dart';

/// Cashiers may give up to this percentage off without a manager (same as desktop).
const kCashierDiscountLimit = 10;

/// The owner's role permissions (Settings > Permissions on desktop), cached on the phone.
class OrgPermissions {
  final Map<String, Map<String, bool>> byRole;
  const OrgPermissions(this.byRole);

  static const defaults = OrgPermissions({
    'cashier': {
      'edit_prices': false, 'view_reports': false, 'delete_sales': false, 'manage_users': false,
      'apply_discounts': true, 'manage_inventory': false, 'process_sales': true,
    },
    'manager': {
      'edit_prices': true, 'view_reports': true, 'delete_sales': true, 'manage_users': false,
      'apply_discounts': true, 'manage_inventory': true, 'process_sales': true,
    },
    'stock': {
      'edit_prices': false, 'view_reports': false, 'delete_sales': false, 'manage_users': false,
      'apply_discounts': false, 'manage_inventory': true, 'process_sales': false,
    },
  });

  /// Admins can always do everything.
  bool allows(String role, String key) {
    if (role == 'admin') return true;
    return byRole[role]?[key] ?? defaults.byRole[role]?[key] ?? false;
  }

  bool get requireManagerPin => byRole['pos']?['require_manager_pin'] ?? true;
  bool get allowCashierDiscount => byRole['pos']?['allow_cashier_discount'] ?? true;

  factory OrgPermissions.fromJson(Map<String, dynamic> j) => OrgPermissions({
        for (final e in j.entries)
          if (e.value is Map)
            e.key: {
              for (final p in (e.value as Map).entries)
                if (p.value is bool) p.key.toString(): p.value as bool,
            },
      });

  Map<String, dynamic> toJson() => byRole;
}

class PermissionsNotifier extends StateNotifier<OrgPermissions> {
  final Ref ref;
  PermissionsNotifier(this.ref) : super(OrgPermissions.defaults) {
    _load();
  }

  static const _key = 'perms_v1';

  Future<void> _load() async {
    final db = ref.read(appDatabaseProvider);
    try {
      final cached = await db.getMeta(_key);
      if (cached != null) {
        state = OrgPermissions.fromJson(jsonDecode(cached) as Map<String, dynamic>);
      }
    } catch (_) {}
    try {
      final res = await ref.read(apiClientProvider).dio.get('/org/permissions');
      final p = (res.data as Map<String, dynamic>)['permissions'] as Map<String, dynamic>;
      final fresh = OrgPermissions.fromJson(p);
      state = fresh;
      await db.setMeta(_key, jsonEncode(fresh.toJson()));
    } catch (_) {
      // Offline: keep the cached (or default) rules.
    }
  }
}

/// Reloads when someone else signs in.
final permissionsProvider = StateNotifierProvider<PermissionsNotifier, OrgPermissions>((ref) {
  ref.watch(authControllerProvider.select((s) => s.user?.id));
  return PermissionsNotifier(ref);
});

/// What the signed-in person may do, combining their role with the owner's permissions.
class Caps {
  final AppUser? user;
  final OrgPermissions perms;
  const Caps(this.user, this.perms);

  String get _role => user?.role ?? '';
  /// The server only lets admin, manager and stock staff change stock, so the owner's setting can
  /// switch this off for them but cannot grant it to cashiers.
  bool get canManageInventory => (user?.canManageInventory ?? false) && perms.allows(_role, 'manage_inventory');
  bool get canDiscount =>
      user != null && perms.allows(_role, 'apply_discounts') && (!(user!.isCashier) || perms.allowCashierDiscount);

  /// Selling is switched off for this role (Settings > Permissions).
  bool get canSell => user != null && perms.allows(_role, 'process_sales');

  /// Managers can have the manager reports (Dashboard, Reports) switched off. Other roles are
  /// controlled by the server's role rules.
  bool get canSeeManagerReports => user == null || !user!.isManager || perms.allows(_role, 'view_reports');

  bool get canEditPrices => user != null && perms.allows(_role, 'edit_prices');

  /// Discounts above this % need a manager PIN. Null = no limit.
  int? get discountLimit => (user?.isCashier ?? false) && perms.requireManagerPin ? kCashierDiscountLimit : null;
}

final capsProvider = Provider<Caps>((ref) =>
    Caps(ref.watch(authControllerProvider).user, ref.watch(permissionsProvider)));

/// Asks a manager or admin to approve with their PIN. The PIN is checked on the server and
/// never stored. Returns true when approved.
Future<bool> requestManagerApproval(BuildContext context, WidgetRef ref, String reason) async {
  final slug = await ref.read(secureStoreProvider).orgSlug;
  if (slug == null) return false;
  List<AppUser> approvers;
  try {
    final users = await ref.read(authRepositoryProvider).fetchOrgUsers(slug);
    approvers = users.where((u) => u.role == 'admin' || u.role == 'manager').toList();
  } catch (_) {
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Manager approval needs internet. Try a smaller discount or reconnect.')));
    }
    return false;
  }
  if (!context.mounted) return false;
  if (approvers.isEmpty) return false;
  final ok = await showDialog<bool>(
    context: context,
    builder: (_) => _ApprovalDialog(ref: ref, slug: slug, reason: reason, approvers: approvers),
  );
  return ok ?? false;
}

class _ApprovalDialog extends StatefulWidget {
  final WidgetRef ref;
  final String slug;
  final String reason;
  final List<AppUser> approvers;
  const _ApprovalDialog({required this.ref, required this.slug, required this.reason, required this.approvers});

  @override
  State<_ApprovalDialog> createState() => _ApprovalDialogState();
}

class _ApprovalDialogState extends State<_ApprovalDialog> {
  late AppUser _who = widget.approvers.first;
  final _pin = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _pin.dispose();
    super.dispose();
  }

  Future<void> _check() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await widget.ref.read(apiClientProvider).dio.post('/auth/verify-pin', data: {
        'org_slug': widget.slug,
        'user_id': _who.id,
        'pin': _pin.text.trim(),
      });
      final d = res.data as Map<String, dynamic>;
      final role = d['role']?.toString();
      if (d['valid'] == true && (role == 'admin' || role == 'manager')) {
        if (mounted) Navigator.pop(context, true);
        return;
      }
      setState(() {
        _busy = false;
        _pin.clear();
        _error = 'Wrong PIN';
      });
    } catch (e) {
      setState(() {
        _busy = false;
        _error = apiError(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Manager approval'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(widget.reason, style: const TextStyle(color: Colors.grey)),
          const SizedBox(height: 12),
          DropdownButtonFormField<AppUser>(
            value: _who,
            decoration: const InputDecoration(labelText: 'Approved by', border: OutlineInputBorder()),
            items: [
              for (final u in widget.approvers) DropdownMenuItem(value: u, child: Text(u.name)),
            ],
            onChanged: (u) => setState(() => _who = u ?? _who),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _pin,
            obscureText: true,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: InputDecoration(labelText: 'Their PIN', errorText: _error, border: const OutlineInputBorder()),
          ),
        ],
      ),
      actions: [
        TextButton(onPressed: _busy ? null : () => Navigator.pop(context, false), child: const Text('Cancel')),
        FilledButton(onPressed: _busy ? null : _check, child: const Text('Approve')),
      ],
    );
  }
}

/// Shown in place of a screen the owner has switched off for this role.
class PermissionOff extends StatelessWidget {
  final String title;
  final String message;
  const PermissionOff({super.key, required this.title, required this.message});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.lock_outline, size: 48, color: Colors.grey),
              const SizedBox(height: 12),
              Text(message, textAlign: TextAlign.center, style: const TextStyle(color: Colors.grey)),
            ],
          ),
        ),
      ),
    );
  }
}
