import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';
import '../push/push.dart';
import 'auth_models.dart';
import 'auth_repository.dart';

const _kCurrentUser = 'current_user';

enum AuthStatus { unknown, loggedOut, loggedIn }

class AuthState {
  final AuthStatus status;
  final AppUser? user;
  const AuthState(this.status, [this.user]);
}

final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => AuthRepository(ref.read(apiClientProvider)),
);

final authControllerProvider =
    StateNotifierProvider<AuthController, AuthState>((ref) => AuthController(ref));

class AuthController extends StateNotifier<AuthState> {
  final Ref ref;
  AuthController(this.ref) : super(const AuthState(AuthStatus.unknown)) {
    _init();
    // When the API client signals that both tokens are dead, force logout so
    // the router redirects to /login instead of showing "Could not validate credentials".
    ref.listen<bool>(sessionExpiredProvider, (_, expired) {
      if (expired) {
        state = const AuthState(AuthStatus.loggedOut);
        ref.read(sessionExpiredProvider.notifier).state = false;
      }
    });
  }

  /// Keep the branded splash on screen long enough to read the name.
  Future<void> _holdSplash(DateTime started) async {
    final left = const Duration(milliseconds: 1500) - DateTime.now().difference(started);
    if (left > Duration.zero) await Future.delayed(left);
  }

  Future<void> _init() async {
    final started = DateTime.now();
    final token = await ref.read(secureStoreProvider).accessToken;
    if (token == null) {
      await _holdSplash(started);
      state = const AuthState(AuthStatus.loggedOut);
      return;
    }
    // Restore the persisted user profile so the app is fully functional on
    // every resume — not just immediately after a fresh login.
    final db = ref.read(appDatabaseProvider);
    AppUser? user;
    try {
      final raw = await db.getMeta(_kCurrentUser);
      if (raw != null && raw.isNotEmpty) {
        user = AppUser.fromJson(jsonDecode(raw) as Map<String, dynamic>);
      }
    } catch (_) {}

    // A valid token can outlive the local cache (e.g. secure storage survives
    // a reinstall, or the cache write never landed) — without this, every
    // role check falls back to `user?.x ?? false` and the app silently runs
    // with no permissions at all until the user manually logs out/in again.
    if (user == null) {
      try {
        user = await ref.read(authRepositoryProvider).fetchMe();
        await db.setMeta(_kCurrentUser, jsonEncode(user.toJson()));
      } catch (_) {}
    }
    await _holdSplash(started);
    state = AuthState(AuthStatus.loggedIn, user);
  }

  /// Used by the login screen to list users for the entered slug.
  Future<List<AppUser>> usersForSlug(String slug) async {
    await ref.read(secureStoreProvider).saveSlug(slug.trim());
    return ref.read(authRepositoryProvider).fetchOrgUsers(slug.trim());
  }

  Future<void> loginWithPin(String slug, int userId, String pin) async {
    final result = await ref.read(authRepositoryProvider).pinLogin(slug.trim(), userId, pin);
    final store = ref.read(secureStoreProvider);
    await store.saveSlug(slug.trim());
    await store.saveTokens(result.accessToken, result.refreshToken);
    final db = ref.read(appDatabaseProvider);
    await db.setMeta('cashier_name', result.user.name);
    await db.setMeta(_kCurrentUser, jsonEncode(result.user.toJson()));
    state = AuthState(AuthStatus.loggedIn, result.user);
  }

  /// Finishes signup: same as signing in, with the brand-new business and owner.
  Future<void> completeSignup({
    required String token,
    required String phone,
    required String businessName,
    required String businessType,
    required String ownerName,
    required String pin,
  }) async {
    final db = ref.read(appDatabaseProvider);
    final (result, slug) = await ref.read(authRepositoryProvider).signupComplete(
          token: token,
          phone: phone,
          businessName: businessName,
          businessType: businessType,
          ownerName: ownerName,
          pin: pin,
          deviceId: await db.deviceId(),
        );
    final store = ref.read(secureStoreProvider);
    await store.saveSlug(slug);
    await store.saveTokens(result.accessToken, result.refreshToken);
    await db.setMeta('cashier_name', result.user.name);
    await db.setMeta(_kCurrentUser, jsonEncode(result.user.toJson()));
    state = AuthState(AuthStatus.loggedIn, result.user);
  }

  Future<void> logout() async {
    await stopPush(ref); // needs the tokens, so before they are cleared
    await ref.read(secureStoreProvider).clearTokens();
    try {
      await ref.read(appDatabaseProvider).setMeta(_kCurrentUser, '');
    } catch (_) {}
    state = const AuthState(AuthStatus.loggedOut);
  }
}
