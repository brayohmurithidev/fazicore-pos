import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:local_auth/local_auth.dart';

import '../../core/providers.dart';
import 'auth_controller.dart';

/// True while the app is locked after idle (fingerprint or face needed to continue).
final appLockedProvider = StateProvider<bool>((ref) => false);

/// When the phone was last unlocked. Idle time counts from here too: the system fingerprint
/// prompt pauses and resumes the app, and without this the resume check saw the old idle time
/// and locked straight away again.
DateTime appUnlockedAt = DateTime.fromMillisecondsSinceEpoch(0);

const _kBioUser = 'biometric_user';
final _auth = LocalAuthentication();

/// Fingerprint / face unlock. It only re-opens a session that is already signed in on this
/// phone. The PIN is never stored: "Use PIN instead" signs out and asks for the PIN as usual.
class AppLock {
  AppLock._();

  static Future<bool> isSupported() async {
    try {
      return await _auth.isDeviceSupported() && (await _auth.getAvailableBiometrics()).isNotEmpty;
    } catch (_) {
      return false;
    }
  }

  static Future<bool> enabledFor(WidgetRef ref, int userId) async =>
      await ref.read(secureStoreProvider).read(_kBioUser) == '$userId';

  static Future<void> setEnabled(WidgetRef ref, int userId, bool on) =>
      ref.read(secureStoreProvider).write(_kBioUser, on ? '$userId' : '');

  /// Shows the system prompt. False when cancelled or failed.
  static Future<bool> prompt(String reason) async {
    try {
      return await _auth.authenticate(localizedReason: reason, biometricOnly: true);
    } catch (_) {
      return false;
    }
  }
}

class LockScreen extends ConsumerStatefulWidget {
  const LockScreen({super.key});

  @override
  ConsumerState<LockScreen> createState() => _LockScreenState();
}

class _LockScreenState extends ConsumerState<LockScreen> {
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _unlock());
  }

  Future<void> _unlock() async {
    if (_busy) return;
    setState(() => _busy = true);
    final ok = await AppLock.prompt('Unlock Fazistore POS');
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      appUnlockedAt = DateTime.now();
      ref.read(appLockedProvider.notifier).state = false;
    }
  }

  Future<void> _usePin() async {
    ref.read(appLockedProvider.notifier).state = false;
    await ref.read(authControllerProvider.notifier).logout();
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authControllerProvider).user;
    return Scaffold(
      backgroundColor: const Color(0xFF12151C),
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.lock_outline, color: Colors.white70, size: 40),
                const SizedBox(height: 16),
                Text(user?.name ?? 'Locked',
                    style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w700)),
                const SizedBox(height: 4),
                const Text('Locked because the phone was idle',
                    style: TextStyle(color: Color(0xFF94a3b8), fontSize: 13)),
                const SizedBox(height: 28),
                FilledButton.icon(
                  style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 16)),
                  onPressed: _busy ? null : _unlock,
                  icon: const Icon(Icons.fingerprint),
                  label: const Text('Unlock'),
                ),
                const SizedBox(height: 8),
                TextButton(onPressed: _usePin, child: const Text('Use PIN instead')),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
