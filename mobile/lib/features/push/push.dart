import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';
import '../alerts/alerts.dart';

const _kFcmToken = 'fcm_token';
bool _started = false;

/// Push notifications (a buzz when the app is closed). Safe when Firebase is not set up for this
/// build (no google-services.json): every step is wrapped and the app simply has no push.
Future<void> startPush(WidgetRef ref) async {
  if (_started) return;
  try {
    await Firebase.initializeApp();
    final fm = FirebaseMessaging.instance;
    await fm.requestPermission(); // Android 13+ asks once
    _started = true;

    Future<void> register(String? token) async {
      if (token == null || token.isEmpty) return;
      try {
        await ref.read(apiClientProvider).dio.post('/devices/register', data: {'token': token, 'platform': 'android'});
        await ref.read(secureStoreProvider).write(_kFcmToken, token);
      } catch (_) {} // offline: tried again next time the app opens
    }

    await register(await fm.getToken());
    fm.onTokenRefresh.listen(register);
    // App open: no system banner, so refresh the bell instead
    FirebaseMessaging.onMessage.listen((_) => ref.invalidate(alertsProvider));
  } catch (_) {
    // Firebase not configured in this build, or no Google services on the phone
  }
}

/// Stop this phone getting the signed-out person's alerts. Call BEFORE the tokens are cleared.
Future<void> stopPush(Ref ref) async {
  try {
    final token = await ref.read(secureStoreProvider).read(_kFcmToken);
    if (token == null || token.isEmpty) return;
    await ref.read(apiClientProvider).dio.post('/devices/unregister', data: {'token': token}).timeout(const Duration(seconds: 3));
    await ref.read(secureStoreProvider).write(_kFcmToken, '');
  } catch (_) {}
}
