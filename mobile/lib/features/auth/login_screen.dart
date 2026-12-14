import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api_client.dart';
import '../../core/providers.dart';
import '../../core/widgets/digit_keypad.dart';
import 'auth_controller.dart';
import 'auth_models.dart';

enum _Step { slug, user, pin }

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> with SingleTickerProviderStateMixin {
  late final AnimationController _shake =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 380));
  final _slugCtrl = TextEditingController();
  final _pinCtrl = TextEditingController();

  _Step _step = _Step.slug;
  String? _slug;
  List<AppUser> _users = [];
  AppUser? _selectedUser;
  bool _loading = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    // Pre-fill the last business used on this device.
    ref.read(secureStoreProvider).orgSlug.then((slug) {
      if (slug != null && slug.isNotEmpty && mounted) {
        setState(() => _slugCtrl.text = slug);
        // Known business on this phone: go straight to "who is signing in".
        // If the server can't be reached the slug step stays, with the error.
        _loadUsers();
      }
    });
  }

  @override
  void dispose() {
    _slugCtrl.dispose();
    _pinCtrl.dispose();
    _shake.dispose();
    super.dispose();
  }

  Future<void> _loadUsers() async {
    final slug = _slugCtrl.text.trim();
    if (slug.isEmpty) {
      setState(() => _error = 'Enter your business slug');
      return;
    }
    setState(() { _loading = true; _error = null; });
    try {
      var users = await ref.read(authControllerProvider.notifier).usersForSlug(slug);
      // Most recent person on this phone goes first.
      final lastId = int.tryParse(await ref.read(secureStoreProvider).read('last_user_$slug') ?? '');
      if (lastId != null) {
        users = [...users]..sort((a, b) => (b.id == lastId ? 1 : 0) - (a.id == lastId ? 1 : 0));
      }
      setState(() { _slug = slug; _users = users; _step = _Step.user; });
    } catch (e) {
      setState(() => _error = "Can't reach \"$slug\" — ${apiError(e)}");
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _pickUser(AppUser u) {
    setState(() { _selectedUser = u; _pinCtrl.clear(); _error = null; _step = _Step.pin; });
  }

  Future<void> _login() async {
    if (_selectedUser == null || _pinCtrl.text.length < 4) return;
    setState(() { _loading = true; _error = null; });
    try {
      await ref.read(authControllerProvider.notifier)
          .loginWithPin(_slug!, _selectedUser!.id, _pinCtrl.text.trim());
      await ref.read(secureStoreProvider).write('last_user_$_slug', '${_selectedUser!.id}');
      // router redirect handles navigation
    } catch (e) {
      // Wrong PIN: wipe the dots, shake, show the server's message
      // ("Wrong PIN. 3 tries left." / "Too many wrong PINs...").
      setState(() { _error = apiError(e); _loading = false; _pinCtrl.clear(); });
      _shake.forward(from: 0);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFF12151C), // same as the splash: no colour jump
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 380),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const _Wordmark(),
                const SizedBox(height: 28),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: switch (_step) {
                      _Step.slug => _slugStep(),
                      _Step.user => _userStep(),
                      _Step.pin => _pinStep(),
                    },
                  ),
                ),
                if (_error != null) ...[
                  const SizedBox(height: 12),
                  Text(_error!, style: const TextStyle(color: Color(0xFFfca5a5), fontSize: 13), textAlign: TextAlign.center),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _slugStep() {
    final cached = _slugCtrl.text.trim();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text('Business', style: TextStyle(fontWeight: FontWeight.w600, fontSize: 16)),
        const SizedBox(height: 4),
        const Text('Enter your business slug to get started',
            style: TextStyle(color: Colors.grey, fontSize: 13)),
        const SizedBox(height: 16),
        TextField(
          controller: _slugCtrl,
          autocorrect: false,
          onChanged: (_) => setState(() {}),
          decoration: const InputDecoration(hintText: 'your-business-slug', border: OutlineInputBorder()),
          onSubmitted: (_) => _loadUsers(),
        ),
        const SizedBox(height: 16),
        FilledButton(
          style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
          onPressed: _loading ? null : _loadUsers,
          child: Text(_loading ? 'Connecting…' : (cached.isEmpty ? 'Continue' : 'Continue as $cached')),
        ),
        const SizedBox(height: 4),
        TextButton(
          onPressed: _loading ? null : () => context.push('/signup'),
          child: const Text('New here? Start a free trial'),
        ),
      ],
    );
  }

  Widget _userStep() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _stepHeader(_slug!, 'Change business', () => setState(() { _step = _Step.slug; _users = []; })),
        const SizedBox(height: 12),
        const Text('Who is signing in?', style: TextStyle(color: Colors.grey, fontSize: 13)),
        const SizedBox(height: 8),
        if (_users.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 16),
            child: Center(child: Text('No users for this business', style: TextStyle(color: Colors.grey))),
          )
        else
          ..._users.map((u) => Card(
                margin: const EdgeInsets.only(bottom: 8),
                child: ListTile(
                  leading: CircleAvatar(child: Text(u.name.isNotEmpty ? u.name[0].toUpperCase() : '?')),
                  title: Text(u.name),
                  subtitle: Text(u.branchName == null || u.branchName!.isEmpty ? u.role : '${u.role} · ${u.branchName}'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => _pickUser(u),
                ),
              )),
      ],
    );
  }

  Widget _pinStep() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _stepHeader(_selectedUser!.name, 'Change user', () => setState(() { _step = _Step.user; _pinCtrl.clear(); })),
        const SizedBox(height: 16),
        const Text('Enter your PIN', style: TextStyle(color: Colors.grey, fontSize: 13), textAlign: TextAlign.center),
        const SizedBox(height: 14),
        AnimatedBuilder(
          animation: _shake,
          builder: (_, child) => Transform.translate(
            offset: Offset(math.sin(_shake.value * math.pi * 6) * 10 * (1 - _shake.value), 0),
            child: child,
          ),
          child: _PinDots(length: _pinCtrl.text.length, error: _error != null),
        ),
        if (_locked) ...[
          const SizedBox(height: 10),
          const Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            Icon(Icons.lock_outline, size: 16, color: Color(0xFFdc2626)),
            SizedBox(width: 6),
            Text('PIN locked for now', style: TextStyle(color: Color(0xFFdc2626), fontSize: 12, fontWeight: FontWeight.w600)),
          ]),
        ],
        const SizedBox(height: 4),
        Center(
          child: TextButton(
            onPressed: _loading ? null : _forgotPin,
            child: const Text('Forgot PIN?'),
          ),
        ),
        DigitKeypad(
          onKey: (k) {
            if (_pinCtrl.text.length >= 8) return; // PIN is 4–8 digits
            setState(() { _pinCtrl.text += k; _error = null; });
          },
          onBackspace: () {
            if (_pinCtrl.text.isEmpty) return;
            setState(() => _pinCtrl.text = _pinCtrl.text.substring(0, _pinCtrl.text.length - 1));
          },
        ),
        const SizedBox(height: 8),
        FilledButton(
          style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
          onPressed: (_loading || _pinCtrl.text.length < 4) ? null : _login,
          child: Text(_loading ? 'Signing in…' : 'Sign In'),
        ),
      ],
    );
  }

  bool get _locked => (_error ?? '').startsWith('Too many');

  Future<void> _forgotPin() async {
    final u = _selectedUser!;
    if (!u.isAdmin) {
      await showDialog<void>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('Forgot your PIN?'),
          content: const Text('Ask your admin to set a new PIN for you. They can set one for you in the staff list.'),
          actions: [TextButton(onPressed: () => Navigator.pop(c), child: const Text('OK'))],
        ),
      );
      return;
    }
    final done = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _ResetPinDialog(slug: _slug!, userId: u.id),
    );
    if (done == true && mounted) {
      setState(() { _pinCtrl.clear(); _error = null; });
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('PIN changed. Sign in with the new PIN.')));
    }
  }

  Widget _stepHeader(String title, String changeLabel, VoidCallback onChange) {
    return Row(
      children: [
        Expanded(
          child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 16)),
        ),
        TextButton(onPressed: onChange, child: Text(changeLabel)),
      ],
    );
  }
}

class _PinDots extends StatelessWidget {
  final int length;
  final bool error;
  const _PinDots({required this.length, this.error = false});

  @override
  Widget build(BuildContext context) {
    final slots = length < 4 ? 4 : length; // grow past 4 up to 8
    final brand = error ? const Color(0xFFdc2626) : Theme.of(context).colorScheme.primary;
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        for (var i = 0; i < slots; i++)
          Container(
            width: 14,
            height: 14,
            margin: const EdgeInsets.symmetric(horizontal: 6),
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: i < length ? brand : Colors.transparent,
              border: Border.all(color: i < length ? brand : Colors.grey.shade400, width: 1.5),
            ),
          ),
      ],
    );
  }
}

class _Wordmark extends StatelessWidget {
  const _Wordmark();
  @override
  Widget build(BuildContext context) {
    return const Column(
      children: [
        Text.rich(
          TextSpan(children: [
            TextSpan(text: 'FAZI', style: TextStyle(color: Colors.white, fontSize: 26, fontWeight: FontWeight.w900, letterSpacing: 1)),
            TextSpan(text: 'STORE', style: TextStyle(color: Color(0xFFf5a020), fontSize: 26, fontWeight: FontWeight.w900, letterSpacing: 1)),
          ]),
        ),
        SizedBox(height: 2),
        Text('POS', style: TextStyle(color: Color(0xFF94a3b8), fontSize: 11, letterSpacing: 4)),
      ],
    );
  }
}

/// Admin PIN reset: a code is texted to the business phone, then a new PIN is set.
class _ResetPinDialog extends ConsumerStatefulWidget {
  final String slug;
  final int userId;
  const _ResetPinDialog({required this.slug, required this.userId});

  @override
  ConsumerState<_ResetPinDialog> createState() => _ResetPinDialogState();
}

class _ResetPinDialogState extends ConsumerState<_ResetPinDialog> {
  final _code = TextEditingController();
  final _pin = TextEditingController();
  String? _sentTo;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _code.dispose();
    _pin.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    setState(() { _busy = true; _error = null; });
    try {
      final r = await ref.read(apiClientProvider).dio.post('/auth/pin-reset/request',
          data: {'org_slug': widget.slug, 'user_id': widget.userId});
      if (mounted) setState(() { _sentTo = (r.data as Map)['sent_to']?.toString() ?? 'your business phone'; _busy = false; });
    } catch (e) {
      if (mounted) setState(() { _error = apiError(e); _busy = false; });
    }
  }

  Future<void> _confirm() async {
    if (_code.text.trim().length != 6) { setState(() => _error = 'Enter the 6-digit code'); return; }
    if (_pin.text.trim().length < 4) { setState(() => _error = 'New PIN must be at least 4 digits'); return; }
    setState(() { _busy = true; _error = null; });
    try {
      await ref.read(apiClientProvider).dio.post('/auth/pin-reset/confirm', data: {
        'org_slug': widget.slug,
        'user_id': widget.userId,
        'code': _code.text.trim(),
        'new_pin': _pin.text.trim(),
      });
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() { _error = apiError(e); _busy = false; });
    }
  }

  @override
  Widget build(BuildContext context) {
    final digits = [FilteringTextInputFormatter.digitsOnly];
    return AlertDialog(
      title: const Text('Reset your PIN'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_sentTo == null)
              const Text('We will text a 6-digit code to the business phone number saved in Business info.')
            else ...[
              Text('Code sent to $_sentTo. It works for 10 minutes.', style: const TextStyle(fontSize: 13)),
              const SizedBox(height: 12),
              TextField(
                controller: _code,
                keyboardType: TextInputType.number,
                maxLength: 6,
                inputFormatters: digits,
                decoration: const InputDecoration(labelText: 'Code', border: OutlineInputBorder(), isDense: true, counterText: ''),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _pin,
                keyboardType: TextInputType.number,
                obscureText: true,
                maxLength: 8,
                inputFormatters: digits,
                decoration: const InputDecoration(labelText: 'New PIN (4–8 digits)', border: OutlineInputBorder(), isDense: true, counterText: ''),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error, fontSize: 13)),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: _busy ? null : () => Navigator.pop(context, false), child: const Text('Cancel')),
        FilledButton(
          onPressed: _busy ? null : (_sentTo == null ? _send : _confirm),
          child: Text(_busy ? 'Please wait…' : (_sentTo == null ? 'Send code' : 'Set new PIN')),
        ),
      ],
    );
  }
}
