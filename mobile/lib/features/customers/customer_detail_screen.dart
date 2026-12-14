import 'package:flutter/material.dart';
import '../../core/text.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../manage/customer_form_screen.dart';
import 'customers_repository.dart';

class CustomerDetailScreen extends ConsumerWidget {
  final int customerId;
  const CustomerDetailScreen({super.key, required this.customerId});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(customerDetailProvider(customerId));
    return Scaffold(
      appBar: AppBar(
        title: const Text('Customer'),
        actions: [
          if (async.valueOrNull != null)
            IconButton(
              tooltip: 'Edit',
              icon: const Icon(Icons.edit_outlined),
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute(builder: (_) => CustomerFormScreen(customer: async.value)),
              ),
            ),
        ],
      ),
      body: async.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(child: Text(apiError(e), textAlign: TextAlign.center)),
        data: (c) => ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Row(
              children: [
                CircleAvatar(
                  radius: 28,
                  child: Text(c.name.isNotEmpty ? c.name[0].toUpperCase() : '?',
                      style: const TextStyle(fontSize: 22)),
                ),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(c.name, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
                      if (c.phone != null) Text(formatPhone(c.phone), style: const TextStyle(color: Colors.grey)),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            _ContactButtons(customer: c),
            const SizedBox(height: 16),
            Row(
              children: [
                _Stat(label: 'Total Spent', value: kes(c.totalSpent)),
                const SizedBox(width: 12),
                _Stat(label: 'Orders', value: '${c.totalOrders}'),
              ],
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                _Stat(label: 'Loyalty Points', value: '${c.loyaltyPoints}'),
                const SizedBox(width: 12),
                _Stat(
                  label: 'Credit Balance',
                  value: kes(c.creditBalance),
                  color: c.creditBalance > 0 ? AppColors.warning : null,
                ),
              ],
            ),
            const SizedBox(height: 24),
            if (c.email != null) _detailRow(Icons.email_outlined, c.email!),
            if (c.address != null) _detailRow(Icons.location_on_outlined, c.address!),
            if (c.notes != null && c.notes!.isNotEmpty) _detailRow(Icons.notes_outlined, c.notes!),
            const SizedBox(height: 16),
            _CreditSection(customer: c),
          ],
        ),
      ),
    );
  }

  Widget _detailRow(IconData icon, String text) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, size: 20, color: Colors.grey),
            const SizedBox(width: 12),
            Expanded(child: Text(text)),
          ],
        ),
      );
}

class _Stat extends StatelessWidget {
  final String label;
  final String value;
  final Color? color;
  const _Stat({required this.label, required this.value, this.color});

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Card(
        margin: EdgeInsets.zero,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label, style: const TextStyle(color: Colors.grey, fontSize: 12)),
              const SizedBox(height: 6),
              Text(value, style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: color)),
            ],
          ),
        ),
      ),
    );
  }
}

/// Credit sales this customer still owes, a way to record money received, and what they paid before.
class _CreditSection extends ConsumerWidget {
  final Customer customer;
  const _CreditSection({required this.customer});

  Future<void> _record(BuildContext context, WidgetRef ref, List<CreditInvoice> invoices) async {
    final amountCtl = TextEditingController(text: customer.creditBalance > 0 ? customer.creditBalance.toStringAsFixed(0) : '');
    final refCtl = TextEditingController();
    var method = 'cash';
    String? error;
    final msg = ScaffoldMessenger.of(context);
    final done = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Money received'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: amountCtl,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                autofocus: true,
                decoration: const InputDecoration(labelText: 'Amount (KES)', border: OutlineInputBorder(), isDense: true),
              ),
              const SizedBox(height: 12),
              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'cash', label: Text('Cash')),
                  ButtonSegment(value: 'mpesa', label: Text('M-Pesa')),
                ],
                selected: {method},
                onSelectionChanged: (v) => setS(() => method = v.first),
              ),
              if (method == 'mpesa') ...[
                const SizedBox(height: 12),
                TextField(
                  controller: refCtl,
                  textCapitalization: TextCapitalization.characters,
                  decoration: const InputDecoration(labelText: 'M-Pesa code', border: OutlineInputBorder(), isDense: true),
                ),
              ],
              if (error != null) ...[
                const SizedBox(height: 8),
                Text(error!, style: TextStyle(color: Theme.of(ctx).colorScheme.error)),
              ],
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                final amt = double.tryParse(amountCtl.text.trim());
                if (amt == null || amt <= 0) {
                  setS(() => error = 'Enter the amount received');
                  return;
                }
                try {
                  await recordCreditPayment(ref,
                      customerId: customer.id, amount: amt, method: method, mpesaRef: refCtl.text.trim(), invoices: invoices);
                  if (ctx.mounted) Navigator.pop(ctx, true);
                } catch (e) {
                  setS(() => error = apiError(e));
                }
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    if (done == true) {
      ref.invalidate(customerDetailProvider(customer.id));
      ref.invalidate(creditInvoicesProvider(customer.id));
      ref.invalidate(creditPaymentsProvider(customer.id));
      msg.showSnackBar(const SnackBar(content: Text('Payment recorded')));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final invoices = ref.watch(creditInvoicesProvider(customer.id));
    final payments = ref.watch(creditPaymentsProvider(customer.id));
    final inv = invoices.valueOrNull ?? const <CreditInvoice>[];
    final unpaid = inv.where((i) => i.outstanding > 0).toList();
    if (inv.isEmpty && (payments.valueOrNull ?? const []).isEmpty && customer.creditBalance <= 0) {
      return const SizedBox.shrink();
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const Expanded(child: Text('Credit', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold))),
            if (customer.creditBalance > 0)
              FilledButton.icon(
                onPressed: () => _record(context, ref, inv),
                icon: const Icon(Icons.payments_outlined, size: 18),
                label: const Text('Money received'),
              ),
          ],
        ),
        const SizedBox(height: 8),
        if (unpaid.isEmpty)
          const Text('Nothing owed on credit sales.', style: TextStyle(color: Colors.grey))
        else
          ...unpaid.map((i) => ListTile(
                contentPadding: EdgeInsets.zero,
                dense: true,
                title: Text('Receipt #${i.orderNumber}'),
                subtitle: Text('${i.createdAt.day}/${i.createdAt.month}/${i.createdAt.year} · total ${kes(i.total)}'),
                trailing: Text('owes ${kes(i.outstanding)}',
                    style: const TextStyle(fontWeight: FontWeight.bold, color: AppColors.warning)),
              )),
        if ((payments.valueOrNull ?? const <CreditPayment>[]).isNotEmpty) ...[
          const SizedBox(height: 12),
          const Text('Payments received', style: TextStyle(fontWeight: FontWeight.w600)),
          ...payments.value!.take(10).map((p) => ListTile(
                contentPadding: EdgeInsets.zero,
                dense: true,
                title: Text(kes(p.amount)),
                subtitle: Text(
                    '${p.createdAt.day}/${p.createdAt.month}/${p.createdAt.year} · ${p.method == 'mpesa' ? 'M-Pesa' : 'Cash'}${p.ref != null ? ' · ${p.ref}' : ''}'),
              )),
        ],
      ],
    );
  }
}

class _ContactButtons extends StatelessWidget {
  final Customer customer;
  const _ContactButtons({required this.customer});

  Future<void> _open(BuildContext context, Uri uri) async {
    final msg = ScaffoldMessenger.of(context);
    try {
      final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!ok) msg.showSnackBar(const SnackBar(content: Text('Could not open that app on this phone')));
    } catch (_) {
      msg.showSnackBar(const SnackBar(content: Text('Could not open that app on this phone')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final phone = customer.phone;
    final intl = intlPhone(phone);
    if (phone == null || phone.trim().isEmpty) return const SizedBox.shrink();
    final owes = customer.creditBalance > 0;
    final text = owes
        ? 'Hello ${customer.name}, a friendly reminder that you have an outstanding balance of ${kes(customer.creditBalance)}. Thank you.'
        : 'Hello ${customer.name}';
    return Row(
      children: [
        Expanded(
          child: OutlinedButton.icon(
            onPressed: () => _open(context, Uri(scheme: 'tel', path: phone.replaceAll(' ', ''))),
            icon: const Icon(Icons.call_outlined, size: 18),
            label: const Text('Call'),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: OutlinedButton.icon(
            onPressed: intl == null
                ? null
                : () => _open(context, Uri.https('wa.me', '/$intl', {'text': text})),
            icon: const Icon(Icons.chat_outlined, size: 18),
            label: Text(owes ? 'WhatsApp reminder' : 'WhatsApp'),
          ),
        ),
      ],
    );
  }
}
