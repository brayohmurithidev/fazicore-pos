import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';

class BillingPlan {
  final String slug;
  final String name;
  final int priceMonthly;
  final int priceAnnual;
  BillingPlan.fromJson(Map<String, dynamic> j)
      : slug = j['slug'] as String,
        name = (j['name'] ?? j['slug']).toString(),
        priceMonthly = (j['price_monthly'] ?? 0) as int,
        priceAnnual = (j['price_annual'] ?? 0) as int;
}

/// GET /billing/config + /billing/plans (admin only). Empty when card/M-Pesa
/// payment is not switched on for the platform.
final billingPlansProvider = FutureProvider.autoDispose<List<BillingPlan>>((ref) async {
  final dio = ref.read(apiClientProvider).dio;
  final cfg = await dio.get('/billing/config');
  if ((cfg.data as Map)['paystack_enabled'] != true) return [];
  final res = await dio.get('/billing/plans');
  return (res.data as List)
      .map((e) => BillingPlan.fromJson(e as Map<String, dynamic>))
      .toList();
});

class Checkout {
  final String reference;
  final String url;
  Checkout(this.reference, this.url);
}

/// POST /billing/checkout. [interval] is 'monthly' or 'annual'.
Future<Checkout> startCheckout(WidgetRef ref, String planSlug, String interval) async {
  final res = await ref.read(apiClientProvider).dio.post(
        '/billing/checkout',
        data: {'plan_slug': planSlug, 'interval': interval},
      );
  final d = res.data as Map<String, dynamic>;
  return Checkout(d['reference'] as String, d['authorization_url'] as String);
}

/// GET /billing/verify/{reference}: activated | already_applied | not_paid | failed.
Future<String> verifyCheckout(WidgetRef ref, String reference) async {
  final res = await ref.read(apiClientProvider).dio.get('/billing/verify/$reference');
  return ((res.data as Map)['result'] ?? '').toString();
}
