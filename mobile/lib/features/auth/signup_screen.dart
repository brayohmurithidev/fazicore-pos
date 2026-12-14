import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:smart_auth/smart_auth.dart';

import '../../core/api_client.dart';
import '../../core/widgets/app_select.dart';
import 'auth_controller.dart';

// Shops that sell stock: the app has no tables, kitchen or recipes yet, so no restaurant type.
const _types = <(String, String)>[
  ('shop', 'General shop'),
  ('minimart', 'Minimart'),
  ('grocery', 'Grocery / mama mboga'),
  ('supermarket', 'Supermarket'),
  ('retail', 'Retail store'),
  ('wholesale', 'Wholesale'),
  ('boutique', 'Boutique / clothes'),
  ('electronics', 'Electronics / computers'),
  ('bar', 'Bar / liquor'),
];

enum _Step { phone, code, details }

/// Start a free trial: phone number, a 6-digit SMS code, then business details.
class SignupScreen extends ConsumerStatefulWidget {
  const SignupScreen({super.key});

  @override
  ConsumerState<SignupScreen> createState() => _SignupScreenState();
}

class _SignupScreenState extends ConsumerState<SignupScreen> {
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _biz = TextEditingController();
  final _owner = TextEditingController();
  final _pin = TextEditingController();

  _Step _step = _Step.phone;
  String _type = 'shop';
  String _token = '';
  bool _busy = false;
  String? _error;
  int _resendIn = 0;
  Timer? _timer;

  @override
  void dispose() {
    _timer?.cancel();
    SmartAuth.instance.removeUserConsentApiListener();
    for (final c in [_phone, _code, _biz, _owner, _pin]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (e) {
      if (mounted) setState(() => _error = apiError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _startResendTimer() {
    _timer?.cancel();
    _resendIn = 45;
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) return t.cancel();
      setState(() => _resendIn--);
      if (_resendIn <= 0) t.cancel();
    });
  }

  /// Android only: ask the system for the incoming code SMS (Google's SMS User
  /// Consent API, so no app hash is needed). Android shows its own "allow this
  /// app to read one message" prompt; on allow we fill the box and verify.
  /// Anywhere else, or if the user declines, they just type the code.
  Future<void> _listenForSms() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
    try {
      final res = await SmartAuth.instance.getSmsWithUserConsentApi(matcher: r'\d{6}');
      final sms = res.data;
      if (!mounted || _step != _Step.code || sms == null) return;
      final code = sms.code;
      if (code == null || !sms.sms.contains('Fazistore')) return;
      _code.text = code;
      setState(() {});
      if (!_busy) _verify();
    } catch (_) {
      // Autofill is a convenience; typing still works.
    }
  }

  Future<void> _sendCode() => _run(() async {
        await ref.read(authRepositoryProvider).signupOtpRequest(_phone.text.trim());
        if (!mounted) return;
        setState(() {
          _step = _Step.code;
          _code.clear();
        });
        _startResendTimer();
        // Restart the listener so a resend is picked up too.
        await SmartAuth.instance.removeUserConsentApiListener();
        unawaited(_listenForSms());
      });

  Future<void> _verify() => _run(() async {
        try {
          _token = await ref
              .read(authRepositoryProvider)
              .signupOtpVerify(_phone.text.trim(), _code.text.trim());
        } catch (_) {
          _code.clear();
          rethrow;
        }
        if (mounted) setState(() => _step = _Step.details);
      });

  Future<void> _finish() async {
    if (_biz.text.trim().length < 2) return setState(() => _error = 'Enter your business name');
    if (_owner.text.trim().length < 2) return setState(() => _error = 'Enter your name');
    if (!RegExp(r'^\d{4,6}$').hasMatch(_pin.text)) {
      return setState(() => _error = 'PIN must be 4 to 6 digits');
    }
    await _run(() => ref.read(authControllerProvider.notifier).completeSignup(
          token: _token,
          phone: _phone.text.trim(),
          businessName: _biz.text.trim(),
          businessType: _type,
          ownerName: _owner.text.trim(),
          pin: _pin.text,
        ));
    // On success the router moves to the app by itself.
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Start your free trial'),
        leading: BackButton(onPressed: () => context.pop()),
      ),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 400),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  ...switch (_step) {
                    _Step.phone => _phoneStep(),
                    _Step.code => _codeStep(),
                    _Step.details => _detailsStep(),
                  },
                  if (_error != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: Text(_error!,
                          textAlign: TextAlign.center,
                          style: TextStyle(color: Theme.of(context).colorScheme.error)),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _phoneStep() => [
        const Text('What is your phone number?',
            style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
        const SizedBox(height: 4),
        const Text("We'll text you a code to check it's you. No card needed.",
            style: TextStyle(color: Colors.grey)),
        const SizedBox(height: 16),
        TextField(
          controller: _phone,
          autofocus: true,
          keyboardType: TextInputType.phone,
          onChanged: (_) => setState(() {}), // enable Send code as soon as the number is long enough
          decoration: const InputDecoration(
              labelText: 'Phone number', hintText: '07XX XXX XXX', border: OutlineInputBorder()),
          onSubmitted: (_) => _phone.text.trim().length >= 9 && !_busy ? _sendCode() : null,
        ),
        const SizedBox(height: 16),
        FilledButton(
          style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
          onPressed: _busy || _phone.text.trim().length < 9 ? null : _sendCode,
          child: Text(_busy ? 'Sending…' : 'Send code'),
        ),
      ];

  List<Widget> _codeStep() => [
        const Text('Enter the code',
            style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
        const SizedBox(height: 4),
        Text('We sent a 6-digit code to ${_phone.text.trim()}.',
            style: const TextStyle(color: Colors.grey)),
        const SizedBox(height: 16),
        TextField(
          controller: _code,
          autofocus: true,
          maxLength: 6,
          keyboardType: TextInputType.number,
          autofillHints: const [AutofillHints.oneTimeCode],
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 24, letterSpacing: 8),
          decoration: const InputDecoration(counterText: '', border: OutlineInputBorder()),
          onChanged: (v) {
            setState(() {});
            if (v.length == 6 && !_busy) _verify();
          },
        ),
        const SizedBox(height: 12),
        FilledButton(
          style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
          onPressed: _busy || _code.text.length != 6 ? null : _verify,
          child: Text(_busy ? 'Checking…' : 'Continue'),
        ),
        TextButton(
          onPressed: _busy || _resendIn > 0 ? null : _sendCode,
          child: Text(_resendIn > 0 ? 'Send again in ${_resendIn}s' : 'Send the code again'),
        ),
        TextButton(
          onPressed: _busy ? null : () => setState(() => _step = _Step.phone),
          child: const Text('Wrong number?'),
        ),
      ];

  List<Widget> _detailsStep() => [
        const Text('Tell us about your business',
            style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
        const SizedBox(height: 16),
        TextField(
          controller: _biz,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(labelText: 'Business name', border: OutlineInputBorder()),
        ),
        const SizedBox(height: 12),
        AppSelect<String>(
          label: 'What do you sell?',
          value: _type,
          options: [for (final t in _types) SelectOption(t.$2, t.$1)],
          onChanged: (v) => setState(() => _type = v ?? _type),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _owner,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(labelText: 'Your name', border: OutlineInputBorder()),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _pin,
          obscureText: true,
          maxLength: 6,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: const InputDecoration(
              labelText: 'Choose a PIN',
              helperText: '4 to 6 digits. You will use it to sign in.',
              counterText: '',
              border: OutlineInputBorder()),
        ),
        const SizedBox(height: 16),
        FilledButton(
          style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(vertical: 14)),
          onPressed: _busy ? null : _finish,
          child: Text(_busy ? 'Setting up…' : 'Start my free trial'),
        ),
      ];
}
