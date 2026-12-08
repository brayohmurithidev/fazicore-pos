import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'billing_repository.dart';
import 'plan_provider.dart';

/// Shows the Paystack payment page inside the app and checks every few
/// seconds whether the payment went through. Pops with true when paid.
class PayScreen extends ConsumerStatefulWidget {
  final Checkout checkout;
  const PayScreen({super.key, required this.checkout});

  @override
  ConsumerState<PayScreen> createState() => _PayScreenState();
}

class _PayScreenState extends ConsumerState<PayScreen> {
  late final WebViewController _web;
  Timer? _timer;
  bool _loading = true;
  bool _checking = false;
  String? _message;

  @override
  void initState() {
    super.initState();
    _web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setNavigationDelegate(NavigationDelegate(
        onPageFinished: (_) => mounted ? setState(() => _loading = false) : null,
      ))
      ..loadRequest(Uri.parse(widget.checkout.url));
    _timer = Timer.periodic(const Duration(seconds: 4), (_) => _check(silent: true));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _check({bool silent = false}) async {
    if (_checking) return;
    _checking = true;
    try {
      final r = await verifyCheckout(ref, widget.checkout.reference);
      if (!mounted) return;
      if (r == 'activated' || r == 'already_applied') {
        _timer?.cancel();
        ref.invalidate(planProvider);
        Navigator.pop(context, true);
        return;
      }
      if (r == 'failed') {
        setState(() => _message = 'The payment was declined. Try another card or M-Pesa.');
      } else if (!silent) {
        setState(() => _message = 'No payment received yet.');
      }
    } catch (_) {
      // Network blip: the next tick tries again.
    } finally {
      _checking = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Pay for your plan'),
        actions: [
          TextButton(onPressed: () => _check(), child: const Text("I've paid")),
        ],
      ),
      body: Column(
        children: [
          if (_message != null)
            MaterialBanner(
              content: Text(_message!),
              actions: [
                TextButton(
                  onPressed: () => setState(() => _message = null),
                  child: const Text('OK'),
                ),
              ],
            ),
          if (_loading) const LinearProgressIndicator(),
          Expanded(child: WebViewWidget(controller: _web)),
        ],
      ),
    );
  }
}
