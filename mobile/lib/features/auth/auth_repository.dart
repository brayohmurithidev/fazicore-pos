import '../../core/api_client.dart';
import 'auth_models.dart';

class LoginResult {
  final String accessToken;
  final String refreshToken;
  final AppUser user;
  LoginResult(this.accessToken, this.refreshToken, this.user);
}

class AuthRepository {
  final ApiClient api;
  AuthRepository(this.api);

  /// GET /auth/users?org_slug=<slug>
  Future<List<AppUser>> fetchOrgUsers(String slug) async {
    final res = await api.dio.get('/auth/users', queryParameters: {'org_slug': slug});
    return (res.data as List).map((e) => AppUser.fromJson(e as Map<String, dynamic>)).toList();
  }

  /// POST /auth/login {org_slug, user_id, pin}
  Future<LoginResult> pinLogin(String slug, int userId, String pin) async {
    final res = await api.dio.post('/auth/login', data: {
      'org_slug': slug,
      'user_id': userId,
      'pin': pin,
    });
    final d = res.data as Map<String, dynamic>;
    return LoginResult(
      d['access_token'] as String,
      d['refresh_token'] as String,
      AppUser.fromJson(d['user'] as Map<String, dynamic>),
    );
  }

  /// GET /users/me — used to recover the profile when a valid token exists
  /// but the locally cached user record is missing (e.g. secure storage
  /// survived a reinstall while the local DB didn't).
  Future<AppUser> fetchMe() async {
    final res = await api.dio.get('/users/me');
    return AppUser.fromJson(res.data as Map<String, dynamic>);
  }

  /// POST /signup/otp/request: texts a 6-digit code to [phone].
  Future<void> signupOtpRequest(String phone) async {
    await api.dio.post('/signup/otp/request', data: {'phone': phone});
  }

  /// POST /signup/otp/verify: returns the signup token.
  Future<String> signupOtpVerify(String phone, String code) async {
    final res = await api.dio.post('/signup/otp/verify', data: {'phone': phone, 'code': code});
    return (res.data as Map)['signup_token'] as String;
  }

  /// POST /signup/complete: creates the business and the owner, and signs in.
  /// Returns the new business slug along with the usual login result.
  Future<(LoginResult, String)> signupComplete({
    required String token,
    required String phone,
    required String businessName,
    required String businessType,
    required String ownerName,
    required String pin,
    String? deviceId,
  }) async {
    final res = await api.dio.post('/signup/complete', data: {
      'signup_token': token,
      'phone': phone,
      'business_name': businessName,
      'business_type': businessType,
      'owner_name': ownerName,
      'pin': pin,
      if (deviceId != null) 'device_id': deviceId,
    });
    final d = res.data as Map<String, dynamic>;
    return (
      LoginResult(
        d['access_token'] as String,
        d['refresh_token'] as String,
        AppUser.fromJson(d['user'] as Map<String, dynamic>),
      ),
      d['org_slug'] as String,
    );
  }
}
