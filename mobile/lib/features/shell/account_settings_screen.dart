import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/providers.dart';
import '../auth/app_lock.dart';
import '../auth/auth_controller.dart';
import '../push/push.dart';

class AccountSettingsScreen extends ConsumerStatefulWidget {
  const AccountSettingsScreen({super.key});

  @override
  ConsumerState<AccountSettingsScreen> createState() => _AccountSettingsScreenState();
}

class _AccountSettingsScreenState extends ConsumerState<AccountSettingsScreen> {
  late final _name = TextEditingController(text: ref.read(authControllerProvider).user?.name ?? '');
  final _pin = TextEditingController();
  final _curPin = TextEditingController();
  bool _saving = false;
  bool _bioSupported = false;
  bool _bioOn = false;
  bool _testing = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadBio();
  }

  /// Asks the server to send this person's phones a test notification and shows what happened.
  Future<void> _testPush() async {
    setState(() => _testing = true);
    String message;
    try {
      await startPush(ref); // makes sure this phone is registered first
      final res = await ref.read(apiClientProvider).dio.post('/devices/test', queryParameters: {'delay': 10});
      final d = res.data as Map<String, dynamic>;
      message = '${d['detail']}\n\nPhones registered for you: ${d['devices']}';
    } catch (e) {
      message = apiError(e);
    }
    if (!mounted) return;
    setState(() => _testing = false);
    await showDialog<void>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Test notification'),
        content: Text(message),
        actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
      ),
    );
  }

  Future<void> _loadBio() async {
    final id = ref.read(authControllerProvider).user?.id;
    final sup = await AppLock.isSupported();
    final on = sup && id != null && await AppLock.enabledFor(ref, id);
    if (mounted) setState(() { _bioSupported = sup; _bioOn = on; });
  }

  Future<void> _toggleBio(bool v) async {
    final id = ref.read(authControllerProvider).user?.id;
    if (id == null) return;
    // Prove it works before turning it on, so nobody is locked out of the screen.
    if (v && !await AppLock.prompt('Turn on fingerprint unlock')) return;
    await AppLock.setEnabled(ref, id, v);
    if (mounted) setState(() => _bioOn = v);
  }

  @override
  void dispose() {
    _name.dispose();
    _pin.dispose();
    _curPin.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_name.text.trim().isEmpty) {
      setState(() => _error = 'Enter your name');
      return;
    }
    if (_pin.text.isNotEmpty && _pin.text.trim().length < 4) {
      setState(() => _error = 'PIN must be at least 4 digits');
      return;
    }
    if (_pin.text.isNotEmpty && _curPin.text.trim().length < 4) {
      setState(() => _error = 'Enter your current PIN to change it');
      return;
    }
    setState(() { _saving = true; _error = null; });
    final msg = ScaffoldMessenger.of(context);
    try {
      final data = <String, dynamic>{
        'name': _name.text.trim(),
        if (_pin.text.trim().isNotEmpty) ...{'pin': _pin.text.trim(), 'current_pin': _curPin.text.trim()},
      };
      await ref.read(apiClientProvider).dio.patch('/users/me', data: data);
      // Keep the cached cashier name (used on receipts) in step.
      await ref.read(appDatabaseProvider).setMeta('cashier_name', _name.text.trim());
      if (mounted) {
        setState(() { _saving = false; _pin.clear(); _curPin.clear(); });
        msg.showSnackBar(const SnackBar(content: Text('Saved')));
      }
    } catch (e) {
      if (mounted) setState(() { _saving = false; _error = apiError(e); });
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authControllerProvider).user;
    return Scaffold(
      appBar: AppBar(title: const Text('Account settings')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (user != null)
            Card(
              child: ListTile(
                leading: CircleAvatar(child: Text(user.name.isNotEmpty ? user.name[0].toUpperCase() : '?')),
                title: Text(user.name),
                subtitle: Text(user.role),
              ),
            ),
          const SizedBox(height: 16),
          TextField(
            controller: _name,
            decoration: const InputDecoration(labelText: 'Your name', border: OutlineInputBorder(), isDense: true),
          ),
          const SizedBox(height: 16),
          if (_bioSupported) ...[
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Fingerprint unlock'),
              subtitle: const Text('After 10 minutes idle, unlock with your fingerprint or face instead of the PIN. Only on this phone.'),
              value: _bioOn,
              onChanged: _toggleBio,
            ),
            const SizedBox(height: 8),
          ],
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.notifications_active_outlined),
            title: const Text('Send test notification'),
            subtitle: const Text('Checks that this phone can receive alerts when the app is closed.'),
            trailing: _testing ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : null,
            onTap: _testing ? null : _testPush,
          ),
          const SizedBox(height: 8),
          const Text('Change PIN', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: Colors.grey)),
          const SizedBox(height: 8),
          TextField(
            controller: _curPin,
            keyboardType: TextInputType.number,
            obscureText: true,
            maxLength: 8,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: const InputDecoration(
                labelText: 'Current PIN (only to change PIN)',
                border: OutlineInputBorder(),
                isDense: true,
                counterText: ''),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _pin,
            keyboardType: TextInputType.number,
            obscureText: true,
            maxLength: 8,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly],
            decoration: const InputDecoration(
                labelText: 'New PIN (leave blank to keep)',
                border: OutlineInputBorder(),
                isDense: true,
                counterText: ''),
          ),
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ],
          const SizedBox(height: 16),
          FilledButton(
            style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 16)),
            onPressed: _saving ? null : _save,
            child: _saving
                ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                : const Text('Save changes'),
          ),
        ],
      ),
    );
  }
}
