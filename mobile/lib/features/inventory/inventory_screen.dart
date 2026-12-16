import '../../core/widgets/clear_suffix.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../products/products_repository.dart';
import 'inventory_repository.dart';
import '../../core/qty.dart';
import '../sync/sync_engine.dart';

final _invSearch = StateProvider.autoDispose<String>((_) => '');
final _invBranch = StateProvider.autoDispose<String?>((_) => null);

class InventoryScreen extends ConsumerWidget {
  const InventoryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(inventoryProvider);
    final lowOnly = ref.watch(inventoryLowOnlyProvider);
    final q = ref.watch(_invSearch).trim().toLowerCase();
    final branchSel = ref.watch(_invBranch);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Stock'),
        actions: [
          Row(
            children: [
              const Text('Low only', style: TextStyle(fontSize: 13)),
              Switch(
                value: lowOnly,
                onChanged: (v) => ref.read(inventoryLowOnlyProvider.notifier).state = v,
              ),
            ],
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () async => ref.refresh(inventoryProvider.future),
        child: async.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ListView(
            children: [
              const SizedBox(height: 120),
              Center(child: Text(apiError(e), textAlign: TextAlign.center)),
              const SizedBox(height: 12),
              Center(
                child: FilledButton(
                  onPressed: () => ref.refresh(inventoryProvider),
                  child: const Text('Retry'),
                ),
              ),
            ],
          ),
          data: (all) {
            final branches = <String>{for (final i in all) if (i.branchName != null) i.branchName!}.toList()..sort();
            final items = all.where((i) {
              if (branchSel != null && i.branchName != branchSel) return false;
              if (q.isNotEmpty && !(i.productName ?? '').toLowerCase().contains(q)) return false;
              return true;
            }).toList();
            final header = Column(children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                child: ClearableSearch(
                  hint: 'Search products',
                  radius: 12,
                  onChanged: (v) => ref.read(_invSearch.notifier).state = v,
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 2, 20, 4),
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Text('Tap an item to add or remove stock',
                      style: TextStyle(fontSize: 12, color: Colors.grey.shade600)),
                ),
              ),
              if (branches.length > 1)
                SizedBox(
                  height: 44,
                  child: ListView(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    children: [
                      for (final b in [null, ...branches])
                        Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: ChoiceChip(
                            label: Text(b ?? 'All branches'),
                            selected: branchSel == b,
                            onSelected: (_) => ref.read(_invBranch.notifier).state = b,
                          ),
                        ),
                    ],
                  ),
                ),
            ]);
            if (items.isEmpty) {
              return ListView(
                children: [
                  header,
                  const SizedBox(height: 100),
                  Center(
                    child: Text(lowOnly ? 'Nothing low on stock' : 'No inventory records',
                        style: const TextStyle(color: Colors.grey)),
                  ),
                ],
              );
            }
            return ListView.separated(
              padding: const EdgeInsets.only(bottom: 16),
              itemCount: items.length + 1,
              separatorBuilder: (_, i) => SizedBox(height: i == 0 ? 0 : 8),
              itemBuilder: (_, idx) {
                if (idx == 0) return header;
                final it = items[idx - 1];
                final out = it.quantity <= 0;
                return Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: Card(
                  margin: EdgeInsets.zero,
                  child: ListTile(
                    onTap: () => _showAdjust(context, ref, it),
                    title: Text(it.productName ?? 'Product #${it.productId}',
                        maxLines: 1, overflow: TextOverflow.ellipsis),
                    subtitle: Text([
                      if (it.branchName != null) it.branchName!,
                      if (it.reservedQuantity > 0) '${fmtQty(it.reservedQuantity)} reserved',
                    ].join(' · ')),
                    leading: const Icon(Icons.edit_note_outlined, color: Colors.grey),
                    trailing: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text(
                          fmtQty(it.quantity),
                          style: TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.bold,
                            color: out ? Colors.red : (it.isLow ? AppColors.warning : null),
                          ),
                        ),
                        if (out || it.isLow)
                          Text(out ? 'Out' : 'Low',
                              style: TextStyle(
                                  fontSize: 11,
                                  color: out ? Colors.red : AppColors.warning,
                                  fontWeight: FontWeight.w600)),
                      ],
                    ),
                  ),
                  ),
                );
              },
            );
          },
        ),
      ),
    );
  }

  Future<void> _showAdjust(BuildContext context, WidgetRef ref, InventoryItem it) =>
      showAdjustStock(context,
          productId: it.productId,
          name: it.productName ?? 'Product #${it.productId}',
          branchId: it.branchId,
          current: it.quantity);
}

/// Opens the add / remove stock dialog for one product.
Future<void> showAdjustStock(
  BuildContext context, {
  required int productId,
  required String name,
  int? branchId,
  required double current,
}) =>
    showDialog<void>(
      context: context,
      builder: (_) => AdjustStockDialog(productId: productId, name: name, branchId: branchId, current: current),
    );

/// Quick reasons, so the owner taps instead of typing.
const _addReasons = ['Received stock', 'Customer return', 'Counted more'];
const _removeReasons = ['Damaged', 'Lost or stolen', 'Used or given out', 'Counted less'];

class AdjustStockDialog extends ConsumerStatefulWidget {
  final int productId;
  final String name;
  final int? branchId;
  final double current;
  const AdjustStockDialog({super.key, required this.productId, required this.name, this.branchId, required this.current});

  @override
  ConsumerState<AdjustStockDialog> createState() => _AdjustStockDialogState();
}

class _AdjustStockDialogState extends ConsumerState<AdjustStockDialog> {
  final _qty = TextEditingController();
  final _notes = TextEditingController();
  bool _adding = true;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _qty.dispose();
    _notes.dispose();
    super.dispose();
  }

  double? get _amount {
    final v = double.tryParse(_qty.text.trim().replaceAll('-', ''));
    return (v == null || v <= 0) ? null : v;
  }

  Future<void> _submit() async {
    final amount = _amount;
    if (amount == null) {
      setState(() => _error = 'Type how many');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final sent = await adjustInventory(
        ref,
        productId: widget.productId,
        branchId: widget.branchId,
        qtyChange: _adding ? amount : -amount,
        notes: _notes.text.trim(),
      );
      ref.invalidate(inventoryProvider);
      ref.invalidate(productsProvider);
      ref.read(syncControllerProvider.notifier).syncNow(); // keep Sell and Products fresh
      if (!mounted) return;
      final messenger = ScaffoldMessenger.of(context);
      Navigator.of(context).pop();
      messenger.showSnackBar(SnackBar(
          content: Text(sent
              ? 'Stock updated: ${widget.name} is now ${fmtQty(widget.current + (_adding ? amount : -amount))}'
              : 'Saved on this phone. It will be sent when you are back online.')));
    } catch (e) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = apiError(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final amount = _amount;
    final after = amount == null ? null : widget.current + (_adding ? amount : -amount);
    final reasons = _adding ? _addReasons : _removeReasons;
    return AlertDialog(
      title: Text(widget.name, maxLines: 2, overflow: TextOverflow.ellipsis),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('In stock now: ${fmtQty(widget.current)}', style: const TextStyle(color: Colors.grey)),
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: SegmentedButton<bool>(
                segments: const [
                  ButtonSegment(value: true, label: Text('Add'), icon: Icon(Icons.add)),
                  ButtonSegment(value: false, label: Text('Remove'), icon: Icon(Icons.remove)),
                ],
                selected: {_adding},
                onSelectionChanged: (v) => setState(() {
                  _adding = v.first;
                  _notes.clear();
                }),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _qty,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              autofocus: true,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                labelText: _adding ? 'How many to add' : 'How many to remove',
                border: const OutlineInputBorder(),
                helperText: after == null ? null : 'Stock will be ${fmtQty(after)}',
              ),
            ),
            const SizedBox(height: 12),
            Wrap(spacing: 6, runSpacing: 0, children: [
              for (final r in reasons)
                ChoiceChip(
                  label: Text(r, style: const TextStyle(fontSize: 12)),
                  selected: _notes.text == r,
                  onSelected: (_) => setState(() => _notes.text = r),
                ),
            ]),
            const SizedBox(height: 8),
            TextField(
              controller: _notes,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(labelText: 'Reason (optional)', border: OutlineInputBorder()),
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(_error!, style: const TextStyle(color: Colors.red, fontSize: 13)),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: _saving ? null : () => Navigator.of(context).pop(), child: const Text('Cancel')),
        FilledButton(
          onPressed: _saving ? null : _submit,
          child: _saving
              ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : const Text('Save'),
        ),
      ],
    );
  }
}
