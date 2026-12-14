import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import 'sales_repository.dart';
import 'sales_screen.dart' show PaymentChip;
import '../../core/qty.dart';
import '../auth/auth_controller.dart';
import '../sync/sync_engine.dart';

class SaleDetailScreen extends ConsumerWidget {
  final int orderId;
  const SaleDetailScreen({super.key, required this.orderId});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(saleDetailProvider(orderId));
    return Scaffold(
      appBar: AppBar(title: const Text('Sale')),
      body: async.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(child: Text(apiError(e), textAlign: TextAlign.center)),
        data: (o) => ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Text('#${o.orderNumber}',
                      style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
                ),
                PaymentChip(o.paymentMethod),
              ],
            ),
            const SizedBox(height: 4),
            Text(dateTimeShort(o.createdAt), style: const TextStyle(color: Colors.grey)),
            if (o.cashierName != null)
              Text('Cashier: ${o.cashierName}', style: const TextStyle(color: Colors.grey)),
            if (o.isVoided)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: Theme.of(context).colorScheme.errorContainer,
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(o.status.toUpperCase(),
                      style: TextStyle(
                          fontSize: 11,
                          color: Theme.of(context).colorScheme.onErrorContainer,
                          fontWeight: FontWeight.w700)),
                ),
              ),
            const SizedBox(height: 16),
            const Text('Items', style: TextStyle(fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            Card(
              margin: EdgeInsets.zero,
              child: Column(
                children: [
                  for (final it in o.items) ...[
                    ListTile(
                      dense: true,
                      title: Text(it.productName),
                      subtitle: Text(
                        '${fmtQty(it.quantity)}${it.unitName != null ? ' ${it.unitName}' : ''} × ${kes(it.unitPrice)}'
                        '${it.returnedQuantity > 0 ? '\nReturned ${fmtQty(it.returnedQuantity)}' : ''}',
                      ),
                      trailing: Text(kes(it.total), style: const TextStyle(fontWeight: FontWeight.w600)),
                    ),
                    if (it != o.items.last) const Divider(height: 1),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 16),
            Card(
              margin: EdgeInsets.zero,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  children: [
                    _row('Subtotal', kes(o.subtotal)),
                    if (o.discountAmount > 0) _row('Discount', '-${kes(o.discountAmount)}'),
                    if (o.taxAmount > 0) _row('Tax', kes(o.taxAmount)),
                    const Divider(),
                    _row('Total', kes(o.total), bold: true),
                  ],
                ),
              ),
            ),
            if (o.status == 'completed' && o.items.any((i) => i.returnable > 0)) ...[
              const SizedBox(height: 16),
              OutlinedButton.icon(
                icon: const Icon(Icons.assignment_return_outlined),
                label: const Text('Return items'),
                onPressed: () async {
                  final done = await showModalBottomSheet<bool>(
                    context: context,
                    isScrollControlled: true,
                    builder: (_) => _ReturnSheet(order: o),
                  );
                  if (done == true && context.mounted) {
                    ScaffoldMessenger.of(context)
                        .showSnackBar(const SnackBar(content: Text('Return recorded')));
                  }
                },
              ),
            ],
            if (o.notes != null && o.notes!.isNotEmpty) ...[
              const SizedBox(height: 16),
              const Text('Notes', style: TextStyle(fontWeight: FontWeight.w600)),
              const SizedBox(height: 4),
              Text(o.notes!),
            ],
          ],
        ),
      ),
    );
  }

  Widget _row(String label, String value, {bool bold = false}) {
    final style = TextStyle(
      fontWeight: bold ? FontWeight.bold : FontWeight.normal,
      fontSize: bold ? 16 : 14,
    );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [Text(label, style: style), Text(value, style: style)],
      ),
    );
  }
}

class _ReturnSheet extends ConsumerStatefulWidget {
  final Order order;
  const _ReturnSheet({required this.order});

  @override
  ConsumerState<_ReturnSheet> createState() => _ReturnSheetState();
}

class _ReturnSheetState extends ConsumerState<_ReturnSheet> {
  final Map<int, double> _qty = {};
  final _reason = TextEditingController();
  final _pin = TextEditingController();
  bool _restock = true;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _reason.dispose();
    _pin.dispose();
    super.dispose();
  }

  double _step(OrderItem it) => it.quantity % 1 == 0 ? 1 : 0.5;

  void _change(OrderItem it, double delta) {
    final next = ((_qty[it.id] ?? 0) + delta).clamp(0, it.returnable).toDouble();
    setState(() {
      if (next <= 0) {
        _qty.remove(it.id);
      } else {
        _qty[it.id] = next;
      }
    });
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await returnOrderItems(
        ref,
        widget.order.id,
        _qty,
        reason: _reason.text,
        restock: _restock,
        pin: _pin.text.trim(),
      );
      ref.read(syncControllerProvider.notifier).syncNow(); // restocked items show on Sell
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = apiError(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final needsPin = ref.watch(authControllerProvider).user?.isCashier ?? false;
    final items = widget.order.items.where((i) => i.returnable > 0).toList();
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Return items', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
            const SizedBox(height: 4),
            const Text('Pick how many of each item the customer is bringing back.',
                style: TextStyle(color: Colors.grey)),
            const SizedBox(height: 8),
            for (final it in items)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(it.productName),
                subtitle: Text('Up to ${fmtQty(it.returnable)}'),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    IconButton(
                      icon: const Icon(Icons.remove_circle_outline),
                      onPressed: (_qty[it.id] ?? 0) > 0 ? () => _change(it, -_step(it)) : null,
                    ),
                    SizedBox(
                      width: 32,
                      child: Text(fmtQty(_qty[it.id] ?? 0),
                          textAlign: TextAlign.center,
                          style: const TextStyle(fontWeight: FontWeight.w600)),
                    ),
                    IconButton(
                      icon: const Icon(Icons.add_circle_outline),
                      onPressed: (_qty[it.id] ?? 0) < it.returnable ? () => _change(it, _step(it)) : null,
                    ),
                  ],
                ),
              ),
            TextField(
              controller: _reason,
              decoration: const InputDecoration(
                  labelText: 'Reason (optional)', border: OutlineInputBorder()),
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Put items back in stock'),
              subtitle: const Text('Turn off for damaged goods'),
              value: _restock,
              onChanged: (v) => setState(() => _restock = v),
            ),
            if (needsPin)
              TextField(
                controller: _pin,
                obscureText: true,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                decoration: const InputDecoration(
                    labelText: 'Manager PIN', helperText: 'A manager or admin must approve returns',
                    border: OutlineInputBorder()),
              ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              ),
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: _busy || _qty.isEmpty ? null : _submit,
                child: _busy
                    ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2))
                    : const Text('Refund selected items'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
