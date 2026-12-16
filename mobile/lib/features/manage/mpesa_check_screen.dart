import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/providers.dart';

/// Which days to check.
enum _Span { today, yesterday, week }

final _spanProvider = StateProvider.autoDispose<_Span>((_) => _Span.today);

String _day(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// M-Pesa money received against sales recorded as M-Pesa (GET /mpesa/reconciliation).
final _reconProvider = FutureProvider.autoDispose<Map<String, dynamic>>((ref) async {
  final span = ref.watch(_spanProvider);
  final now = DateTime.now();
  final to = span == _Span.yesterday ? now.subtract(const Duration(days: 1)) : now;
  final from = span == _Span.week ? now.subtract(const Duration(days: 6)) : to;
  final res = await ref.read(apiClientProvider).dio.get('/mpesa/reconciliation', queryParameters: {
    'date_from': _day(from),
    'date_to': _day(to),
    'tz_offset': now.timeZoneOffset.inMinutes,
  });
  return Map<String, dynamic>.from(res.data as Map);
});

class MpesaCheckScreen extends ConsumerWidget {
  const MpesaCheckScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final span = ref.watch(_spanProvider);
    final async = ref.watch(_reconProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('M-Pesa check')),
      body: RefreshIndicator(
        onRefresh: () async => ref.refresh(_reconProvider.future),
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Wrap(spacing: 8, children: [
              for (final e in const {_Span.today: 'Today', _Span.yesterday: 'Yesterday', _Span.week: 'Last 7 days'}.entries)
                ChoiceChip(
                  label: Text(e.value),
                  selected: span == e.key,
                  onSelected: (_) => ref.read(_spanProvider.notifier).state = e.key,
                ),
            ]),
            const SizedBox(height: 12),
            Text('Money received on M-Pesa against sales rung up as M-Pesa. Needs a connection.',
                style: TextStyle(color: Colors.grey.shade600, fontSize: 13)),
            const SizedBox(height: 12),
            async.when(
              loading: () => const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
              error: (e, _) => Padding(
                padding: const EdgeInsets.all(16),
                child: Column(children: [
                  Text(apiError(e), textAlign: TextAlign.center),
                  TextButton(onPressed: () => ref.invalidate(_reconProvider), child: const Text('Try again')),
                ]),
              ),
              data: (d) => _Body(d),
            ),
          ],
        ),
      ),
    );
  }
}

class _Body extends StatelessWidget {
  final Map<String, dynamic> d;
  const _Body(this.d);

  num _n(String k) => (d[k] ?? 0) as num;

  @override
  Widget build(BuildContext context) {
    final payments = (d['unmatched_payments'] as List? ?? const []).cast<Map<String, dynamic>>();
    final sales = (d['unverified_sales'] as List? ?? const []).cast<Map<String, dynamic>>();
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        Expanded(child: _Stat('Received', kes(_n('received_total')), '${d['received_count']} payments')),
        const SizedBox(width: 10),
        Expanded(child: _Stat('Recorded at the till', kes(_n('recorded_total')), '${d['recorded_count']} sales')),
      ]),
      const SizedBox(height: 10),
      Row(children: [
        Expanded(child: _Stat('Paid, no sale', kes(_n('unmatched_total')), '${payments.length} payments',
            color: payments.isEmpty ? const Color(0xFFDCFCE7) : const Color(0xFFFEF3C7))),
        const SizedBox(width: 10),
        Expanded(child: _Stat('Sale, no payment found', kes(_n('unverified_total')), '${sales.length} sales',
            color: sales.isEmpty ? const Color(0xFFDCFCE7) : const Color(0xFFFEE2E2))),
      ]),
      const SizedBox(height: 16),
      if (payments.isEmpty && sales.isEmpty)
        const Text('Everything matches.', style: TextStyle(color: Color(0xFF15803D), fontWeight: FontWeight.w600)),
      if (payments.isNotEmpty) ...[
        const Text('Money came in, no sale linked', style: TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        for (final p in payments)
          ListTile(
            contentPadding: EdgeInsets.zero,
            dense: true,
            title: Text('${p['sender_name'] ?? p['phone'] ?? 'Unknown'}'),
            subtitle: Text('${p['receipt'] ?? '—'} · ${_when(p['created_at'])}'),
            trailing: Text(kes((p['amount'] ?? 0) as num), style: const TextStyle(fontWeight: FontWeight.w600)),
          ),
        const SizedBox(height: 12),
      ],
      if (sales.isNotEmpty) ...[
        const Text('Sold as M-Pesa, no payment found', style: TextStyle(fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        for (final s in sales)
          ListTile(
            contentPadding: EdgeInsets.zero,
            dense: true,
            title: Text('${s['order_number']}'),
            subtitle: Text('${s['mpesa_ref'] ?? 'no code'} · ${s['cashier'] ?? '—'} · ${_when(s['created_at'])}'),
            trailing: Text(kes((s['amount'] ?? 0) as num), style: const TextStyle(fontWeight: FontWeight.w600)),
          ),
      ],
    ]);
  }

  static String _when(Object? iso) {
    final t = DateTime.tryParse('$iso')?.toLocal();
    if (t == null) return '';
    String two(int n) => n.toString().padLeft(2, '0');
    return '${t.day}/${t.month} ${two(t.hour)}:${two(t.minute)}';
  }
}

class _Stat extends StatelessWidget {
  final String label, value, sub;
  final Color? color;
  const _Stat(this.label, this.value, this.sub, {this.color});

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: color ?? const Color(0xFFF3F4F6), borderRadius: BorderRadius.circular(12)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: TextStyle(fontSize: 12, color: Colors.grey.shade700)),
          const SizedBox(height: 4),
          Text(value, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          Text(sub, style: TextStyle(fontSize: 11, color: Colors.grey.shade600)),
        ]),
      );
}
